import { join } from "node:path";
import {
  GPT_LIVE_MODEL,
  LIVE_VOICE_SOURCES,
  type LiveVoiceCatalog,
  type LiveVoiceLock,
  type LiveVoiceSource,
  liveVoiceViewSchema,
} from "@shared/liveVoice";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedOpenAiConnection } from "../../../tests/helpers/openAiConnection";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { liveVoiceCatalogFor } from "../connection/liveVoiceCatalogCompatibility";
import { bedrockVoiceMiss, bedrockVoicePlace } from "../pi/bedrockVoice";
import { CustomApiAccountOwner } from "../pi/customApiAccounts";
import { type AppDatabase, openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import type { LiveVoiceKeys } from "./liveVoiceKeys";
import { LiveVoiceModels, type VoiceAccount } from "./liveVoiceModels";

/**
 * INF-16350, from the captain's words: "the selection UX doesn't even tell
 * them what providers we can work with, so it's a dead end." Live voice lists
 * every provider, and one that offers nothing says why from the sign-ins and
 * keys this computer keeps, as AccountVault lists them, saved Amazon Bedrock
 * settings and saved OpenAI connections read by their real owners.
 */

const GROK_SUBSCRIPTION: VoiceAccount = { id: "grok", enabled: true, kind: "subscription_oauth" };
const GROK_API_KEY: VoiceAccount = { id: "grok-key", enabled: true, kind: "api_key" };
const CODEX: VoiceAccount = { id: "codex", enabled: true, kind: "subscription_oauth" };
const BEDROCK: VoiceAccount = { id: "bedrock", enabled: true, kind: "api_key" };
const OPENROUTER: VoiceAccount = { id: "openrouter", enabled: true, kind: "api_key" };

type GeminiKey = "none" | "kept" | "rejected" | "no-storage";

let owner: CustomApiAccountOwner;
let accountsDir: string;
let grok: VoiceAccount[];
let codex: VoiceAccount[];
let bedrock: { account: VoiceAccount; env: Record<string, string> }[];
let openRouter: VoiceAccount[];
let openAi: string[];
let gemini: GeminiKey;
// One migrated database per test: opening one per listing left all 1,500 of the
// bounded check's databases open until the file ended.
let settingsDb: AppDatabase;

beforeEach(() => {
  settingsDb = openInMemoryDatabase();
  owner = new CustomApiAccountOwner();
  accountsDir = join(scratchDir("live-voice-catalog-"), "accounts");
  grok = [];
  codex = [];
  bedrock = [];
  openRouter = [];
  openAi = [];
  gemini = "none";
});
afterEach(() => {
  for (const id of openAi) owner.close(id);
  settingsDb.close();
});

function keys(): LiveVoiceKeys {
  return {
    available: () => gemini !== "no-storage",
    has: () => gemini === "kept" || gemini === "rejected",
    set: async () => {},
    remove: async () => {},
    models: async () =>
      gemini === "kept"
        ? { ok: true, value: [{ model: "gemini-3.8-live", name: "Gemini 3.8 Live" }] }
        : { ok: false, why: gemini === "rejected" ? "rejected" : "no-key" },
    token: async () => ({ ok: false, why: "no-key" }),
  };
}

async function listed(): Promise<LiveVoiceModels> {
  const models = new LiveVoiceModels({
    settings: new SettingsStore(settingsDb),
    keys: keys(),
    grokAccounts: () => grok,
    bindGrok: () => Promise.reject(new Error("no call in this test")),
    bedrock: {
      accounts: () => bedrock.map(({ account }) => account),
      place: async (id) => {
        const env = bedrock.find(({ account }) => account.id === id)?.env;
        return bedrockVoicePlace(env) ?? bedrockVoiceMiss(env);
      },
      connect: () => () => Promise.reject(new Error("no call in this test")),
    },
    openAi: {
      accounts: () => openAi.filter((id) => owner.openAiVoices(id)),
      socket: () => Promise.reject(new Error("no call in this test")),
      miss: () => openAi.map((id) => owner.openAiVoiceMiss(id)).find(Boolean),
      subscriptions: () => codex,
    },
    openRouter: { accounts: () => openRouter, key: async () => undefined },
    geminiUrl: "https://generativelanguage.googleapis.com",
    recordUsage: () => {},
  });
  await models.refresh();
  return models;
}

async function catalog(): Promise<LiveVoiceCatalog[]> {
  return (await listed()).catalog();
}

function connectOpenAi(enabled: boolean, baseUrl?: string, input: Record<string, unknown> = {}) {
  const id = `openai-${openAi.length}`;
  owner.attach(seedOpenAiConnection(accountsDir, id, baseUrl, input), enabled);
  openAi.push(id);
}

async function reason(source: LiveVoiceSource): Promise<LiveVoiceLock | "ready"> {
  const entry = (await catalog()).find((row) => row.source === source);
  if (!entry) throw new Error(`${source} is missing from the list`);
  return entry.state === "ready" ? "ready" : entry.reason;
}

it("lists every provider with only a Grok subscription, the other four locked with what they offer", async () => {
  grok = [GROK_SUBSCRIPTION];
  expect(await catalog()).toEqual([
    {
      source: "xai",
      state: "ready",
      voices: [{ model: "grok-voice-latest", name: "Grok Voice", moves: "full" }],
    },
    { source: "gemini", state: "locked", reason: "no-key", voices: [] },
    {
      source: "openai",
      state: "locked",
      reason: "no-account",
      voices: [
        { model: "gpt-live-1.2", name: "GPT-Live 1.2", moves: "talks" },
        { model: "gpt-realtime-2.1", name: "GPT-Realtime-2.1", moves: "full" },
      ],
    },
    {
      source: "bedrock",
      state: "locked",
      reason: "no-account",
      voices: [
        { model: "amazon.nova-2-5-sonic", name: "Nova 2.5 Sonic", moves: "answers" },
        { model: "amazon.nova-2-sonic-v1:0", name: "Nova 2 Sonic", moves: "answers" },
      ],
    },
    {
      source: "openrouter",
      state: "locked",
      reason: "no-account",
      voices: [{ model: "x-ai/grok-voice", name: "Grok Voice", moves: "full" }],
    },
  ]);
});

describe("Grok", () => {
  it("says a Grok API key alone does not include the voice", async () => {
    grok = [GROK_API_KEY];
    expect(await reason("xai")).toBe("key-only");
  });
  it("says a paused subscription is paused", async () => {
    grok = [{ ...GROK_SUBSCRIPTION, enabled: false }, GROK_API_KEY];
    expect(await reason("xai")).toBe("paused");
  });
  it("says a subscription that lost its sign-in is signed out", async () => {
    grok = [{ ...GROK_SUBSCRIPTION, connected: false }];
    expect(await reason("xai")).toBe("signed-out");
  });
});

describe("Google", () => {
  it.each<[GeminiKey, LiveVoiceLock]>([
    ["none", "no-key"],
    ["rejected", "key-rejected"],
    ["no-storage", "no-storage"],
  ])("with the key %s says %s", async (key, expected) => {
    gemini = key;
    expect(await reason("gemini")).toBe(expected);
  });
  it("is ready with the voices Google lists for a kept key", async () => {
    gemini = "kept";
    const entry = (await catalog()).find((row) => row.source === "gemini");
    expect(entry).toEqual({
      source: "gemini",
      state: "ready",
      voices: [{ model: "gemini-3.8-live", name: "Gemini 3.8 Live", moves: "answers" }],
    });
  });
});

describe("OpenAI", () => {
  it("says a Codex subscription does not include its voices", async () => {
    codex = [CODEX];
    expect(await reason("openai")).toBe("other-plan");
  });
  it("names a saved connection's miss over a Codex subscription", async () => {
    codex = [CODEX];
    connectOpenAi(false);
    expect(await reason("openai")).toBe("paused");
  });
  it.each<[string, string, Record<string, unknown>, LiveVoiceLock]>([
    ["another address on OpenAI's host", "https://api.openai.com/v2", {}, "custom-address"],
    [
      "a key from a command",
      "https://api.openai.com/v1",
      { key: "", tokenCommand: { command: "op read openai", refreshSeconds: 3600 } },
      "key-command",
    ],
    ["no key", "https://api.openai.com/v1", { key: "", noKey: true }, "no-key"],
  ])("says a connection with %s does not reach the voices", async (_which, url, input, miss) => {
    connectOpenAi(true, url, input);
    expect(await reason("openai")).toBe(miss);
  });
  it("is ready through a connection with a key at OpenAI's own address", async () => {
    codex = [CODEX];
    connectOpenAi(true);
    const entry = (await catalog()).find((row) => row.source === "openai");
    expect(entry?.state).toBe("ready");
    expect(entry?.voices.map((voice) => voice.model)).toContain(GPT_LIVE_MODEL);
  });
  it("leaves a connection to another server out of the reason", async () => {
    connectOpenAi(true, "https://gateway.example.com/v1");
    expect(await reason("openai")).toBe("no-account");
  });
});

describe("Amazon Bedrock", () => {
  it.each<[string, Record<string, string>, LiveVoiceLock]>([
    ["a Bedrock key and no AWS profile", { AWS_REGION: "us-east-1" }, "no-profile"],
    [
      "a region Nova Sonic is not served in",
      { AWS_REGION: "sa-east-1", AWS_PROFILE: "work" },
      "region",
    ],
    [
      "an organization's address",
      {
        AWS_REGION: "us-east-1",
        AWS_PROFILE: "work",
        INFINITARY_BEDROCK_ADDRESS: "https://gateway.example.test",
        INFINITARY_BEDROCK_NETWORK: "private",
      },
      "custom-address",
    ],
  ])("says a sign-in with %s does not reach Nova Sonic", async (_which, env, expected) => {
    bedrock = [{ account: BEDROCK, env }];
    expect(await reason("bedrock")).toBe(expected);
  });
  it("is ready with a profile in a Nova Sonic region", async () => {
    bedrock = [{ account: BEDROCK, env: { AWS_REGION: "us-east-1", AWS_PROFILE: "work" } }];
    expect(await reason("bedrock")).toBe("ready");
  });
  it("says a paused sign-in is paused", async () => {
    bedrock = [
      {
        account: { ...BEDROCK, enabled: false },
        env: { AWS_REGION: "us-east-1", AWS_PROFILE: "w" },
      },
    ];
    expect(await reason("bedrock")).toBe("paused");
  });
});

describe("OpenRouter", () => {
  it("says a paused sign-in is paused", async () => {
    openRouter = [{ ...OPENROUTER, enabled: false }];
    expect(await reason("openrouter")).toBe("paused");
  });
  it("is ready with a sign-in that is on", async () => {
    openRouter = [OPENROUTER];
    expect(await reason("openrouter")).toBe("ready");
  });
});

/**
 * A bounded check of two rules, over every combination of the sign-in
 * states below for all five providers (5 × 4 × 5 × 5 × 3 = 1,500 homes):
 * every provider is listed once in the app's order, ready exactly when it
 * offers a voice to pick (with the reason each state gives otherwise), the
 * voices it lists ready are the ones its state offers, and
 * the voices it lists ready are the ones a pick may name; and every view the
 * home sends reads under the strict schema of a window from before the
 * catalog, while a current window gets it whole.
 */
describe("every combination of sign-ins", () => {
  /** A state, the reason it gives, and the voices it offers to pick when ready. */
  type State = {
    label: string;
    set: () => void;
    expect: LiveVoiceLock | "ready";
    voices?: string[];
  };
  const GROK_STATES: State[] = [
    {
      label: "no Grok",
      set: () => {
        grok = [];
      },
      expect: "no-account",
    },
    {
      label: "Grok subscription",
      set: () => {
        grok = [GROK_SUBSCRIPTION];
      },
      expect: "ready",
      voices: ["xai/grok-voice-latest"],
    },
    {
      label: "paused Grok",
      set: () => {
        grok = [{ ...GROK_SUBSCRIPTION, enabled: false }];
      },
      expect: "paused",
    },
    {
      label: "signed-out Grok",
      set: () => {
        grok = [{ ...GROK_SUBSCRIPTION, connected: false }];
      },
      expect: "signed-out",
    },
    {
      label: "Grok API key",
      set: () => {
        grok = [GROK_API_KEY];
      },
      expect: "key-only",
    },
  ];
  const GEMINI_STATES: State[] = [
    {
      label: "no Gemini key",
      set: () => {
        gemini = "none";
      },
      expect: "no-key",
    },
    {
      label: "Gemini key",
      set: () => {
        gemini = "kept";
      },
      expect: "ready",
      voices: ["gemini/gemini-3.8-live"],
    },
    {
      label: "rejected Gemini key",
      set: () => {
        gemini = "rejected";
      },
      expect: "key-rejected",
    },
    {
      label: "no protected storage",
      set: () => {
        gemini = "no-storage";
      },
      expect: "no-storage",
    },
  ];
  const OPENAI_STATES: State[] = [
    {
      label: "no OpenAI",
      set: () => {
        openAi = [];
        codex = [];
      },
      expect: "no-account",
    },
    {
      label: "Codex",
      set: () => {
        openAi = [];
        codex = [CODEX];
      },
      expect: "other-plan",
    },
    {
      label: "OpenAI key",
      set: () => {
        openAi = ["openai-on"];
        codex = [];
      },
      expect: "ready",
      voices: ["openai/gpt-live-1.2", "openai/gpt-realtime-2.1"],
    },
    {
      label: "paused OpenAI",
      set: () => {
        openAi = ["openai-paused"];
        codex = [CODEX];
      },
      expect: "paused",
    },
    {
      label: "OpenAI elsewhere",
      set: () => {
        openAi = ["openai-v2"];
        codex = [];
      },
      expect: "custom-address",
    },
  ];
  const ON_AWS = { AWS_REGION: "us-west-2", AWS_PROFILE: "work" };
  const BEDROCK_STATES: State[] = [
    {
      label: "no Bedrock",
      set: () => {
        bedrock = [];
      },
      expect: "no-account",
    },
    {
      label: "Bedrock profile",
      set: () => {
        bedrock = [{ account: BEDROCK, env: ON_AWS }];
      },
      expect: "ready",
      voices: ["bedrock/amazon.nova-2-5-sonic", "bedrock/amazon.nova-2-sonic-v1:0"],
    },
    {
      label: "Bedrock key",
      set: () => {
        bedrock = [{ account: BEDROCK, env: { AWS_REGION: "us-west-2" } }];
      },
      expect: "no-profile",
    },
    {
      label: "Bedrock region",
      set: () => {
        bedrock = [{ account: BEDROCK, env: { ...ON_AWS, AWS_REGION: "ca-central-1" } }];
      },
      expect: "region",
    },
    {
      label: "paused Bedrock",
      set: () => {
        bedrock = [{ account: { ...BEDROCK, enabled: false }, env: ON_AWS }];
      },
      expect: "paused",
    },
  ];
  const OPENROUTER_STATES: State[] = [
    {
      label: "no OpenRouter",
      set: () => {
        openRouter = [];
      },
      expect: "no-account",
    },
    {
      label: "OpenRouter",
      set: () => {
        openRouter = [OPENROUTER];
      },
      expect: "ready",
      voices: ["openrouter/x-ai/grok-voice"],
    },
    {
      label: "paused OpenRouter",
      set: () => {
        openRouter = [{ ...OPENROUTER, enabled: false }];
      },
      expect: "paused",
    },
  ];
  /** The list as a window from before the catalog reads it: the same shape, strict, without `sources`. */
  const olderView = liveVoiceViewSchema.omit({ sources: true }).strict();
  const BEFORE = ["live-voice-sources", "live-voice-check-tried"];

  it("lists each provider once, ready exactly when it offers a voice to pick, and every view reads in an older window", async () => {
    owner.attach(seedOpenAiConnection(accountsDir, "openai-on"), true);
    owner.attach(seedOpenAiConnection(accountsDir, "openai-paused"), false);
    owner.attach(seedOpenAiConnection(accountsDir, "openai-v2", "https://api.openai.com/v2"), true);
    let cases = 0;
    try {
      for (const g of GROK_STATES)
        for (const k of GEMINI_STATES)
          for (const o of OPENAI_STATES)
            for (const b of BEDROCK_STATES)
              for (const r of OPENROUTER_STATES) {
                const states = [g, k, o, b, r];
                for (const state of states) state.set();
                const home = await listed();
                const sources = home.catalog();
                const named = states.map((state) => state.label).join(", ");
                expect(
                  sources.map((entry) => entry.source),
                  named,
                ).toEqual([...LIVE_VOICE_SOURCES]);
                expect(
                  sources.map((entry) => (entry.state === "ready" ? "ready" : entry.reason)),
                  named,
                ).toEqual(states.map((state) => state.expect));
                const ready = sources.flatMap((entry) =>
                  entry.state === "ready"
                    ? entry.voices.map((voice) => `${entry.source}/${voice.model}`)
                    : [],
                );
                expect(ready, named).toEqual(states.flatMap((state) => state.voices ?? []));
                // A pick may name exactly the voices listed ready.
                expect(ready, named).toEqual(
                  home.models().map((row) => `${row.source}/${row.model}`),
                );
                const view = home.view();
                expect(
                  olderView.safeParse(liveVoiceCatalogFor("inf:settings:live-voice", view, BEFORE))
                    .success,
                  named,
                ).toBe(true);
                expect(
                  liveVoiceCatalogFor("inf:settings:live-voice", view, [
                    ...BEFORE,
                    "live-voice-catalog",
                  ]),
                  named,
                ).toEqual(view);
                cases++;
              }
    } finally {
      for (const id of ["openai-on", "openai-paused", "openai-v2"]) owner.close(id);
    }
    expect(cases).toBe(1500);
  });
});
