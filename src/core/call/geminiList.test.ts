import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type LiveVoiceView, liveVoiceViewSchema } from "@shared/liveVoice";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { SecretBroker } from "../secrets/brokers";
import { type AppDatabase, openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import { liveVoiceKeys } from "./liveVoiceKeys";
import { LiveVoiceModels } from "./liveVoiceModels";

/**
 * A person with a valid Gemini key saw "Google lists no live voice for this
 * key", whatever Google had answered. The captain's fix names the voices left
 * out and every one Infinitary supports when a list held nothing else, and
 * says why when no list could be read (docs/live-voice/gemini-list.md).
 *
 * Google's answers go through the app's own broker: lists cut from its live
 * model list as a Gemini key read it, and refusals in Google's own words.
 */

type Row = { name: string; supportedGenerationMethods: string[] };

const LISTED = (
  JSON.parse(readFileSync(join(__dirname, "fixtures", "geminiLiveList.json"), "utf8")) as {
    list: { models: Row[] };
  }
).list.models;
const rows = (...models: string[]) =>
  LISTED.filter((row) => models.includes(row.name.replace("models/", "")));
/** A model that holds no live session, which every key's list also carries. */
const WRITTEN: Row = {
  name: "models/gemini-3.8-flash",
  supportedGenerationMethods: ["generateContent", "countTokens"],
};

const list = (...models: Row[]) => Response.json({ models: [WRITTEN, ...models] });
/** A refusal in the shape of Google's error answers. */
const refusal = (code: number, status: string, message: string, reason?: string) => () =>
  Response.json(
    {
      error: {
        code,
        message,
        status,
        ...(reason
          ? {
              details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason }],
            }
          : {}),
      },
    },
    { status: code },
  );
const REFUSED_REGION = refusal(
  400,
  "FAILED_PRECONDITION",
  "User location is not supported for the API use.",
);
const REFUSED_KEY = refusal(
  400,
  "INVALID_ARGUMENT",
  "API key not valid. Please pass a valid API key.",
  "API_KEY_INVALID",
);

let db: AppDatabase;
let google: () => Response;
let home: LiveVoiceModels;

beforeEach(() => {
  db = openInMemoryDatabase();
  const settings = new SettingsStore(db);
  let broker: SecretBroker | undefined;
  let kept = 0;
  const keys = liveVoiceKeys({
    settings,
    url: "https://generativelanguage.googleapis.com",
    fetch: async () => google(),
    secrets: {
      shown: () => true,
      keepHidden: async () => `gemini-key-${++kept}`,
      forgetHidden: async () => true,
      registerBroker: (registered) => {
        broker = registered;
      },
      use: async ({ input }) => {
        const prepared = await broker?.prepare(input);
        if (!prepared) return { state: "unavailable" };
        const result = await prepared.run({ key: Buffer.from("a-made-up-key") });
        return { state: "completed", result };
      },
    },
  });
  home = new LiveVoiceModels({
    settings,
    keys,
    grokAccounts: () => [],
    bindGrok: () => Promise.reject(new Error("no call in this test")),
    bedrock: {
      accounts: () => [],
      place: async () => undefined,
      connect: () => () => Promise.reject(new Error("no call in this test")),
    },
    openAi: { accounts: () => [], socket: () => Promise.reject(new Error("no call in this test")) },
    openRouter: { accounts: () => [], key: async () => undefined },
    geminiUrl: "https://generativelanguage.googleapis.com",
    recordUsage: () => {},
  });
});
afterEach(() => db.close());

/** What Settings reads once a key is given and Google answers it. */
async function keyed(answer: () => Response): Promise<LiveVoiceView> {
  google = answer;
  return liveVoiceViewSchema.parse(await home.setKey("a-made-up-key"));
}
const row = (view: LiveVoiceView) => view.sources?.find((source) => source.source === "gemini");
const voices = (view: LiveVoiceView) => [
  row(view)?.state,
  row(view)?.voices.map((voice) => voice.name),
];

