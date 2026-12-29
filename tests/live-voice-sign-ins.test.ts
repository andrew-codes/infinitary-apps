import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  accountStore,
  type SignInStore,
  signInChoices,
  signInReach,
} from "../scripts/live-voice/signIns.ts";
import { LiveVoiceModels, type LiveVoiceModelsOptions } from "../src/core/call/liveVoiceModels.ts";
import { NovaVoiceStandIn } from "../src/core/call/novaVoiceStandIn.ts";
import { VoiceStandIn } from "../src/core/call/voiceStandIn.ts";
import type { AccountRecord } from "../src/core/pi/accountRecord.ts";
import { connectNova } from "../src/core/pi/bedrockVoice.ts";
import { openInMemoryDatabase } from "../src/core/storage/db.ts";
import { SettingsStore } from "../src/core/storage/settingsStore.ts";
import {
  GROK_VOICE_MODEL,
  LIVE_VOICE_APPROVAL_VERSION,
  type LiveVoicePick,
  NOVA_VOICE_MODELS,
} from "../src/shared/liveVoice.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";

/**
 * The call replay reaches Grok Voice and Nova Sonic only on a sign-in its
 * command line names (docs/live-voice.md, "The call replay"). Each voice here
 * runs the app's own list and test call against a stand-in for its provider,
 * so this shows which sign-in the replay reaches and what it sends, never
 * what a real voice model says.
 */

const KEY_ID = "AKIDREPLAYNOVATEST";

const record = (id: string, providerId: string, kind: AccountRecord["kind"], enabled = true) =>
  ({ id, providerId, kind, label: `${id} label`, enabled, createdAt: 1 }) as AccountRecord;

const ACCOUNTS = [
  record("grok-plan", "xai", "subscription_oauth"),
  record("grok-key", "xai", "api_key"),
  record("grok-off", "xai", "subscription_oauth", false),
  record("aws", "amazon-bedrock", "api_key"),
  record("codex", "openai-codex", "subscription_oauth"),
];

/** A store over `ACCOUNTS` that counts every runtime bound, so a test can say none was. */
function store(): SignInStore & { bound: string[] } {
  const bound: string[] = [];
  return {
    bound,
    list: (providerId?: string) =>
      ACCOUNTS.filter((account) => !providerId || account.providerId === providerId),
    get: (id: string) => ACCOUNTS.find((account) => account.id === id),
    runtimeFor: async (id: string) => {
      bound.push(id);
      return {
        isUsingOAuth: () => true,
        getAuth: async () => ({
          auth: { apiKey: `${id}-token` },
          env: { AWS_REGION: "us-east-1", AWS_PROFILE: "fixture" },
        }),
      } as unknown as Awaited<ReturnType<SignInStore["runtimeFor"]>>;
    },
  };
}

let voice: VoiceStandIn;
let nova: NovaVoiceStandIn;
let voiceUrl: string;
let novaUrl: string;

beforeEach(async () => {
  const aws = scratchDir("infinitary-replay-nova-");
  writeFileSync(
    join(aws, "credentials"),
    `[fixture]\naws_access_key_id=${KEY_ID}\naws_secret_access_key=disposable\n`,
    { mode: 0o600 },
  );
  vi.stubEnv("AWS_SHARED_CREDENTIALS_FILE", join(aws, "credentials"));
  vi.stubEnv("AWS_CONFIG_FILE", join(aws, "config"));
  voice = new VoiceStandIn();
  voiceUrl = await voice.start();
  nova = new NovaVoiceStandIn();
  novaUrl = await nova.start();
});

afterEach(async () => {
  await voice.stop();
  await nova.stop();
  vi.unstubAllEnvs();
});

/** The app's list and test call over the replay's reach, as `modelsFor` builds them. */
function models(reach: ReturnType<typeof signInReach>): LiveVoiceModels {
  const options: LiveVoiceModelsOptions = {
    settings: new SettingsStore(openInMemoryDatabase()),
    keys: {
      has: () => false,
      available: () => false,
      set: async () => {},
      remove: async () => {},
      models: async () => ({ ok: false, why: "no-key" }),
      token: async () => ({ ok: false, why: "no-key" }),
    },
    ...reach,
    grokUrl: voiceUrl,
    openAi: { accounts: () => [], socket: () => Promise.reject(new Error("no OpenAI key")) },
    openRouter: { accounts: () => [], key: async () => undefined },
    geminiUrl: "http://127.0.0.1:9",
    recordUsage: () => {},
    testCallMs: 4_000,
  };
  return new LiveVoiceModels(options);
}

