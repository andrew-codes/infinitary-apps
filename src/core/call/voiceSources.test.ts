import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  EARLIER_GPT_LIVE_MODEL,
  GPT_LIVE_MODEL,
  LIVE_VOICE_APPROVAL_VERSION,
  type LiveVoiceCheck,
  type LiveVoicePick,
  type LiveVoiceSource,
  NOVA_VOICE_MODELS,
} from "@shared/liveVoice";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { bedrockVoicePlace, connectNova } from "../pi/bedrockVoice";
import { openOpenAiVoiceSocket } from "../pi/openAiVoiceSocket";
import { CALL_SETUP } from "../prompts/liveVoiceCall";
import { type AppDatabase, openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import type { ProviderEvent } from "./callTrace";
import { type GeminiStandInClose, GeminiVoiceStandIn } from "./geminiVoiceStandIn";
import {
  LiveVoiceModels,
  type LiveVoiceModelsOptions,
  NoVoice,
  type VoiceAccount,
} from "./liveVoiceModels";
import { NovaVoiceStandIn } from "./novaVoiceStandIn";
import { failureOf, type VoiceEvents } from "./voiceSession";
import { VoiceStandIn } from "./voiceStandIn";

/**
 * INF-13679, from the captain's words: "we simply list all the models that
 * are capable of this scenario that are made available through their
 * sign-ins". Each voice runs the real list, test call and adapter against a
 * stand-in for its provider's address, so this shows what the app sends and
 * does, never what a real voice model says. Nova's stand-in speaks AWS's own
 * wire format, so AWS's shipped client signs and reads it.
 */

const KEY_ID = "AKIDNOVAVOICETEST";
const AWS = { AWS_REGION: "us-east-1", AWS_PROFILE: "fixture" };

let voice: VoiceStandIn;
let nova: NovaVoiceStandIn;
let options: LiveVoiceModelsOptions;
let settings: SettingsStore;
let db: AppDatabase;
let bedrockEnv: Record<string, string>;
let novaUrl: string;
/** The accounts the person has, by the source they open. */
let accounts: Record<"bedrock" | "openrouter", VoiceAccount[]> & { openAi: string[] };
let used: unknown[];

beforeEach(async () => {
  const aws = scratchDir("infinitary-nova-voice-");
  writeFileSync(
    join(aws, "credentials"),
    `[fixture]\naws_access_key_id=${KEY_ID}\naws_secret_access_key=disposable\n`,
    { mode: 0o600 },
  );
  vi.stubEnv("AWS_SHARED_CREDENTIALS_FILE", join(aws, "credentials"));
  vi.stubEnv("AWS_CONFIG_FILE", join(aws, "config"));
  voice = new VoiceStandIn();
  const url = await voice.start();
  nova = new NovaVoiceStandIn();
  novaUrl = await nova.start();
  db = openInMemoryDatabase();
  settings = new SettingsStore(db);
  bedrockEnv = AWS;
  used = [];
  accounts = { bedrock: [], openrouter: [], openAi: [] };
  options = {
    settings,
    keys: {
      has: () => false,
      available: () => true,
      set: async () => {},
      remove: async () => {},
      models: async () => ({ ok: false, why: "no-key" }),
      token: async () => ({ ok: false, why: "no-key" }),
    },
    grokAccounts: () => [],
    bindGrok: () => Promise.reject(new Error("no Grok account here")),
    bedrock: {
      accounts: () => accounts.bedrock,
      place: async () => bedrockVoicePlace(bedrockEnv),
      connect: (place, model) => connectNova(place, model, novaUrl),
    },
    openAi: {
      accounts: () => accounts.openAi,
      socket: (_accountId, opened) =>
        openOpenAiVoiceSocket({
          voice: opened,
          key: "openai-test-key",
          headers: [],
          standIn: voice.openAi,
        }),
    },
    openRouter: {
      accounts: () => accounts.openrouter,
      key: async () => "openrouter-test-key",
      url,
    },
    geminiUrl: "http://127.0.0.1:9",
    recordUsage: (entry) => used.push(entry),
    testCallMs: 4_000,
  };
});

afterEach(async () => {
  await voice.stop();
  await nova.stop();
  vi.unstubAllEnvs();
});

const on = (id: string): VoiceAccount => ({ id, enabled: true, kind: "api_key" });

const withEvery = () => {
  accounts = { bedrock: [on("aws")], openrouter: [on("router")], openAi: ["openai"] };
};

async function listed(): Promise<string[]> {
  const models = new LiveVoiceModels(options);
  await models.refresh();
  return models.models().map((row) => `${row.source}: ${row.name}`);
}

async function until<T>(read: () => T | undefined | false, what: string): Promise<T> {
  return vi.waitFor(
    () => {
      const value = read();
      if (value === undefined || value === false) throw new Error(`never saw ${what}`);
      return value;
    },
    { timeout: 4_000, interval: 5 },
  );
}

describe("the Live voice models list", () => {
  it("lists each provider's voices only while an account that reaches them is on", async () => {
    expect(await listed()).toEqual([]);
    withEvery();
    expect(await listed()).toEqual([
      "openai: GPT-Live 1.2",
      "openai: GPT-Realtime-2.1",
      "bedrock: Nova 2.5 Sonic",
      "bedrock: Nova 2 Sonic",
      "openrouter: Grok Voice",
    ]);
    accounts = {
      bedrock: [{ ...on("aws"), enabled: false }],
      openrouter: [{ ...on("router"), connected: false }],
      openAi: [],
    };
    expect(await listed()).toEqual([]);
  });

  it.each([
    ["a Bedrock key and no AWS profile", { AWS_REGION: "us-east-1" }],
    ["a region AWS serves no Nova Sonic from", { ...AWS, AWS_REGION: "eu-west-3" }],
    [
      "an organization's own address",
      {
        ...AWS,
        INFINITARY_BEDROCK_ADDRESS: "https://gateway.example.test",
        INFINITARY_BEDROCK_NETWORK: "private",
      },
    ],
  ])("lists no Nova voice for a Bedrock account with %s", async (_what, env) => {
    accounts.bedrock = [on("aws")];
    bedrockEnv = env;
    expect(await listed()).toEqual([]);
  });
});

/** How the app reached a provider: the address it opened and what it signed in with. */
type Reached = { address: string | undefined; signIn: string | undefined };
const socketReached = (): Reached => ({
  address: voice.urls.at(-1),
  signIn: voice.headers.at(-1)?.authorization as string | undefined,
});

const VOICES: [string, LiveVoicePick, () => Reached, Reached][] = [
  [
    "GPT-Live 1.2 on an OpenAI key",
    { source: "openai", model: GPT_LIVE_MODEL },
    socketReached,
    { address: "/v1/live/sessions", signIn: "Bearer openai-test-key" },
  ],
  [
    "GPT-Realtime-2.1 on an OpenAI key",
    { source: "openai", model: "gpt-realtime-2.1" },
    socketReached,
    { address: "/v1/realtime?model=gpt-realtime-2.1", signIn: "Bearer openai-test-key" },
  ],
  [
    "Grok Voice on an OpenRouter key",
    { source: "openrouter", model: "x-ai/grok-voice" },
    socketReached,
    { address: "/v1/realtime?model=x-ai%2Fgrok-voice", signIn: "Bearer openrouter-test-key" },
  ],
  [
    "Nova 2.5 Sonic on an AWS sign-in",
    { source: "bedrock", model: NOVA_VOICE_MODELS[0].model },
    () => ({
      address: nova.current.path,
      signIn: nova.current.authorization?.match(/Credential=(\w+)/)?.[1],
    }),
    {
      address: "/model/amazon.nova-2-5-sonic/invoke-with-bidirectional-stream",
      signIn: KEY_ID,
    },
  ],
];

describe.each(VOICES)("%s", (_name, pick, reached, expected) => {
  const nova_ = pick.source === "bedrock";
  const standIn = () => (nova_ ? nova : voice);

  const choose = async () => {
    withEvery();
    const models = new LiveVoiceModels(options);
    await models.refresh();
    return { models, view: await models.set({ pick, approve: LIVE_VOICE_APPROVAL_VERSION }) };
  };

  it("is kept once its test call spoke and asked for work, opened with that account alone", async () => {
    const { view } = await choose();
    expect(view.check).toEqual({ outcome: "passed" });
    expect(view.state).toBe("ready");
    expect(settings.getLiveVoice().pick).toEqual(pick);
    expect(reached()).toEqual(expected);
  });

  it("is not kept when the provider refuses the sign-in", async () => {
    standIn().refuseWith = 403;
    const { view } = await choose();
    expect(view.check).toEqual({ outcome: "unreachable", reason: "sign-in" });
    expect(settings.getLiveVoice().pick).toBeNull();
  });

  it("carries a spoken request to the call once and speaks its result", async () => {
    const { models } = await choose();
    const work: { id: string; request: string }[] = [];
    let said = "";
    let spoke = 0;
    const events: VoiceEvents = {
      audio: () => {
        spoke += 1;
      },
      cut: () => {},
      heard: () => {},
      said: (text) => {
        said += text;
      },
      work: (call) => work.push(call),
      usage: () => {},
      closed: () => {},
    };
    const { session } = await models.open(CALL_SETUP, events);
    session.setCard('Title: "Merge the footer fix?".');
    standIn().askForWork("Merge the footer fix.");
    const call = await until(() => work[0], "the request");
    expect(call.request).toBe("Merge the footer fix.");
    session.sendResult(call.id, "Merged the footer fix.", true);
    await until(() => said.includes("Merged the footer fix."), "the spoken result");
    expect(spoke).toBe(1);
    expect(work).toHaveLength(1);
    session.close();
    await until(
      () => (nova_ ? nova.current.ended : voice.closes === 2),
      "the provider's session closing",
    );
  });
});

describe("a provider's own terms", () => {
  const open = async (
    source: LiveVoiceSource,
    model: string,
    closed: VoiceEvents["closed"] = () => {},
    provider: VoiceEvents["provider"] = () => {},
  ) => {
    withEvery();
    settings.setLiveVoice({
      version: 1,
      pick: { source, model },
      approvals: { [source]: LIVE_VOICE_APPROVAL_VERSION },
    });
    const silent = () => {};
    const events = { audio: silent, cut: silent, heard: silent, said: silent, work: silent };
    const models = new LiveVoiceModels(options);
    return models.open(CALL_SETUP, { ...events, usage: silent, closed, provider });
  };

  // INF-16639: the call's trace keeps how a provider closed its session.
  it.each([
    ["openai", GPT_LIVE_MODEL],
    ["openai", "gpt-realtime-2.1"],
    ["openrouter", "x-ai/grok-voice"],
  ] as const)(
    "tells a call on %s's %s the code and reason its provider closed it with",
    async (source, model) => {
      const closed: Parameters<VoiceEvents["closed"]>[] = [];
      await open(source, model, (...args) => closed.push(args));
      voice.hangUp(1011, "Internal error encountered.");
      await until(() => closed[0], "the provider's close");
      expect(closed).toEqual([
        ["provider-closed", { code: 1011, reason: "Internal error encountered." }],
      ]);
    },
  );

  // INF-16701: the call's trace keeps a provider's error whenever it comes.
  it.each([
    ["openai", GPT_LIVE_MODEL],
    ["openai", "gpt-realtime-2.1"],
    ["openrouter", "x-ai/grok-voice"],
  ] as const)("tells a call on %s's %s the error its provider sent", async (source, model) => {
    const events: ProviderEvent[] = [];
    await open(source, model, undefined, (event) => events.push(event));
    voice.sendsError({
      type: "invalid_request_error",
      code: "session_expired",
      message: "Your session hit the maximum duration of 60 minutes.",
      event_id: "event_9f2",
    });
    expect(await until(() => events.find((event) => event.type === "error"), "the error")).toEqual({
      type: "error",
      error: {
        type: "invalid_request_error",
        code: "session_expired",
        message: "Your session hit the maximum duration of 60 minutes.",
      },
    });
  });

  // A real GPT-Live session stayed silent at the test call's words, and answered in the next one.
  it.each([
    ["once is tried again and kept", 1, { outcome: "passed" }, true],
    ["twice is not kept, and not marked", 2, { outcome: "unreachable", reason: "timeout" }, false],
  ])("a test call silent %s", async (_what, silent, check, kept) => {
    withEvery();
    voice.silentOpenings = silent;
    const models = new LiveVoiceModels({ ...options, silentTryMs: 400, testCallMs: 1_500 });
    await models.refresh();
    const pick = { source: "openai", model: GPT_LIVE_MODEL } as const;
    const view = await models.set({ pick, approve: LIVE_VOICE_APPROVAL_VERSION });
    expect(view.check).toEqual(check);
    expect(settings.getLiveVoice().pick).toEqual(kept ? pick : null);
    expect(voice.urls).toEqual(["/v1/live/sessions", "/v1/live/sessions"]);
    expect(models.models().find((row) => row.model === pick.model)?.refused).toBeFalsy();
  });

  it.each([
    ["gpt-realtime-2.1", "input_audio_buffer.append"],
    [GPT_LIVE_MODEL, "session.input_audio.append"],
  ])("sends %s the person's speech at the 24 kHz OpenAI takes", async (model, type) => {
    const { session } = await open("openai", model);
    // A tenth of a second of a steady tone, as the window captures it.
    const pcm = Buffer.alloc(3_200);
    for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(900, i);
    session.sendAudio(pcm);
    const sent = await until(
      () => voice.received.find((message) => message.type === type),
      "the speech",
    );
    const heard = Buffer.from(String(sent.audio), "base64");
    expect(heard.length).toBeGreaterThanOrEqual(4_796);
    expect(heard.length).toBeLessThanOrEqual(4_800);
    expect(heard.readInt16LE(heard.length - 2)).toBe(900);
    session.close();
  });

  // GPT-Live 1.1 began answering "What's the next card?" before "card" at
  // any eagerness; 1.2 at low waited for the whole request.
  it("opens a GPT-Live pick an earlier build saved on 1.1 as GPT-Live 1.2, told to let the person finish, and keeps the saved row", async () => {
    const { session } = await open("openai", EARLIER_GPT_LIVE_MODEL);
    const start = await until(
      () => voice.received.find((message) => message.type === "session.start"),
      "the session's start",
    );
    expect(start.session).toMatchObject({ model: GPT_LIVE_MODEL, speech_eagerness: "low" });
    session.close();
    const models = new LiveVoiceModels(options);
    await models.refresh();
    expect(models.view()).toMatchObject({
      pick: { source: "openai", model: GPT_LIVE_MODEL },
      state: "ready",
    });
    const row = db.prepare("SELECT value FROM settings WHERE key = ?").get("live-voice") as {
      value: string;
    };
    expect(JSON.parse(row.value).pick).toEqual({ source: "openai", model: EARLIER_GPT_LIVE_MODEL });
  });

  it("leaves nothing in usage for a voice that reports no tokens, as Grok does", async () => {
    voice.countsTokens = false;
    withEvery();
    const models = new LiveVoiceModels(options);
    await models.set({
      pick: { source: "openrouter", model: "x-ai/grok-voice" },
      approve: LIVE_VOICE_APPROVAL_VERSION,
    });
    expect(settings.getLiveVoice().pick).not.toBeNull();
    expect(used).toEqual([]);
  });

  it("counts the tokens Nova reports on the Bedrock account", async () => {
    withEvery();
    const models = new LiveVoiceModels(options);
    await models.refresh();
    await models.set({
      pick: { source: "bedrock", model: NOVA_VOICE_MODELS[0].model },
      approve: LIVE_VOICE_APPROVAL_VERSION,
    });
    expect(used[0]).toEqual({
      taskId: "live-voice-check",
      accountId: "aws",
      model: { provider: "amazon-bedrock", id: NOVA_VOICE_MODELS[0].model },
      usage: { input: 50, output: 9 },
    });
  });
});

/**
 * INF-15947, from Google's own address in INF-15935's live check: Gemini's
 * transcribe models close the app's setup with 1007, and its translate
 * models accept the setup, then close with 1007 at the call's first typed
 * note. docs/live-voice.md: a model whose provider refuses the setup's fields
 * is marked as one that cannot call. Google's other closes, such as 1011 for
 * an internal error, still say nothing about the model.
 *
 * INF-16812: Google closes with 1011 too when the key's project has no
 * prepaid credit left or its quota ran out, and the test call and a call read
 * that as a limit, not a network failure, so Settings says the model is
 * limited.
 */
describe("a Gemini model that closes the test call", () => {
  const TRANSCRIBE = { model: "gemini-3.5-transcribe-live", name: "Gemini 3.5 Transcribe Live" };
  const TRANSLATE = { model: "gemini-4-live-translate", name: "Gemini 4 Live Translate" };
  const LIVE = { model: "gemini-3.8-live", name: "Gemini 3.8 Live" };
  /** Google's close of a test call's setup on its own address, for a project out of prepaid credit (INF-16810). */
  const NO_CREDIT =
    "Your prepayment credits are depleted. Please go to AI Studio at https://aistudio.google.com/projects to manage your project";
  /**
   * Google's quota closes, as developers reported them from Live calls on
   * Google's forum (discuss.ai.google.dev, topics 177118 and 184631): one
   * at a session's start, one after the call's greeting played.
   */
  const QUOTA = "You exceeded your current quota, please check your plan and billing details.";
  const EXHAUSTED = "Resource has been exhausted (e.g. check quota).";
  let gemini: GeminiVoiceStandIn;

  beforeEach(async () => {
    gemini = new GeminiVoiceStandIn();
    options.geminiUrl = await gemini.start();
    options.keys = {
      ...options.keys,
      has: () => true,
      models: async () => ({ ok: true, value: [TRANSCRIBE, TRANSLATE, LIVE] }),
      token: async () => ({ ok: true, value: "auth_tokens/one-session" }),
    };
  });

  afterEach(() => gemini.stop());

  // INF-16639: the call's trace keeps the code and reason Google closed a call's session with.
  it.each([
    ["provider-closed", 1011, "Internal error encountered."],
    [
      "provider-refused",
      1007,
      "client_content turns are not supported for this model. Send audio using realtime_input.audio instead.",
    ],
    ["provider-limited", 1011, NO_CREDIT],
  ] as const)(
    "tells a call Google ended it as %s with its code and reason",
    async (how, code, reason) => {
      settings.setLiveVoice({
        version: 1,
        pick: { source: "gemini", model: TRANSLATE.model },
        approvals: { gemini: LIVE_VOICE_APPROVAL_VERSION },
      });
      gemini.closes = { at: "message", code, reason };
      const closed: Parameters<VoiceEvents["closed"]>[] = [];
      const silent = () => {};
      const { session } = await new LiveVoiceModels(options).open(CALL_SETUP, {
        audio: silent,
        cut: silent,
        heard: silent,
        said: silent,
        work: silent,
        usage: silent,
        closed: (...args) => closed.push(args),
      });
      session.setCard(undefined);
      await until(() => closed[0], "Google's close");
      expect(closed).toEqual([[how, { code, reason }]]);
    },
  );

  it.each<[string, GeminiStandInClose, { model: string; name: string }, LiveVoiceCheck]>([
    [
      "with 1007 at the setup is marked as one that cannot call",
      {
        at: "setup",
        code: 1007,
        reason:
          "The requested combination of response modalities (AUDIO) is not supported by the model. models/gemini-3.5-transcribe-live a",
      },
      TRANSCRIBE,
      { outcome: "refused" },
    ],
    [
      "with 1007 at its first typed note is marked as one that cannot call",
      {
        at: "message",
        code: 1007,
        reason:
          "client_content turns are not supported for this model. Send audio using realtime_input.audio instead.",
      },
      TRANSLATE,
      { outcome: "refused" },
    ],
    [
      "with 1011 at the setup marks nothing",
      { at: "setup", code: 1011, reason: "Internal error encountered." },
      TRANSCRIBE,
      { outcome: "unreachable", reason: "network" },
    ],
    [
      "with 1011 at its first typed note marks nothing",
      { at: "message", code: 1011, reason: "Internal error encountered." },
      TRANSLATE,
      { outcome: "unreachable", reason: "network" },
    ],
    [
      "with Google's out-of-credit close at the setup reads as a limit and marks nothing",
      { at: "setup", code: 1011, reason: NO_CREDIT },
      LIVE,
      { outcome: "unreachable", reason: "limited" },
    ],
    [
      "with Google's out-of-credit close at its first typed note reads as a limit and marks nothing",
      { at: "message", code: 1011, reason: NO_CREDIT },
      LIVE,
      { outcome: "unreachable", reason: "limited" },
    ],
    [
      "with Google's quota close at the setup reads as a limit and marks nothing",
      { at: "setup", code: 1011, reason: QUOTA },
      LIVE,
      { outcome: "unreachable", reason: "limited" },
    ],
    [
      "with Google's quota close after its voice spoke reads as a limit and marks nothing",
      { at: "message", code: 1011, reason: EXHAUSTED, spoke: true },
      LIVE,
      { outcome: "unreachable", reason: "limited" },
    ],
  ])("%s, and the earlier pick stays", async (_what, close, row, check) => {
    const earlier = { source: "openai" as const, model: GPT_LIVE_MODEL };
    settings.setLiveVoice({
      version: 1,
      pick: earlier,
      approvals: { openai: LIVE_VOICE_APPROVAL_VERSION },
    });
    gemini.closes = close;
    const models = new LiveVoiceModels(options);
    await models.refresh();
    const view = await models.set({
      pick: { source: "gemini", model: row.model },
      approve: LIVE_VOICE_APPROVAL_VERSION,
    });
    expect(view.check).toEqual(check);
    expect(view.models.find((listed) => listed.model === row.model)?.refused ?? false).toBe(
      check.outcome === "refused",
    );
    expect(settings.getLiveVoice().pick).toEqual(earlier);
    expect(gemini.sessions).toHaveLength(1);
  });

  it("ends a call Google's out-of-credit close kept from starting as a limit, keeping Google's words for its trace", async () => {
    settings.setLiveVoice({
      version: 1,
      pick: { source: "gemini", model: LIVE.model },
      approvals: { gemini: LIVE_VOICE_APPROVAL_VERSION },
    });
    gemini.closes = { at: "setup", code: 1011, reason: NO_CREDIT };
    const silent = () => {};
    const failed = await new LiveVoiceModels(options)
      .open(CALL_SETUP, {
        audio: silent,
        cut: silent,
        heard: silent,
        said: silent,
        work: silent,
        usage: silent,
        closed: silent,
      })
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    expect(failed).toBeInstanceOf(NoVoice);
    expect((failed as NoVoice).why).toEqual({ outcome: "unreachable", reason: "limited" });
    expect(failureOf(failed)).toBe(`unreachable limited: closed during setup: 1011 ${NO_CREDIT}`);
  });
});
