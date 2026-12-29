import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cardSchema } from "@shared/cards";
import {
  type CallLive,
  GPT_LIVE_MODEL,
  GROK_VOICE_MODEL,
  LIVE_VOICE_APPROVAL_VERSION,
} from "@shared/liveVoice";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { retoldInstructions } from "../prompts/liveVoiceCall";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import { Calls } from "./calls";
import { callTraces } from "./callTrace";
import { CARD_NOTE_CHARS } from "./cardNote";
import type { LiveVoiceKeys } from "./liveVoiceKeys";
import { LiveVoiceModels, voiceLimits } from "./liveVoiceModels";
import type { SpeechDetector } from "./speechDetector";
import { VoiceStandIn } from "./voiceStandIn";

/**
 * INF-14725, from the captain's words: "when the user is not talking at all,
 * we pause the stream to avoid cost", and "it should cover all voice models in
 * the same way". These run the real call service, the quiet layer and the Grok
 * Voice adapter against a stand-in for xAI's realtime address; the detector is
 * a stand-in that hears speech in pieces whose first byte is 1
 * (`speechDetector.test.ts` owns what the real one hears).
 */

const NO_GEMINI_KEY: LiveVoiceKeys = {
  has: () => false,
  available: () => true,
  set: async () => {},
  remove: async () => {},
  models: async () => ({ ok: false, why: "no-key" }),
  token: async () => ({ ok: false, why: "no-key" }),
};

const detector: SpeechDetector = { hears: async (pcm) => pcm[0] === 1 };

const piece = (speech: boolean) => {
  const pcm = Buffer.alloc(4_800);
  pcm[0] = speech ? 1 : 0;
  pcm[1] = 7;
  return pcm.toString("base64");
};

let standIn: VoiceStandIn;
let standInUrl: string;
let calls: Calls;
let settings: SettingsStore;
let models: LiveVoiceModels;

async function until<T>(read: () => T | undefined, what: string): Promise<T> {
  for (let tries = 0; tries < 400; tries += 1) {
    const value = read();
    if (value !== undefined && value !== false) return value;
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`never saw ${what}`);
}

/** The voices list on the stand-in, whose call closes its session once nobody has spoken for `quietMs`. */
function voiceModels(quietMs: number): LiveVoiceModels {
  return new LiveVoiceModels({
    settings,
    keys: NO_GEMINI_KEY,
    grokAccounts: () => [{ id: "grok-personal", enabled: true, kind: "subscription_oauth" }],
    bindGrok: async () => ({
      isUsingOAuth: () => true,
      getAuth: async () => ({ auth: { apiKey: "grok-sign-in-token" } }),
    }),
    grokUrl: standInUrl,
    bedrock: {
      accounts: () => [],
      place: async () => undefined,
      connect: () => () => Promise.reject(new Error("no Bedrock account")),
    },
    openAi: { accounts: () => [], socket: () => Promise.reject(new Error("no OpenAI key")) },
    openRouter: { accounts: () => [], key: async () => undefined },
    geminiUrl: "http://127.0.0.1:9",
    recordUsage: () => {},
    speech: async () => detector,
    quietTimes: { quietMs, moveLookMs: 0, moveByMs: 0 },
  });
}

beforeEach(async () => {
  standIn = new VoiceStandIn();
  standInUrl = await standIn.start();
  settings = new SettingsStore(openInMemoryDatabase());
  models = voiceModels(300);
  calls = new Calls({
    voices: models,
    firstMate: { converse: async (turn) => turn.onAsk("ask-1"), spokenOnCall: () => {} },
    card: () => undefined,
    onEvent: () => () => {},
    recordUsage: () => {},
  });
  settings.setLiveVoice({
    version: 1,
    pick: { source: "xai", model: GROK_VOICE_MODEL },
    approvals: { xai: LIVE_VOICE_APPROVAL_VERSION },
  });
});

afterEach(async () => {
  await standIn.stop();
});

