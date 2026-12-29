import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  GPT_LIVE_MODEL,
  GROK_VOICE_MODEL,
  LIVE_VOICE_APPROVAL_VERSION,
  type LiveVoicePick,
  NOVA_VOICE_MODELS,
  OPENROUTER_GROK_VOICE_MODEL,
} from "@shared/liveVoice";
import { vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { bedrockVoicePlace, connectNova } from "../pi/bedrockVoice";
import { openOpenAiVoiceSocket } from "../pi/openAiVoiceSocket";
import { CALL_SETUP } from "../prompts/liveVoiceCall";
import { type AppDatabase, openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import { GeminiVoiceStandIn } from "./geminiVoiceStandIn";
import { LiveVoiceModels, type LiveVoiceModelsOptions } from "./liveVoiceModels";
import { NovaVoiceStandIn } from "./novaVoiceStandIn";
import type { VoiceEvents } from "./voiceSession";
import { type StandInMessage, VoiceStandIn } from "./voiceStandIn";

/**
 * Every listed voice, each against a stand-in for its provider's address,
 * and what each session of a call opened with: the setup message's fields
 * apart from its instructions and tools, and its instructions. Shared by the
 * tests of how a call sounds (docs/live-voice/how-it-sounds.md).
 */

// i18n-exempt: a product's own name, as Gemini's model list gives it
const GEMINI_MODEL = { model: "gemini-3.8-live", name: "Gemini 3.8 Live" };

/** Every voice the app lists, by its pick; Gemini's own list names the one Gemini model here. */
export const STYLE_VOICES: readonly LiveVoicePick[] = [
  { source: "xai", model: GROK_VOICE_MODEL },
  { source: "openrouter", model: OPENROUTER_GROK_VOICE_MODEL },
  { source: "openai", model: GPT_LIVE_MODEL },
  { source: "openai", model: "gpt-realtime-2.1" },
  { source: "gemini", model: GEMINI_MODEL.model },
  ...NOVA_VOICE_MODELS.map(({ model }) => ({ source: "bedrock", model }) as const),
];

/** What one session opened with. */
export type OpenedWith = {
  /** Where it was opened, with its query. */
  address: string;
  /** The setup's fields, its instructions and tools left out. */
  fields: Record<string, unknown>;
  instructions: string;
};

const quiet = () => {};
const EVENTS: VoiceEvents = {
  audio: quiet,
  cut: quiet,
  heard: quiet,
  said: quiet,
  work: quiet,
  usage: quiet,
  closed: quiet,
};

export class StyleStandIns {
  voice = new VoiceStandIn();
  gemini = new GeminiVoiceStandIn();
  nova = new NovaVoiceStandIn();
  db: AppDatabase = openInMemoryDatabase();
  settings = new SettingsStore(this.db);
  options!: LiveVoiceModelsOptions;

  async start(): Promise<void> {
    const aws = scratchDir("infinitary-voice-style-");
    await writeFile(
      join(aws, "credentials"),
      "[fixture]\naws_access_key_id=AKIDVOICESTYLE\naws_secret_access_key=disposable\n",
      { mode: 0o600 },
    );
    vi.stubEnv("AWS_SHARED_CREDENTIALS_FILE", join(aws, "credentials"));
    vi.stubEnv("AWS_CONFIG_FILE", join(aws, "config"));
    const url = await this.voice.start();
    const geminiUrl = await this.gemini.start();
    const novaUrl = await this.nova.start();
    const on = (id: string) => ({ id, enabled: true, kind: "api_key" as const });
    this.options = {
      settings: this.settings,
      keys: {
        has: () => true,
        available: () => true,
        set: async () => {},
        remove: async () => {},
        models: async () => ({
          ok: true,
          value: [GEMINI_MODEL],
        }),
        token: async () => ({ ok: true, value: "auth_tokens/one-session" }),
      },
      grokAccounts: () => [{ id: "grok", enabled: true, kind: "subscription_oauth" }],
      bindGrok: async () => ({
        isUsingOAuth: () => true,
        getAuth: async () => ({ auth: { apiKey: "grok-sign-in-token" } }),
      }),
      grokUrl: url,
      bedrock: {
        accounts: () => [on("aws")],
        place: async () => bedrockVoicePlace({ AWS_REGION: "us-east-1", AWS_PROFILE: "fixture" }),
        connect: (place, model) => connectNova(place, model, novaUrl),
      },
      openAi: {
        accounts: () => ["openai"],
        socket: (_accountId, opened) =>
          openOpenAiVoiceSocket({
            voice: opened,
            key: "openai-test-key",
            headers: [],
            standIn: this.voice.openAi,
          }),
      },
      openRouter: {
        accounts: () => [on("router")],
        key: async () => "openrouter-test-key",
        url,
      },
      geminiUrl,
      recordUsage: quiet,
      testCallMs: 4_000,
    };
  }

  async stop(): Promise<void> {
    await this.voice.stop();
    await this.gemini.stop();
    await this.nova.stop();
    vi.unstubAllEnvs();
  }

  /** Saves the pick with its source approved, as a person who chose it has. */
  choose(pick: LiveVoicePick): void {
    this.settings.setLiveVoice({
      version: 1,
      pick,
      approvals: { [pick.source]: LIVE_VOICE_APPROVAL_VERSION },
    });
  }

  /** Opens a call on the saved pick and reads what its session opened with, then hangs up. */
  async call(pick: LiveVoicePick, models = new LiveVoiceModels(this.options)): Promise<OpenedWith> {
    const before = this.counts();
    const opened = await models.open(CALL_SETUP, EVENTS);
    const read = this.read(pick, before);
    opened.session.close();
    return read;
  }

  counts() {
    return {
      voice: this.voice.received.length,
      urls: this.voice.urls.length,
      gemini: this.gemini.sessions.length,
      nova: this.nova.streams.length,
    };
  }

  /** What the newest session opened since `before` was sent. */
  read(pick: LiveVoicePick, before: ReturnType<StyleStandIns["counts"]>): OpenedWith {
    if (pick.source === "gemini") {
      const session = this.gemini.sessions[before.gemini];
      if (!session) throw new Error("no Gemini session opened");
      const {
        systemInstruction,
        tools: _tools,
        ...fields
      } = session.setup as {
        systemInstruction: { parts: { text: string }[] };
        tools: unknown;
      };
      return {
        address: "gemini",
        fields,
        instructions: systemInstruction.parts.map((part) => part.text).join(""),
      };
    }
    if (pick.source === "bedrock") {
      const stream = this.nova.streams[before.nova];
      if (!stream) throw new Error("no Nova stream opened");
      const event = (name: string) =>
        stream.received.find((sent) => name in sent)?.[name] as Record<string, unknown>;
      const { toolConfiguration: _tools, promptName: _name, ...promptStart } = event("promptStart");
      return {
        address: stream.path,
        fields: { sessionStart: event("sessionStart"), promptStart },
        instructions: String(event("textInput").content),
      };
    }
    const setup = this.voice.received
      .slice(before.voice)
      .find(
        (sent: StandInMessage) => sent.type === "session.update" || sent.type === "session.start",
      );
    if (!setup) throw new Error("no session setup sent");
    const {
      instructions,
      tools: _tools,
      ...fields
    } = setup.session as {
      instructions: string;
      tools: unknown;
    };
    return { address: this.voice.urls[before.urls] ?? "", fields, instructions };
  }
}