const ONLY_3_1 = () => list(...rows("gemini-3.1-flash-live-preview"));
const SUPPORTED = ["Gemini 3.8 Live", "Gemini 4 Live"];

it("names every live voice Google listed and Live voice left out, beside every one it supports", async () => {
  const one = await keyed(ONLY_3_1);
  expect(voices(one)).toEqual(["ready", []]);
  expect(one.geminiLeftOut).toEqual({
    names: ["Gemini 3.1 Flash Live Preview"],
    supported: SUPPORTED,
  });
  const several = await keyed(() =>
    list(
      ...rows(
        "gemini-3.5-transcribe-live",
        "gemini-3.1-flash-live-preview",
        "gemini-3.8-live-extended-thinking",
        "gemini-4-live-translate",
      ),
    ),
  );
  expect(several.geminiLeftOut?.names).toEqual([
    "Gemini 3.5 Transcribe Live",
    "Gemini 3.1 Flash Live Preview",
    "Gemini 3.8 Live Extended Thinking",
    "Gemini 4 Live Translate",
  ]);
});

it.each([
  ["a list with no live voice", () => list(), []],
  [
    "a list with a voice it offers beside one left out",
    () => list(...rows("gemini-3.1-flash-live-preview", "gemini-4-live")),
    ["Gemini 4 Live"],
  ],
])("names none left out after %s", async (_answer, answer, offered) => {
  const view = await keyed(answer);
  expect(voices(view)).toEqual(["ready", offered]);
  expect(view.geminiLeftOut).toBeUndefined();
});

/** Each way the list cannot be read, with the reason the row gives. A refused region is the case a person met. */
const UNREAD: [string, () => Response, string][] = [
  ["Google does not serve the network's region", REFUSED_REGION, "list-region"],
  [
    "the key's request limit is reached",
    refusal(429, "RESOURCE_EXHAUSTED", "Resource has been exhausted (e.g. check quota)."),
    "list-limited",
  ],
  [
    "the computer has no way to Google",
    () => {
      throw new TypeError("fetch failed");
    },
    "list-unreachable",
  ],
  [
    "Google does not answer in time",
    () => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    },
    "list-unreachable",
  ],
  [
    "Google's server is down",
    refusal(503, "UNAVAILABLE", "The service is currently unavailable."),
    "list-failed",
  ],
  [
    "a page that is no list comes back",
    () => new Response("<html>Sign in to the network</html>"),
    "list-failed",
  ],
];

it.each(UNREAD)("locks Google's row with its key kept when %s", async (_case, answer, reason) => {
  const view = await keyed(answer);
  expect(row(view)).toEqual({ source: "gemini", state: "locked", reason, voices: [] });
  expect(view.geminiKey).toBe("kept");
  expect(view.geminiLeftOut).toBeUndefined();
});

it("names the key when Google refuses the key with the status it refuses a region with", async () => {
  const view = await keyed(REFUSED_KEY);
  expect(row(view)).toMatchObject({ state: "locked", reason: "key-rejected" });
  expect(view.geminiKey).toBe("rejected");
});

it.each(UNREAD)("keeps a list already read when, later, %s", async (_case, answer) => {
  for (const read of [
    () => list(...rows("gemini-3.8-live", "gemini-4-live")),
    ONLY_3_1,
    () => list(),
  ]) {
    const before = await keyed(read);
    google = answer;
    await home.refresh();
    expect(home.view()).toEqual(before);
  }
});

it("says why a new key's list could not be read, not what the replaced key's held", async () => {
  for (const read of [ONLY_3_1, () => list()]) {
    await keyed(read);
    const view = await keyed(REFUSED_REGION);
    expect(row(view)).toMatchObject({ state: "locked", reason: "list-region" });
    expect(view.geminiLeftOut).toBeUndefined();
  }
});

it("reads the list again after a failed read, and shows its voices", async () => {
  await keyed(REFUSED_REGION);
  google = () => list(...rows("gemini-3.8-live", "gemini-4-live"));
  await home.refresh();
  expect(voices(home.view())).toEqual(["ready", ["Gemini 3.8 Live", "Gemini 4 Live"]]);
});