describe("a quiet call", () => {
  it("closes Grok's session while nobody speaks and reopens xAI's conversation on speech", async () => {
    standIn.conversationId = "conv-grok-1";
    const started = await calls.start({}, { hear: () => {}, onGone: () => {} });
    if (!started.started) throw new Error(`call did not start: ${started.reason}`);
    expect(standIn.urls).toEqual([`/v1/realtime?model=${GROK_VOICE_MODEL}`]);

    calls.audio(started.callId, piece(false));
    await until(() => standIn.closes === 1, "the quiet session closed");
    expect(calls.live).toBe(true);
    expect(standIn.urls).toHaveLength(1);

    const word = piece(true);
    calls.audio(started.callId, word);
    await until(() => standIn.urls[1], "a new session");
    expect(standIn.urls[1]).toBe(
      `/v1/realtime?model=${GROK_VOICE_MODEL}&conversation_id=conv-grok-1`,
    );
    const sent = await until(() => {
      const appends = standIn.received.filter((m) => m.type === "input_audio_buffer.append");
      const last = appends.at(-1)?.audio;
      return last === word ? appends : undefined;
    }, "the spoken piece in the new session");
    // The quiet piece is held with the word, since both fit in half a second.
    expect(sent.slice(-2).map((m) => m.audio)).toEqual([piece(false), word]);
    calls.end(started.callId);
  });

  it("tells a new session the person's turn before the voice's reply when the transcript comes after the reply", async () => {
    // From a live GPT-Realtime call: the provider took the turn, the voice said
    // "OK." and only then wrote out what the person had said. The new session
    // was told the person's words alone, without the voice's reply.
    const words: { who: string; text: string }[] = [];
    const started = await calls.start(
      {},
      {
        hear: (live) => {
          if (live.kind === "words") words.push({ who: live.who, text: live.text });
        },
        onGone: () => {},
      },
    );
    if (!started.started) throw new Error(`call did not start: ${started.reason}`);
    const person = "My name is Robin and my favorite color is teal. Please just say okay.";
    standIn.takesTurn("item_Ew8OrnhX4YI3Y5ISdwbAy");
    standIn.say("OK.");
    standIn.hears(person, "item_Ew8OrnhX4YI3Y5ISdwbAy");
    await until(() => words.some((w) => w.who === "captain"), "the person's transcript");

    calls.audio(started.callId, piece(false));
    await until(() => standIn.closes === 1, "the quiet session closed");
    calls.audio(started.callId, piece(true));
    await until(() => standIn.urls[1], "a new session");
    // The first session's setup comes before any audio; the new session's, after it.
    const instructions = await until(() => {
      const after = standIn.received.slice(
        standIn.received.findIndex((m) => m.type === "input_audio_buffer.append"),
      );
      const update = after.find((m) => m.type === "session.update");
      return (update?.session as { instructions?: string } | undefined)?.instructions;
    }, "the new session's instructions");
    const retold = retoldInstructions("", [
      { role: "USER", text: person },
      { role: "ASSISTANT", text: "OK." },
    ]);
    expect(instructions).toContain(`${retold.trim()}\n`);
    calls.end(started.callId);
  });
});