const connect: Parameters<typeof signInReach>[2] = (place, model) =>
  connectNova(place, model, novaUrl);

async function testCall(reach: ReturnType<typeof signInReach>, pick: LiveVoicePick) {
  const listed = models(reach);
  await listed.refresh();
  return {
    rows: listed.models().map((row) => row.model),
    view: await listed.set({ pick, approve: LIVE_VOICE_APPROVAL_VERSION }),
  };
}

describe("the replay's sign-ins", () => {
  it("lists the Grok subscription sign-ins and Bedrock accounts it may name, binding none", () => {
    const accounts = store();
    expect(signInChoices(accounts)).toEqual([
      { kind: "grok", id: "grok-plan", label: "grok-plan label", enabled: true },
      { kind: "grok", id: "grok-off", label: "grok-off label", enabled: false },
      { kind: "bedrock", id: "aws", label: "aws label", enabled: true },
    ]);
    expect(accounts.bound).toEqual([]);
  });

  it("reaches no sign-in nobody named", async () => {
    const accounts = store();
    const { rows, view } = await testCall(signInReach(accounts, {}, connect), {
      source: "xai",
      model: GROK_VOICE_MODEL,
    });
    expect(rows).toEqual([]);
    expect(view.check).toEqual({ outcome: "unreachable", reason: "no-account" });
    expect(accounts.bound).toEqual([]);
    expect(voice.urls).toEqual([]);
  });

  it.each([
    [
      "an account the app does not keep",
      { grok: "grok-gone" },
      /--grok-account grok-gone names no Grok subscription sign-in/,
    ],
    [
      "a Grok API key, which Grok Voice does not take",
      { grok: "grok-key" },
      /names no Grok subscription sign-in/,
    ],
    [
      "another provider's account",
      { bedrock: "codex" },
      /--bedrock-account codex names no Amazon Bedrock account/,
    ],
    ["an account that is off", { grok: "grok-off" }, /names an account that is off/],
  ])("refuses %s before reading any sign-in", (_what, named, refusal) => {
    const accounts = store();
    expect(() => signInReach(accounts, named, connect)).toThrow(refusal);
    expect(accounts.bound).toEqual([]);
  });

  it("binds only the named sign-in", async () => {
    const accounts = store();
    const reach = signInReach(accounts, { grok: "grok-plan" }, connect);
    await expect(reach.bindGrok("grok-off")).rejects.toThrow(/not a named sign-in/);
    expect(reach.bedrock.accounts()).toEqual([]);
    expect(accounts.bound).toEqual([]);
  });

  it("holds Grok Voice's test call on the named Grok subscription sign-in", async () => {
    const accounts = store();
    const kept: string[] = [];
    const reach = signInReach(accounts, { grok: "grok-plan" }, connect, (token) =>
      kept.push(token),
    );
    const { rows, view } = await testCall(reach, { source: "xai", model: GROK_VOICE_MODEL });
    expect(rows).toEqual([GROK_VOICE_MODEL]);
    expect(view.check).toEqual({ outcome: "passed" });
    expect(voice.urls.at(-1)).toBe(`/v1/realtime?model=${GROK_VOICE_MODEL}`);
    expect(voice.headers.at(-1)?.authorization).toBe("Bearer grok-plan-token");
    // The replay keeps the token it hears here out of every file it writes.
    expect(new Set(kept)).toEqual(new Set(["grok-plan-token"]));
    expect(new Set(accounts.bound)).toEqual(new Set(["grok-plan"]));
  });

  it.each(NOVA_VOICE_MODELS.map((row) => [row.name, row.model]))(
    "holds %s's test call on the named Bedrock account's AWS profile",
    async (_name, model) => {
      const accounts = store();
      const { rows, view } = await testCall(signInReach(accounts, { bedrock: "aws" }, connect), {
        source: "bedrock",
        model,
      });
      expect(rows).toEqual(NOVA_VOICE_MODELS.map((row) => row.model));
      expect(view.check).toEqual({ outcome: "passed" });
      expect(nova.current.path).toBe(
        `/model/${encodeURIComponent(model)}/invoke-with-bidirectional-stream`,
      );
      expect(nova.current.authorization?.match(/Credential=(\w+)/)?.[1]).toBe(KEY_ID);
      expect(new Set(accounts.bound)).toEqual(new Set(["aws"]));
    },
  );

  it("opens the app's own account store read-only", () => {
    const opened = accountStore(scratchDir("infinitary-replay-profile-"));
    expect(signInChoices(opened)).toEqual([]);
    expect(() => (opened as unknown as { remove: unknown }).remove).toThrow(
      /cannot change account metadata/,
    );
  });
});