/** The one trace file under `dir`, once the call's end is in it. */
async function traceText(dir: string): Promise<string> {
  for (let tries = 0; tries < 400; tries += 1) {
    const [name] = await readdir(dir);
    const text = name ? await readFile(join(dir, name), "utf8") : "";
    if (text.includes('"event":"end"')) return text;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("never saw the trace's end");
}

/** The one trace file's lines under `dir`, once the call's end is in it. */
async function traceLines(dir: string): Promise<Record<string, unknown>[]> {
  return (await traceText(dir))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("a call's start trace", () => {
  // INF-15549, from the captain's choice on INF-15531's card: "Loudness, turn
  // times and word counts, no words", for each call's start and each session
  // a quiet call reopens (`callTrace.test.ts` owns each line's shape).
  it("writes the call's start and its reopened session, with the card's cut and word counts but no words", async () => {
    const dir = await mkdtemp(join(tmpdir(), "call-traces-"));
    // A review card's voice note runs past what the voice is given, as tonight's did.
    const review = cardSchema.parse({
      id: "card-review-sandbox",
      title: "Review of the sandbox policy change",
      body: `<p>${"The reviewer read each crewmate command under the sandbox policy and found the paths it allows. ".repeat(40)}</p>`,
      author: "crewmate",
      meta: "Review",
      priority: 1,
      status: "ready",
      createdAt: 1000,
      actions: [
        { id: "merge", label: "Merge", default: true },
        { id: "wait", label: "Not now" },
      ],
    });
    const traced = new Calls({
      voices: models,
      firstMate: { converse: async (turn) => turn.onAsk("ask-1"), spokenOnCall: () => {} },
      card: (id) => (id === review.id ? review : undefined),
      onEvent: () => () => {},
      recordUsage: () => {},
      traces: callTraces(dir),
    });
    try {
      const words: string[] = [];
      const started = await traced.start(
        { cardId: review.id },
        {
          hear: (live) => {
            if (live.kind === "words") words.push(live.text);
          },
          onGone: () => {},
        },
      );
      if (!started.started) throw new Error(`call did not start: ${started.reason}`);
      standIn.takesTurn("item_trace_1");
      standIn.say("Sounds like you got cut off.");
      standIn.hears("Show me the next", "item_trace_1");
      await until(() => words.length === 2, "both sides' words");
      traced.audio(started.callId, piece(false));
      await until(() => standIn.closes === 1, "the quiet session closed");
      traced.audio(started.callId, piece(true));
      await until(() => standIn.urls[1], "a new session");
      traced.end(started.callId);

      const text = await traceText(dir);
      const events = text
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      const of = (event: string) => events.filter((line) => line.event === event);
      expect(of("voice")).toEqual([
        expect.objectContaining({ provider: "xai", model: GROK_VOICE_MODEL }),
      ]);
      expect(of("card")[0]).toEqual(expect.objectContaining({ cut: true }));
      expect(of("card")[0]?.sent).toBeLessThanOrEqual(CARD_NOTE_CHARS);
      expect(of("card")[0]?.chars).toBeGreaterThan(3_000);
      expect(of("live")).toHaveLength(1);
      expect(of("provider").map((line) => line.type)).toEqual(
        expect.arrayContaining([
          "input_audio_buffer.committed",
          "response.created",
          "response.done",
        ]),
      );
      expect(of("said")).toEqual([expect.objectContaining({ words: 6 })]);
      expect(of("heard")).toEqual([expect.objectContaining({ words: 4 })]);
      // The quiet piece is 0.15 s of 16 kHz audio, so the held word starts there.
      expect(of("session")).toEqual([expect.objectContaining({ why: "speech", fromAudioMs: 150 })]);
      expect(of("piece").map((line) => line.audioMs)).toEqual([0, 150]);
      expect(of("end")).toEqual([expect.objectContaining({ why: "hung-up" })]);
      for (const word of ["Sounds", "cut off", "Show me", "sandbox"])
        expect(text).not.toContain(word);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("a call's end in its trace", () => {
  // INF-16639: a call that dropped eight minutes in left no line saying how
  // it ended, since its trace wrote only 20 s from each session's start.
  let dir: string;
  /** The trace's clock, which a test moves on past the traced stretch. */
  let now: number;
  let ended: CallLive[];
  let gone: () => void;
  const listener = {
    hear: (live: CallLive) => {
      if (live.kind === "state" && live.state === "ended") ended.push(live);
    },
    onGone: (go: () => void) => {
      gone = go;
    },
  };
  const tracedCalls = (voices: LiveVoiceModels) =>
    new Calls({
      voices,
      firstMate: { converse: async (turn) => turn.onAsk("ask-1"), spokenOnCall: () => {} },
      card: () => undefined,
      onEvent: () => () => {},
      recordUsage: () => {},
      traces: callTraces(dir, () => now),
    });

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "call-traces-"));
    now = 1_797_000_000_000;
    ended = [];
    gone = () => {};
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("keeps the provider's close code and reason when it closes the call eight minutes in", async () => {
    // A minute's quiet stretch keeps the session open for the provider to close.
    const traced = tracedCalls(voiceModels(60_000));
    const started = await traced.start({}, listener);
    if (!started.started) throw new Error(`call did not start: ${started.reason}`);
    now += 8 * 60_000;
    standIn.hangUp(1011, "Internal error encountered.");
    await until(() => ended[0], "the call ending");
    expect(ended[0]).toMatchObject({ ended: "provider-closed" });
    expect((await traceLines(dir)).at(-1)).toEqual({
      ms: 480_000,
      event: "end",
      why: "provider-closed",
      callMs: 480_000,
      code: 1011,
      reason: "Internal error encountered.",
    });
  });

  // INF-16701: the error a provider sends before it closes says why the call dropped.
  it("keeps the error the provider sent before it closed the call eight minutes in", async () => {
    const traced = tracedCalls(voiceModels(60_000));
    const started = await traced.start({}, listener);
    if (!started.started) throw new Error(`call did not start: ${started.reason}`);
    now += 8 * 60_000;
    standIn.sendsError({
      type: "invalid_request_error",
      code: "session_expired",
      message: "Your session hit the maximum duration of 8 minutes.",
    });
    standIn.hangUp(1000, "session expired");
    await until(() => ended[0], "the call ending");
    expect((await traceLines(dir)).slice(-2)).toEqual([
      {
        ms: 480_000,
        event: "provider",
        type: "error",
        error: {
          type: "invalid_request_error",
          code: "session_expired",
          message: "Your session hit the maximum duration of 8 minutes.",
        },
      },
      {
        ms: 480_000,
        event: "end",
        why: "provider-closed",
        callMs: 480_000,
        code: 1000,
        reason: "session expired",
      },
    ]);
  });

  it("keeps the end of a call whose window went eight minutes in", async () => {
    const traced = tracedCalls(models);
    const started = await traced.start({}, listener);
    if (!started.started) throw new Error(`call did not start: ${started.reason}`);
    now += 8 * 60_000;
    gone();
    expect(ended[0]).toMatchObject({ ended: "listener-gone" });
    expect((await traceLines(dir)).at(-1)).toEqual({
      ms: 480_000,
      event: "end",
      why: "listener-gone",
      callMs: 480_000,
    });
  });

  it("keeps the provider's refusal when a quiet call's session cannot open again", async () => {
    const traced = tracedCalls(models);
    const started = await traced.start({}, listener);
    if (!started.started) throw new Error(`call did not start: ${started.reason}`);
    traced.audio(started.callId, piece(false));
    await until(() => standIn.closes === 1, "the quiet session closed");
    now += 5 * 60_000;
    standIn.refuseWith = 429;
    traced.audio(started.callId, piece(true));
    await until(() => ended[0], "the call ending");
    expect(ended[0]).toMatchObject({ ended: "failed" });
    expect((await traceLines(dir)).slice(-2)).toEqual([
      { ms: 0, event: "session", why: "speech", callMs: 300_000, fromAudioMs: 150 },
      {
        ms: 0,
        event: "end",
        why: "failed",
        callMs: 300_000,
        error: "unreachable limited: Unexpected server response: 429",
      },
    ]);
  });
});

describe("each voice's session limits", () => {
  it("move each voice before the limit its provider's docs give", () => {
    // xAI: sessions last 120 minutes; a conversation drops after 30 quiet ones.
    expect(voiceLimits({ source: "xai", model: GROK_VOICE_MODEL })).toEqual({
      sessionMs: 7_200_000,
      resumeMs: 1_500_000,
    });
    // OpenRouter: 30-minute sessions with no resumption.
    expect(voiceLimits({ source: "openrouter", model: "x-ai/grok-voice" })).toEqual({
      sessionMs: 1_800_000,
    });
    // GPT-Realtime: 60-minute sessions; GPT-Live names none.
    expect(voiceLimits({ source: "openai", model: "gpt-realtime" })).toEqual({
      sessionMs: 3_600_000,
    });
    expect(voiceLimits({ source: "openai", model: GPT_LIVE_MODEL })).toEqual({});
    // Gemini: the app's one-session token lasts 30 minutes; a handle an hour or two.
    expect(voiceLimits({ source: "gemini", model: "gemini-live" })).toEqual({
      sessionMs: 1_800_000,
      resumeMs: 3_000_000,
    });
    // Nova moves its own stream inside its 8-minute connection limit.
    expect(voiceLimits({ source: "bedrock", model: "amazon.nova-sonic-v1:0" })).toEqual({});
  });
});
