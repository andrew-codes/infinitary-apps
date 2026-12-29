import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Card, cardSchema } from "@shared/cards";
import { callChannels } from "@shared/channels/call";
import type { FmEvent } from "@shared/events";
import * as m from "@shared/i18n/messages.generated";
import { KEYBOARD_COMMANDS } from "@shared/keyboardCommands";
import {
  type CallLive,
  GROK_VOICE_MODEL,
  LIVE_VOICE_APPROVAL_VERSION,
  LIVE_VOICE_GROK_PROVIDER,
} from "@shared/liveVoice";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { throughNow } from "../askedFromTheCommand";
import { CardDrafts } from "../orchestrator/cardDrafts";
import {
  cardChangedResult,
  cardPressedResult,
  coversEarlier,
  GO_TO_REFUSALS,
  MOVE_UNANSWERED_RESULT,
  moveRefusedResult,
  NOT_A_MOVE_RESULT,
  SECTION_REFUSALS,
  sectionShownResult,
  WORK_FAILED_RESULT,
} from "../prompts/liveVoiceCall";
import { CardStore } from "../storage/cardStore";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import type { CallCard } from "./callCards";
import { type CallFirstMate, Calls, callCapabilities, LIVE_VOICE_CALL_PURPOSE } from "./calls";
import { callTraces } from "./callTrace";
import type { LiveVoiceKeys } from "./liveVoiceKeys";
import {
  LIVE_VOICE_CHECK_PURPOSE,
  LiveVoiceModels,
  type LiveVoiceModelsOptions,
} from "./liveVoiceModels";
import type { VoiceCardHost } from "./voiceCardActs";
import { VoiceStandIn } from "./voiceStandIn";

/**
 * INF-13678, from the captain's words: a call should "feel like a phone call
 * with the first mate", the first mate "needs to be aware of what card i'm
 * looking at, and able to take immediate actions", and "the voice model IS
 * the first mate". Each test runs the real call service and Grok Voice
 * adapter against a stand-in for xAI's realtime address, so it shows what
 * the app sends and does, never what a real voice model says.
 */

const MERGE_CARD = cardSchema.parse({
  id: "card-merge-footer",
  title: "Merge the footer fix?",
  body: "<p>The footer no longer overlaps the last card on small windows.</p>",
  author: "crewmate",
  meta: "Fix the footer overlap",
  priority: 1,
  status: "ready",
  createdAt: 1000,
  actions: [
    { id: "merge", label: "Merge", default: true },
    { id: "wait", label: "Not now" },
  ],
});

const RELEASE_NOTE = cardSchema.parse({
  id: "card-release-note",
  title: "Release 0.29 is out",
  body: "<p>The phone apps caught up to 0.29.</p>",
  author: "firstmate",
  meta: "Infinitary",
  priority: 1,
  status: "ready",
  createdAt: 2000,
  actions: [],
});

const CARDS = new Map<string, Card>([MERGE_CARD, RELEASE_NOTE].map((card) => [card.id, card]));

/** The cards the home lists for a call, as `homeCallCards` reads them: the merge card on the stack, the note put aside. */
const LISTED: CallCard[] = [
  {
    id: MERGE_CARD.id,
    title: MERGE_CARD.title,
    task: "Fix the footer overlap",
    key: "INF-15233",
    place: { place: "on_stack" },
  },
  { id: RELEASE_NOTE.id, title: RELEASE_NOTE.title, place: { place: "aside" } },
];

/** Gemini is not under test here: no key is kept. */
const NO_GEMINI_KEY: LiveVoiceKeys = {
  has: () => false,
  available: () => true,
  set: async () => {},
  remove: async () => {},
  models: async () => ({ ok: false, why: "no-key" }),
  token: async () => ({ ok: false, why: "no-key" }),
};

/** Nor are the voices of the other accounts (`voiceSources.test.ts`): there are none. */
const NO_OTHER_ACCOUNTS: Pick<LiveVoiceModelsOptions, "bedrock" | "openAi" | "openRouter"> = {
  bedrock: {
    accounts: () => [],
    place: async () => undefined,
    connect: () => () => Promise.reject(new Error("no Bedrock account")),
  },
  openAi: { accounts: () => [], socket: () => Promise.reject(new Error("no OpenAI key")) },
  openRouter: { accounts: () => [], key: async () => undefined },
};

type Converse = Parameters<CallFirstMate["converse"]>[0];

let standIn: VoiceStandIn;
let grokUrl: string;
let settings: SettingsStore;
let models: LiveVoiceModels;
let callsOptions: ConstructorParameters<typeof Calls>[0];
let usage: { taskId: string; accountId?: string; model: { provider: string; id: string } }[];
let listeners: ((event: FmEvent) => void)[];
let asked: Converse[];
let spokenAnswers: string[][];
let calls: Calls;
let heard: CallLive[];
let listed: CallCard[];
let gone: (() => void) | undefined;

const broadcast = (event: FmEvent) => {
  for (const listener of listeners) listener(event);
};

/** Waits for the stand-in or the listener to see something, without a fixed sleep. */
async function until<T>(read: () => T | undefined, what: string): Promise<T> {
  for (let tries = 0; tries < 400; tries += 1) {
    const value = read();
    if (value !== undefined && value !== false) return value;
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`never saw ${what}`);
}

const listener = {
  hear: (live: CallLive) => heard.push(live),
  onGone: (go: () => void) => {
    gone = go;
  },
};

/** The call's voices on the Grok stand-in, with `extra` options such as a speech detector. */
function modelsWith(extra: Partial<ConstructorParameters<typeof LiveVoiceModels>[0]>) {
  return new LiveVoiceModels({
    settings,
    keys: NO_GEMINI_KEY,
    grokAccounts: () => [{ id: "grok-personal", enabled: true, kind: "subscription_oauth" }],
    bindGrok: async () => ({
      isUsingOAuth: () => true,
      getAuth: async () => ({ auth: { apiKey: "grok-sign-in-token" } }),
    }),
    grokUrl,
    ...NO_OTHER_ACCOUNTS,
    geminiUrl: "http://127.0.0.1:9",
    recordUsage: (input) => usage.push(input),
    testCallMs: 2_000,
    ...extra,
  });
}

beforeEach(async () => {
  standIn = new VoiceStandIn();
  grokUrl = await standIn.start();
  settings = new SettingsStore(openInMemoryDatabase());
  usage = [];
  listeners = [];
  asked = [];
  spokenAnswers = [];
  heard = [];
  listed = LISTED;
  gone = undefined;
  models = modelsWith({});
  let asks = 0;
  callsOptions = {
    voices: models,
    firstMate: {
      converse: async (turn) => {
        asked.push(turn);
        turn.onAsk(`ask-${++asks}`);
      },
      spokenOnCall: (askIds) => spokenAnswers.push([...askIds]),
    },
    card: (id) => CARDS.get(id),
    cards: () => listed,
    onEvent: (hear) => {
      listeners.push(hear);
      return () => {
        listeners = listeners.filter((entry) => entry !== hear);
      };
    },
    recordUsage: (input) => usage.push(input),
  };
  calls = new Calls(callsOptions);
});

afterEach(async () => {
  await standIn.stop();
});

const pickGrok = () =>
  settings.setLiveVoice({
    version: 1,
    pick: { source: "xai", model: GROK_VOICE_MODEL },
    approvals: { xai: LIVE_VOICE_APPROVAL_VERSION },
  });

async function startCall(cardId?: string): Promise<string> {
  pickGrok();
  const started = await calls.start(cardId ? { cardId } : {}, listener);
  if (!started.started) throw new Error(`call did not start: ${started.reason}`);
  return started.callId;
}

describe("a call", () => {
  it("opens on the picked Grok voice with the person's own Grok sign-in and the card in front", async () => {
    const callId = await startCall(MERGE_CARD.id);

    expect(heard.filter((live) => live.kind === "state").map((live) => live.state)).toEqual([
      "connecting",
      "live",
    ]);
    expect(standIn.urls[0]).toBe(`/v1/realtime?model=${GROK_VOICE_MODEL}`);
    expect(standIn.headers[0]?.authorization).toBe("Bearer grok-sign-in-token");
    const instructions = await until(
      () =>
        standIn.instructions()?.includes("Merge the footer fix?")
          ? standIn.instructions()
          : undefined,
      "the card in the session's instructions",
    );
    expect(instructions).toContain('Buttons: merge "Merge" (recommended); wait "Not now".');
    expect(calls.live).toBe(true);
    calls.end(callId);
  });

  it("follows the card in front as the captain moves between cards", async () => {
    const callId = await startCall(MERGE_CARD.id);
    calls.card(callId, RELEASE_NOTE.id);
    await until(
      () => standIn.instructions()?.includes("Release 0.29 is out"),
      "the new card in the instructions",
    );
    expect(standIn.instructions()).toContain("No buttons.");
    expect(standIn.instructions()).not.toContain("Merge the footer fix?");

    calls.card(callId, undefined);
    await until(
      () => standIn.instructions()?.includes("No card is in front of the captain right now."),
      "no card in the instructions",
    );
    calls.end(callId);
  });

  it("sends a spoken request to the first mate marked spoken, with the card in front, and speaks its reply", async () => {
    const callId = await startCall(MERGE_CARD.id);
    const toolCall = standIn.askForWork("Merge it");

    const turn = await until(() => asked[0], "the request reaching the first mate");
    expect(turn).toMatchObject({ text: "Merge it", visibleCardId: MERGE_CARD.id, spoken: true });
    await until(
      () => heard.find((live) => live.kind === "working" && live.open === 1),
      "one request working",
    );

    broadcast({ type: "user_turn", text: "Merge it", spoken: true, askId: "ask-1" });
    broadcast({ type: "firstmate_reply", text: "Merged the footer fix.", askId: "ask-1" });

    const output = await until(
      () =>
        standIn.received.find(
          (message) =>
            message.type === "conversation.item.create" &&
            (message.item as { type: string }).type === "function_call_output",
        ),
      "the reply sent to the voice",
    );
    expect(output.item).toEqual({
      type: "function_call_output",
      call_id: toolCall,
      output: "Merged the footer fix.",
    });
    await until(
      () => standIn.received.at(-1)?.type === "response.create",
      "the voice asked to speak the reply",
    );
    await until(
      () => heard.find((live) => live.kind === "words" && live.who === "first-mate"),
      "the spoken reply's words",
    );
    expect(heard.filter((live) => live.kind === "working").at(-1)).toMatchObject({ open: 0 });
    calls.end(callId);
  });

  // INF-14711: a reply counted as no answer once spoken, so a retry turn held the next request.
  it("counts a reply handed to the live voice as the answer to every message it answers", async () => {
    const callId = await startCall();
    standIn.askForWork("What waits for me?");
    await until(() => asked[0], "the first request reaching the first mate");
    standIn.askForWork("And on the PC?");
    await until(() => asked[1], "the second request reaching the first mate");
    broadcast({ type: "user_turn", text: "What waits for me?", spoken: true, askId: "ask-1" });
    broadcast({ type: "user_turn", text: "And on the PC?", spoken: true, askId: "ask-2" });

    broadcast({ type: "firstmate_reply", text: "Two cards wait; the PC is idle.", askId: "ask-2" });
    expect(spokenAnswers).toEqual([["ask-1", "ask-2"]]);
    calls.end(callId);
  });

  it("counts no answer for a reply that comes after the window's link to the call dropped", async () => {
    await startCall();
    standIn.askForWork("What waits for me?");
    await until(() => asked[0], "the request reaching the first mate");
    broadcast({ type: "user_turn", text: "What waits for me?", spoken: true, askId: "ask-1" });

    gone?.();
    broadcast({ type: "firstmate_reply", text: "Two cards wait for you.", askId: "ask-1" });
    expect(spokenAnswers).toEqual([]);
  });

  // INF-14711: the captain chose "Let the first mate speak mid-turn, told to answer first".
  it("speaks an answer said before the first mate's turn ends once, and not the turn's closing line again", async () => {
    const callId = await startCall();
    const first = standIn.askForWork("What waits for me?");
    await until(() => asked[0], "the request reaching the first mate");
    broadcast({ type: "user_turn", text: "What waits for me?", spoken: true, askId: "ask-1" });

    expect(calls.say("ask-1", "Two cards wait for you.")).toBe(true);
    broadcast({
      type: "firstmate_reply",
      text: "Answered and steered the footer fix.",
      askId: "ask-1",
    });
    expect(calls.say("ask-1", "Two cards wait for you.")).toBe(false);
    expect(spokenAnswers).toEqual([["ask-1"]]);

    // A later request's reply marks where every earlier send has arrived.
    const second = standIn.askForWork("And on the PC?");
    await until(() => asked[1], "the second request reaching the first mate");
    broadcast({ type: "user_turn", text: "And on the PC?", spoken: true, askId: "ask-2" });
    broadcast({ type: "firstmate_reply", text: "The PC is idle.", askId: "ask-2" });
    const outputs = () =>
      standIn.received.flatMap((message) =>
        message.type === "conversation.item.create" &&
        (message.item as { type: string }).type === "function_call_output"
          ? [message.item]
          : [],
      );
    await until(() => outputs().length === 2, "both requests' results");
    expect(outputs()).toEqual([
      { type: "function_call_output", call_id: first, output: "Two cards wait for you." },
      { type: "function_call_output", call_id: second, output: "The PC is idle." },
    ]);
    calls.end(callId);
  });

  // INF-19806: the captain chose that an interrupted message "waits, marked Interrupted".
  it("tells the voice an interrupted request did not finish, and records no answer for it", async () => {
    const callId = await startCall();
    const request = standIn.askForWork("What waits for me?");
    await until(() => asked[0], "the request reaching the first mate");
    broadcast({ type: "user_turn", text: "What waits for me?", spoken: true, askId: "ask-1" });
    broadcast({ type: "firstmate_reply", text: "Interrupted", interrupted: true, askId: "ask-1" });

    const output = await until(
      () =>
        standIn.received.find(
          (message) =>
            message.type === "conversation.item.create" &&
            (message.item as { call_id?: string }).call_id === request,
        ),
      "a result for the interrupted request",
    );
    expect((output.item as { output: string }).output).toBe(WORK_FAILED_RESULT);
    expect(spokenAnswers).toEqual([]);
    calls.end(callId);
  });

  it("says nothing for words the first mate said with no call on", () => {
    expect(calls.say("ask-1", "Two cards wait for you.")).toBe(false);
  });

  it("answers a request at once when nothing reached the first mate", async () => {
    calls = new Calls({
      voices: models,
      firstMate: { converse: async () => {}, spokenOnCall: () => {} },
      card: (id) => CARDS.get(id),
      onEvent: () => () => {},
      recordUsage: () => {},
    });
    const callId = await startCall();
    const toolCall = standIn.askForWork("Start the release");

    const output = await until(
      () =>
        standIn.received.find(
          (message) =>
            message.type === "conversation.item.create" &&
            (message.item as { call_id?: string }).call_id === toolCall,
        ),
      "a result for the unsent request",
    );
    expect((output.item as { output: string }).output).toBe(WORK_FAILED_RESULT);
    calls.end(callId);
  });

  it("answers only its own request when its message fails to send, leaving earlier ones open", async () => {
    let sends = 0;
    calls = new Calls({
      voices: models,
      firstMate: {
        converse: (turn) => {
          turn.onAsk(`ask-${++sends}`);
          // The first message stays with the first mate; the second fails to send.
          return sends === 1 ? new Promise(() => {}) : Promise.reject(new Error("send failed"));
        },
        spokenOnCall: () => {},
      },
      card: (id) => CARDS.get(id),
      onEvent: () => () => {},
      recordUsage: () => {},
    });
    const callId = await startCall();
    const first = standIn.askForWork("Show me the board");
    await until(() => sends === 1 || undefined, "the first request reached the first mate");
    const second = standIn.askForWork("Start the release");
    const resultFor = (id: string) =>
      standIn.received.find(
        (message) =>
          message.type === "conversation.item.create" &&
          (message.item as { call_id?: string }).call_id === id,
      );

    const output = await until(() => resultFor(second), "a result for the failed request");
    expect((output.item as { output: string }).output).toBe(WORK_FAILED_RESULT);
    expect(resultFor(first)).toBeUndefined();
    calls.end(callId);
  });

  // INF-15560: "show me the next important card" reached the first mate as "Show me the next.",
  // and the captain chose to replace the cut-off row with the whole request.
  it("sends words that finish the voice's last request as that message's replacement, and speaks one result for both", async () => {
    const callId = await startCall();
    const first = standIn.askForWork("Show me the next.");
    await until(() => asked[0], "the first part reaching the first mate");
    broadcast({ type: "user_turn", text: "Show me the next.", spoken: true, askId: "ask-1" });
    const whole = standIn.askForWork("Show me the next important card.", true);

    const turn = await until(() => asked[1], "the whole request reaching the first mate");
    expect(turn).toMatchObject({
      text: "Show me the next important card.",
      spoken: true,
      replaces: "ask-1",
    });
    broadcast({
      type: "user_turn",
      text: "Show me the next important card.",
      spoken: true,
      askId: "ask-2",
    });
    // The first part was withdrawn unread: its typed line answers no request.
    broadcast({
      type: "firstmate_reply",
      text: m.shellLastTurnRevertedUnread(),
      eligibility: "completed",
      withdrawn: true,
      askId: "ask-1",
    });
    broadcast({ type: "firstmate_reply", text: "The next card is in front.", askId: "ask-2" });
    const outputs = () =>
      standIn.received.flatMap((message) =>
        message.type === "conversation.item.create" &&
        (message.item as { type: string }).type === "function_call_output"
          ? [message.item]
          : [],
      );
    await until(() => outputs().length === 2, "both requests' results");
    expect(outputs()).toEqual([
      {
        type: "function_call_output",
        call_id: first,
        output: coversEarlier("The next card is in front."),
      },
      { type: "function_call_output", call_id: whole, output: "The next card is in front." },
    ]);
    expect(spokenAnswers).toEqual([["ask-1", "ask-2"]]);
    calls.end(callId);
  });

  it("replaces only a message this call's voice asked for, and only when the voice says so", async () => {
    const earlier = await startCall();
    standIn.askForWork("Show me the board.");
    await until(() => asked[0], "the earlier call's request reaching the first mate");
    calls.end(earlier);

    const callId = await startCall();
    standIn.askForWork("Show me the next important card.", true);
    await until(() => asked[1], "the call's first request reaching the first mate");
    standIn.askForWork("Start the release.");
    await until(() => asked[2], "a new request reaching the first mate");

    expect(asked.map((turn) => turn.replaces)).toEqual([undefined, undefined, undefined]);
    calls.end(callId);
  });

  // INF-15560: on the call replay, Grok Voice flagged this new request as finishing the
  // answered question before it, which would take that question back.
  it("replaces no message the first mate already answered, though the voice says the request finishes it", async () => {
    const callId = await startCall();
    standIn.askForWork("Who's working on dark mode?");
    await until(() => asked[0], "the question reaching the first mate");
    broadcast({
      type: "user_turn",
      text: "Who's working on dark mode?",
      spoken: true,
      askId: "ask-1",
    });
    broadcast({
      type: "firstmate_reply",
      text: "Nobody yet; dark mode is still queued.",
      askId: "ask-1",
    });
    await until(() => spokenAnswers[0], "the question's answer going to the voice");
    standIn.askForWork("Move the dark mode task to the top of the list.", true);

    const turn = await until(() => asked[1], "the new request reaching the first mate");
    expect(turn.text).toBe("Move the dark mode task to the top of the list.");
    expect(turn.replaces).toBeUndefined();
    calls.end(callId);
  });

  it("carries the captain's speech to the voice and the voice's speech to the window", async () => {
    const callId = await startCall();
    const pcm = Buffer.from([1, 0, 2, 0, 3, 0]).toString("base64");
    calls.audio(callId, pcm);
    const append = await until(
      () => standIn.received.find((message) => message.type === "input_audio_buffer.append"),
      "the captain's audio",
    );
    expect(append.audio).toBe(pcm);

    standIn.say("Two cards wait for you.");
    await until(() => heard.find((live) => live.kind === "audio"), "the voice's audio");
    expect(heard.find((live) => live.kind === "words")).toMatchObject({
      who: "first-mate",
      text: "Two cards wait for you.",
    });

    standIn.talkOver();
    await until(
      () => heard.find((live) => live.kind === "cut"),
      "a cut when the captain talks over it",
    );
    calls.end(callId);
  });

  it("counts the call's tokens under the call's usage purpose on the Grok account", async () => {
    const callId = await startCall();
    standIn.askForWork("What's on my plate?");
    await until(() => usage[0], "usage");
    expect(usage[0]).toEqual({
      taskId: LIVE_VOICE_CALL_PURPOSE,
      accountId: "grok-personal",
      model: { provider: LIVE_VOICE_GROK_PROVIDER, id: GROK_VOICE_MODEL },
      usage: { input: 120, output: 8 },
    });
    calls.end(callId);
  });

  it("ends when the captain hangs up, the window goes or xAI closes it", async () => {
    let callId = await startCall();
    calls.end(callId);
    expect(heard.at(-1)).toMatchObject({ kind: "state", state: "ended", ended: "hung-up" });
    expect(calls.live).toBe(false);

    heard = [];
    callId = await startCall();
    gone?.();
    expect(heard.at(-1)).toMatchObject({ kind: "state", callId, ended: "listener-gone" });

    heard = [];
    callId = await startCall();
    standIn.hangUp();
    await until(
      () => heard.find((live) => live.kind === "state" && live.state === "ended"),
      "the call ending",
    );
    expect(heard.at(-1)).toMatchObject({ ended: "provider-closed" });
  });

  // INF-16277's plan, part iphone-call-speaker: "the home's call-start trace records which output each phone app played
  // the voice on", by its kind alone, never a device name.
  it("keeps where the phone plays the voice in the call's trace, for this call alone", async () => {
    const dir = await mkdtemp(join(tmpdir(), "call-output-"));
    try {
      const traced = new Calls({
        voices: models,
        firstMate: { converse: async () => {}, spokenOnCall: () => {} },
        card: () => undefined,
        onEvent: () => () => {},
        recordUsage: () => {},
        traces: callTraces(dir),
      });
      pickGrok();
      const started = await traced.start({}, { ...listener, phone: true });
      if (!started.started) throw new Error(`call did not start: ${started.reason}`);
      traced.output(started.callId, "earpiece");
      traced.output("another-call", "wired");
      traced.output(started.callId, "loudspeaker");
      traced.end(started.callId);
      traced.output(started.callId, "bluetooth");
      // The end line is written last, so once it is in the file every earlier line is too.
      let lines: { event: string; kind?: string }[] = [];
      for (let tries = 0; tries < 400 && lines.at(-1)?.event !== "end"; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        const [name] = await readdir(dir);
        const text = name ? await readFile(join(dir, name), "utf8") : "";
        lines = text.trim()
          ? text
              .trim()
              .split("\n")
              .map((line) => JSON.parse(line))
          : [];
      }
      expect(lines.at(-1)?.event).toBe("end");
      const outputs = lines.filter((line) => line.event === "output").map((line) => line.kind);
      expect(outputs).toEqual(["earpiece", "loudspeaker"]);
      const request = callChannels["inf:call:output"].request;
      expect(request.safeParse([started.callId, "AirPods Pro"]).success).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("refuses a second call while one is on, and a call with no live voice model picked", async () => {
    expect(await calls.start({}, listener)).toEqual({ started: false, reason: "no-model" });
    const callId = await startCall();
    expect(await calls.start({}, listener)).toEqual({ started: false, reason: "busy" });
    calls.end(callId);
  });

  it("opens no session on a picked model whose source was never approved", async () => {
    settings.setLiveVoice({
      version: 1,
      pick: { source: "xai", model: GROK_VOICE_MODEL },
      approvals: {},
    });
    expect(await calls.start({}, listener)).toEqual({ started: false, reason: "unavailable" });
    expect(standIn.urls).toEqual([]);
  });

  // Google still opens these, so only the app keeps a call off a pick saved before they left the list.
  it.each(["gemini-2.5-flash-native-audio-latest", "gemini-3.1-flash-live-preview"])(
    "calls nobody on a saved pick of %s, asks for a voice and keeps the pick saved",
    async (model) => {
      const pick = { source: "gemini", model } as const;
      const kept = {
        version: 1,
        pick,
        approvals: { gemini: LIVE_VOICE_APPROVAL_VERSION },
      } as const;
      settings.setLiveVoice(kept);
      let tokens = 0;
      const withKey = modelsWith({
        keys: {
          ...NO_GEMINI_KEY,
          has: () => true,
          models: async () => ({ ok: true, value: [{ model, name: model }] }),
          token: async () => {
            tokens += 1;
            return { ok: false, why: "failed" };
          },
        },
      });
      await withKey.refresh();
      expect(withKey.view()).toMatchObject({ pick, state: "none" });
      const onKey = new Calls({ ...callsOptions, voices: withKey });
      expect(await onKey.start({}, listener)).toEqual({ started: false, reason: "no-model" });
      expect(tokens).toBe(0);
      expect(settings.getLiveVoice()).toEqual(kept);
    },
  );

  // docs/live-voice.md, "A call that ends by itself": only a sign-in or key that is gone sends the
  // person to Settings; a call that could not start for another cause offers Try again.
  it.each([
    { status: 401, means: "a refused sign-in", reason: "unavailable" },
    { status: 429, means: "a reached limit", reason: "failed" },
    { status: 500, means: "a fault at xAI", reason: "failed" },
  ])("says $reason when xAI answers the call with $status, $means", async ({ status, reason }) => {
    pickGrok();
    standIn.refuseWith = status;
    expect(await calls.start({}, listener)).toEqual({ started: false, reason });
    expect(heard.at(-1)).toMatchObject({ kind: "state", state: "ended", ended: reason });
  });
});

/** The window holding the call, which runs the voice's moves (`call-voice-moves`). */
const movingListener = { ...listener, moves: true };

async function startMovingCall(cardId?: string): Promise<string> {
  pickGrok();
  const started = await calls.start(cardId ? { cardId } : {}, movingListener);
  if (!started.started) throw new Error(`call did not start: ${started.reason}`);
  return started.callId;
}

const resultOf = (toolCall: string) =>
  standIn.received.flatMap((message) => {
    const item = message.item as { type?: string; call_id?: string; output?: string } | undefined;
    return message.type === "conversation.item.create" &&
      item?.type === "function_call_output" &&
      item.call_id === toolCall
      ? [item.output ?? ""]
      : [];
  })[0];

const movesHeard = () => heard.flatMap((live) => (live.kind === "move" ? [live] : []));

/**
 * INF-15533's approved plan, part voice-card-moves, from the captain's words:
 * "let the first mate directly handle common UI-only operations like putting
 * a card aside, moving to the next card, and other card navigation, without
 * going through the first mate agent ... Limit direct operations to UI state only."
 */
describe("a call's moves on the card stack", () => {
  it("offers the press tool beside work only to a window that runs moves", async () => {
    let callId = await startMovingCall();
    await until(() => standIn.tools().length > 0 || undefined, "the session's tools");
    expect(standIn.tools()).toEqual(["work", "press"]);
    expect(standIn.instructions()).toContain("Moving through the cards:");
    calls.end(callId);

    standIn.received.length = 0;
    callId = await startCall();
    await until(() => standIn.tools().length > 0 || undefined, "the session's tools");
    expect(standIn.tools()).toEqual(["work"]);
    expect(standIn.instructions()).not.toContain("Moving through the cards:");
    calls.end(callId);
  });

  // The approved voice switch requires both desktop capabilities and excludes phones.
  for (const phone of [false, true]) {
    for (const moves of [false, true]) {
      for (const viewSwitch of [false, true]) {
        it(`routes a view press with phone=${phone}, moves=${moves}, viewSwitch=${viewSwitch}`, async () => {
          pickGrok();
          const changes = [
            ...(moves ? ["call-voice-moves"] : []),
            ...(viewSwitch ? ["call-voice-view"] : []),
          ];
          const started = await calls.start(
            {},
            { ...listener, phone, ...callCapabilities(changes) },
          );
          if (!started.started) throw new Error(started.reason);
          const id = standIn.press("cards.view", undefined, { value: "list" });
          if (!phone && moves && viewSwitch) {
            const move = await until(() => movesHeard()[0], "the view switch");
            expect(move).toMatchObject({ move: "cards.view", value: "list", moveId: id });
            calls.moved(started.callId, id, {
              ran: true,
              cardId: null,
              view: "stack",
              column: "list",
            });
            const result = await until(() => resultOf(id), "the focused column");
            expect(result).toContain("side by side");
            expect(result).toContain("list column has the keyboard");
          } else {
            const result = await until(() => resultOf(id), "the screen refusal");
            // A work-only session never offers press or routes it to the move handler.
            if (moves) expect(result).toBe(moveRefusedResult("This screen has no view switch"));
            expect(movesHeard()).toEqual([]);
          }
          expect(asked).toEqual([]);
          calls.end(started.callId);
        });
      }
    }
  }

  // Formal verification, bounded check, from the plan's words "Limit direct operations to UI
  // state only": a press runs without a first mate turn only a move that changes what the window
  // shows, or puts the card in front aside or brings cards back as the minus does. Checked over
  // every keyboard command and a few names no command has, against the moves the approved plan
  // names, typed here so widening the voice's list fails until this list is edited on purpose.
  const UI_ONLY_MOVES = [
    "cards.next",
    "cards.previous",
    "cards.next-new",
    "cards.go-to",
    "message.scroll-card-down",
    "message.scroll-card-up",
    "cards.maximize",
    "cards.thread",
    "cards.show-info",
    "cards.show-timeline",
    "cards.show-cards",
    "cards.show-files",
    "cards.show-activity",
    "cards.show-crewmate",
    "cards.show-browser",
    "cards.next-tab",
    "cards.previous-tab",
    "cards.minimize",
    "cards.minimize-all",
  ];
  it("pushes to the window exactly the presses that name a UI-only move, and no first mate turn", async () => {
    const callId = await startMovingCall(MERGE_CARD.id);
    const names = [
      ...Object.keys(KEYBOARD_COMMANDS),
      "",
      "merge",
      "Next card",
      "cards.next ",
      "CARDS.NEXT",
      "card.merge",
      "__proto__",
    ];
    // Every press names the merge card's handle and words, which only a go-to reads.
    const pressed = new Map(
      names.map((name) => [standIn.press(name, "c1", { asked: "footer fix" }), name]),
    );
    await until(
      () =>
        [...pressed.keys()].every(
          (id) => movesHeard().some((m) => m.moveId === id) || resultOf(id) !== undefined,
        ) || undefined,
      "every press pushed or answered",
    );

    const pushed = movesHeard().map((move) => pressed.get(move.moveId));
    expect(new Set(pushed)).toEqual(new Set(UI_ONLY_MOVES));
    expect(pushed).toHaveLength(UI_ONLY_MOVES.length);
    for (const [id, name] of pressed)
      if (!UI_ONLY_MOVES.includes(name))
        expect(resultOf(id), name).toBe(
          name === "cards.view"
            ? moveRefusedResult("This screen has no view switch")
            : name === "cards.show-section"
              ? moveRefusedResult(SECTION_REFUSALS.noSections)
              : NOT_A_MOVE_RESULT,
        );
    expect(asked).toEqual([]);
    calls.end(callId);
  });

  // INF-16689's approved plan, part section-moves-desktop: the voice names a section by its handle
  // and an exact phrase, "No match goes to the section's top and says so", and only a window that
  // brings sections into view is offered the move.
  it("sends the window the section and phrase the voice named, and tells it whether the phrase was lit", async () => {
    const card = {
      ...MERGE_CARD,
      body: "<p>Read this.</p><details><summary>Storage format</summary><p>One row per marker.</p></details>",
    };
    calls = new Calls({ ...callsOptions, card: () => card });
    pickGrok();
    const started = await calls.start(
      { cardId: card.id },
      { ...movingListener, ...callCapabilities(["call-voice-moves", "call-voice-sections"]) },
    );
    if (!started.started) throw new Error(started.reason);
    await until(
      () =>
        standIn.instructions()?.includes('s1 folded section "Storage format": One row per marker.'),
      "the section's handle in the note",
    );
    const words = { section: "s1", words: " One row per marker " };
    for (const lit of ["lit", "missing"] as const) {
      heard.length = 0;
      const press = standIn.press("cards.show-section", undefined, words);
      const move = await until(() => movesHeard()[0], "the section pushed to the window");
      expect(move).toEqual({
        kind: "move",
        callId: started.callId,
        moveId: press,
        move: "cards.show-section",
        section: { cardId: card.id, kind: "fold", name: "Storage format", nth: 1, of: 1 },
        words: "One row per marker",
      });
      calls.moved(started.callId, press, { ran: true, cardId: card.id, words: lit });
      expect(await until(() => resultOf(press), "the section's result")).toBe(
        sectionShownResult("Storage format", lit),
      );
    }
    calls.end(started.callId);
  });

  it("offers no section move and gives the short note to a phone and to a window that shows no section", async () => {
    pickGrok();
    for (const older of [{ sections: false }, { sections: true, phone: true }]) {
      const started = await calls.start({ cardId: MERGE_CARD.id }, { ...movingListener, ...older });
      if (!started.started) throw new Error(started.reason);
      await until(() => standIn.instructions()?.includes(MERGE_CARD.title), "the card's note");
      expect(standIn.instructions()).not.toContain("cards.show-section");
      const press = standIn.press("cards.show-section", undefined, { section: "s1" });
      expect(await until(() => resultOf(press), "the refusal")).toBe(
        moveRefusedResult(SECTION_REFUSALS.noSections),
      );
      calls.end(started.callId);
    }
  });

  it("moves nothing for a window that runs no moves, even when the voice calls press unoffered", async () => {
    const callId = await startCall(MERGE_CARD.id);
    const press = standIn.press("cards.next");
    await until(() => resultOf(press), "the press's result");
    expect(movesHeard()).toEqual([]);
    calls.end(callId);
  });

  it("tells the voice the card the move brought to the front, then what moved", async () => {
    const callId = await startMovingCall(MERGE_CARD.id);
    const press = standIn.press("cards.next");
    const move = await until(() => movesHeard()[0], "the move pushed to the window");
    expect(move).toEqual({ kind: "move", callId, moveId: press, move: "cards.next" });

    calls.moved(callId, press, { ran: true, cardId: RELEASE_NOTE.id });
    const output = await until(() => resultOf(press), "the move's result");
    expect(output).toBe(
      'Done: show the next card. The card in front now: "Release 0.29 is out". Say what moved in a few words.',
    );
    expect(standIn.instructions()).toContain("Release 0.29 is out");
    calls.end(callId);
  });

  it("sends a go-to the named card's id and exact title, and names a card only on a go-to", async () => {
    const callId = await startMovingCall();
    standIn.press("cards.go-to", "c2", { asked: "Release 0.29" });
    standIn.press("cards.next", "c2");
    await until(() => movesHeard()[1], "both moves pushed");
    expect(movesHeard().map(({ move, card, cardId }) => ({ move, card, cardId }))).toEqual([
      { move: "cards.go-to", card: RELEASE_NOTE.title, cardId: undefined },
      { move: "cards.next", card: undefined, cardId: undefined },
    ]);
    calls.end(callId);

    // A window or phone that lists call-voice-card-ids gets the card's id too.
    heard.length = 0;
    pickGrok();
    const started = await calls.start({}, { ...movingListener, ids: true });
    if (!started.started) throw new Error("call did not start");
    standIn.press("cards.go-to", " C1 ", { asked: "footer fix" });
    const move = await until(() => movesHeard()[0], "the go-to pushed");
    expect(move).toMatchObject({ card: MERGE_CARD.title, cardId: MERGE_CARD.id });
    calls.end(started.callId);
  });

  // SCR-2865's approved plan, part voice-picks-card: the voice "names a handle", and the
  // call refuses "an unknown handle by naming the list"; title words are no handle.
  it("moves nothing for a go-to naming no handle on the cards list, and tells the voice to pick one", async () => {
    const callId = await startMovingCall(MERGE_CARD.id);
    const words = standIn.press("cards.go-to", "release note");
    const unknown = standIn.press("cards.go-to", "c9");
    const none = standIn.press("cards.go-to");
    await until(() => resultOf(none), "the last press's result");
    expect(resultOf(words)).toBe(moveRefusedResult(GO_TO_REFUSALS.noHandle("release note")));
    expect(resultOf(unknown)).toBe(moveRefusedResult(GO_TO_REFUSALS.noHandle("c9")));
    expect(resultOf(none)).toBe(moveRefusedResult(GO_TO_REFUSALS.noHandle("")));
    expect(resultOf(unknown)).toContain("cards list");
    expect(movesHeard()).toEqual([]);
    calls.end(callId);
  });

  // INF-15559's approved plan: "the voice names the card's place when a move lands elsewhere".
  it("tells the voice where a card brought forward stood", async () => {
    const callId = await startMovingCall(MERGE_CARD.id);
    const press = standIn.press("cards.go-to", "c2", { asked: "Release 0.29" });
    await until(() => movesHeard()[0], "the move pushed to the window");
    calls.moved(callId, press, { ran: true, cardId: RELEASE_NOTE.id, from: "aside" });
    expect(await until(() => resultOf(press), "the move's result")).toBe(
      'Done: go to a card by its handle from the cards list. The card in front now: "Release 0.29 is out". It was put aside; it is back on the stack now. Say where it was. Say what moved in a few words.',
    );
    calls.end(callId);
  });

  it("gives the voice the window's own words when the window refused the move", async () => {
    const callId = await startMovingCall(MERGE_CARD.id);
    const press = standIn.press("cards.minimize-all");
    await until(() => movesHeard()[0], "the move pushed to the window");
    calls.moved(callId, press, { ran: false, refusal: "No card is put aside" });
    expect(await until(() => resultOf(press), "the move's result")).toBe(
      "Nothing moved: No card is put aside. Say so in a few words.",
    );
    calls.end(callId);
  });

  // INF-15560: on a desktop call "Show me the next" can be a press, and a voice that then sends
  // "Show me the next important card" flagged as finishing its last request must not take back
  // the earlier, unanswered question.
  it("replaces no earlier message with a flagged request said after a press", async () => {
    const callId = await startMovingCall();
    standIn.askForWork("What's waiting on me?");
    await until(() => asked[0], "the question reaching the first mate");
    broadcast({ type: "user_turn", text: "What's waiting on me?", spoken: true, askId: "ask-1" });
    standIn.press("cards.next");
    await until(() => movesHeard()[0], "the move pushed to the window");
    standIn.askForWork("Show me the next important card.", true);

    const turn = await until(() => asked[1], "the flagged request reaching the first mate");
    expect(turn.text).toBe("Show me the next important card.");
    expect(turn.replaces).toBeUndefined();
    calls.end(callId);
  });

  it("tells the voice nothing moved when the window never answers", async () => {
    calls = new Calls({
      voices: models,
      firstMate: { converse: async () => {}, spokenOnCall: () => {} },
      card: (id) => CARDS.get(id),
      onEvent: () => () => {},
      recordUsage: () => {},
      moveWaitMs: 20,
    });
    const callId = await startMovingCall(MERGE_CARD.id);
    const press = standIn.press("cards.previous");
    expect(await until(() => resultOf(press), "the move's result")).toBe(MOVE_UNANSWERED_RESULT);
    // A late answer after the wait is not told twice.
    calls.moved(callId, press, { ran: true, cardId: RELEASE_NOTE.id });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(
      standIn.received.filter(
        (message) => (message.item as { call_id?: string } | undefined)?.call_id === press,
      ),
    ).toHaveLength(1);
    calls.end(callId);
  });

  it("tells the voice each revision of the card in front, with its version, and nothing twice", async () => {
    const revised = { ...MERGE_CARD, offerId: "offer-2" };
    CARDS.set(MERGE_CARD.id, { ...MERGE_CARD, offerId: "offer-1" });
    try {
      const callId = await startMovingCall(MERGE_CARD.id);
      await until(() => standIn.instructions()?.includes("Version: offer-1"), "the first version");
      const updates = () => standIn.received.filter((m) => m.type === "session.update").length;
      const before = updates();

      calls.cardsChanged();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(updates()).toBe(before);

      CARDS.set(MERGE_CARD.id, { ...revised, title: "Merge the footer fix, take two?" });
      calls.cardsChanged();
      await until(() => standIn.instructions()?.includes("Version: offer-2"), "the revision");
      expect(standIn.instructions()).toContain('Title: "Merge the footer fix, take two?"');
      expect(updates()).toBe(before + 1);
      calls.end(callId);
    } finally {
      CARDS.set(MERGE_CARD.id, MERGE_CARD);
    }
  });
});

/**
 * SCR-2865's approved plan, part voice-picks-card: "Calls gives the voice the
 * cards it can bring up beside the card note ... at the call's start and
 * whenever the list changes: for each open card and each row inside an
 * automation card, a short handle stable for the call (c1, c2), its title,
 * its task's title when it differs, its task key and its place", and "the
 * card note names the handle of the card in front".
 */
describe("the cards list a call's voice picks from", () => {
  it("opens with every open card by handle, its task and key and its place, and names the card in front's handle", async () => {
    const callId = await startMovingCall(MERGE_CARD.id);
    const text = await until(
      () => (standIn.instructions()?.includes("Cards list") ? standIn.instructions() : undefined),
      "the cards list",
    );
    expect(text).toContain('Title: "Merge the footer fix?". Handle: c1.');
    expect(text).toContain(
      'c1 "Merge the footer fix?" (task "Fix the footer overlap"; INF-15233; on the stack)',
    );
    expect(text).toContain('c2 "Release 0.29 is out" (put aside)');
    calls.end(callId);
  });

  it("gives a window that runs no moves no cards list", async () => {
    const callId = await startCall(MERGE_CARD.id);
    const text = await until(
      () =>
        standIn.instructions()?.includes('Title: "Merge the footer fix?"')
          ? standIn.instructions()
          : undefined,
      "the card note",
    );
    expect(text).not.toContain("Cards list");
    expect(text).not.toContain("Handle:");
    calls.end(callId);
  });

  it("tells a changed list once, keeps each card's handle, and never gives a closed card's handle to another", async () => {
    const callId = await startMovingCall(MERGE_CARD.id);
    await until(() => standIn.instructions()?.includes("c2 "), "the first list");
    const updates = () => standIn.received.filter((m) => m.type === "session.update").length;
    const before = updates();
    calls.cardsChanged();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(updates()).toBe(before);

    listed = [
      { id: "card-new", title: "Pick the launch day", place: { place: "on_stack" } },
      LISTED[0] as CallCard,
    ];
    calls.cardsChanged();
    await until(() => standIn.instructions()?.includes("Pick the launch day"), "the new list");
    expect(updates()).toBe(before + 1);
    const text = standIn.instructions() ?? "";
    expect(text).toContain('c3 "Pick the launch day"');
    expect(text).toContain('c1 "Merge the footer fix?"');
    expect(text).not.toContain("Release 0.29 is out");

    const closed = standIn.press("cards.go-to", "c2");
    expect(await until(() => resultOf(closed), "the closed card's go-to")).toBe(
      moveRefusedResult(GO_TO_REFUSALS.noHandle("c2")),
    );
    expect(movesHeard()).toEqual([]);
    calls.end(callId);
  });

  // INF-15566's goal: "a move on a row moves its automation card", from every surface.
  it("lists a row inside its automation card, and a go-to naming the row brings the automation card", async () => {
    listed = [
      { id: "card-run", title: "Weekly reach export", place: { place: "aside" } },
      {
        id: "card-row",
        title: "Send this week's reach export?",
        task: "Send the weekly reach export",
        place: { place: "inside", holder: "card-run", holderPlace: { place: "aside" } },
      },
    ];
    pickGrok();
    const started = await calls.start({}, { ...movingListener, ids: true });
    if (!started.started) throw new Error("call did not start");
    const text = await until(
      () => (standIn.instructions()?.includes("Cards list") ? standIn.instructions() : undefined),
      "the cards list",
    );
    expect(text).toContain(
      'c2 "Send this week\'s reach export?" (task "Send the weekly reach export"; a row inside c1, which comes forward with it)',
    );
    standIn.press("cards.go-to", "c2");
    const move = await until(() => movesHeard()[0], "the go-to pushed");
    expect(move).toMatchObject({ card: "Weekly reach export", cardId: "card-run" });
    calls.end(started.callId);
  });
});

/**
 * INF-15545, part voice-picks-buttons of INF-15533's approved plan: the card
 * note gains what `infinitary-axi card show` prints and the card's picks, and
 * the voice answers the card in front of the window holding the call, marked
 * as the voice's; a phone's call, which runs no moves, answers no card.
 */
describe("a call's voice answering the card in front", () => {
  const RELEASE = cardSchema.parse({
    id: "card-release-day",
    title: "Pick the release day",
    body: [
      "<p>The release is ready.</p>",
      "<fieldset><legend>Release day</legend>",
      '<label><input type="radio" name="day" value="tue" data-inf-recommended> Tuesday</label>',
      '<label><input type="radio" name="day" value="thu"> Thursday</label></fieldset>',
    ].join(""),
    author: "firstmate",
    meta: "Release",
    priority: 1,
    status: "ready",
    createdAt: 3000,
    offerId: "offer-release-1",
    lifecycleId: "life-release-1",
    actions: [
      { id: "ship", label: "Ship it", default: true },
      { id: "hold", label: "Hold the release" },
    ],
  });
  let drafts: CardDrafts;
  let pressed: {
    actionId: string;
    through: string | undefined;
    input?: string;
    offerId?: string;
  }[];

  beforeEach(() => {
    const db = openInMemoryDatabase();
    new CardStore(db).upsert(RELEASE);
    drafts = new CardDrafts(db, () => calls.cardsChanged());
    pressed = [];
    const host: VoiceCardHost = {
      card: (id) => (id === RELEASE.id ? RELEASE : undefined),
      draft: (id) => drafts.of(id),
      changeDraft: (id, change) => drafts.change(id, change),
      holds: () => ({
        allowanceActions: [],
        validationDecision: false,
        stepCard: false,
        skippingReviews: [],
      }),
      press: (_cardId, actionId, _answers, submission) => {
        pressed.push({
          actionId,
          through: throughNow(),
          input: submission.input?.kind,
          ...(submission.offerId ? { offerId: submission.offerId } : {}),
        });
        return {};
      },
      pressNote: () => ({}),
      reply: () => ({}),
    };
    calls = new Calls({
      voices: models,
      firstMate: {
        converse: async (turn) => {
          asked.push(turn);
        },
        spokenOnCall: () => {},
      },
      card: (id) => CARDS.get(id),
      cardActs: host,
      onEvent: () => () => {},
      recordUsage: () => {},
    });
  });

  it("gives the voice the card's version, buttons and questions, and the note again with a pick", async () => {
    const callId = await startMovingCall(RELEASE.id);
    await until(
      () => standIn.instructions()?.includes("Version: offer-release-1/life-release-1."),
      "the card's version",
    );
    expect(standIn.instructions()).toContain(
      'Buttons: ship "Ship it" (recommended); hold "Hold the release". Questions: day (radio, "Release day"): tue "Tuesday" (recommended), thu "Thursday".',
    );
    const pick = standIn.press("card.pick", undefined, { question: "day", value: "thu" });
    await until(() => resultOf(pick), "the pick's result");
    expect(resultOf(pick)).toBe(cardChangedResult('picked "Thursday" for "Release day"'));
    expect(standIn.instructions()).toContain('thu "Thursday"; picked thu.');
    expect(asked).toEqual([]);
    calls.end(callId);
  });

  it("presses a button at the card's version marked as the voice's, with no first mate turn", async () => {
    const callId = await startMovingCall(RELEASE.id);
    const press = standIn.press("card.press", undefined, {
      button: "hold",
      version: "offer-release-1/life-release-1",
    });
    await until(() => resultOf(press), "the press's result");
    expect(resultOf(press)).toBe(cardPressedResult("Hold the release"));
    expect(pressed).toEqual([
      { actionId: "hold", through: "voice", input: "voice", offerId: "offer-release-1" },
    ]);
    expect(asked).toEqual([]);
    calls.end(callId);
  });

  // From the call replay: Gemini 2.5 native audio sent card.press with no
  // version, or an empty one, on every press, naming the button by its words,
  // and was told the card had changed, which left it nothing to press again with.
  it("tells a voice whose press names no version the note's version and button ids, presses nothing, and presses once it names them", async () => {
    const callId = await startMovingCall(RELEASE.id);
    const unversioned = [
      standIn.press("card.press", undefined, { button: "Ship" }),
      standIn.press("card.press", undefined, { button: "ship", version: "" }),
    ];
    for (const press of unversioned) {
      const told = await until(() => resultOf(press), "the press's result");
      expect(told).toContain("named no card version");
      expect(told).toContain("version offer-release-1/life-release-1");
      expect(told).toContain('ship "Ship it"');
      expect(told).toContain('hold "Hold the release"');
      expect(told).not.toContain("changed");
    }
    expect(pressed).toEqual([]);

    const again = standIn.press("card.press", undefined, {
      button: "ship",
      version: "offer-release-1/life-release-1",
    });
    await until(() => resultOf(again), "the press's result");
    expect(resultOf(again)).toBe(cardPressedResult("Ship it"));
    expect(pressed).toEqual([
      { actionId: "ship", through: "voice", input: "voice", offerId: "offer-release-1" },
    ]);
    calls.end(callId);
  });

  it("answers no card on a call whose window runs no moves, as a phone's, even when the voice calls press unoffered", async () => {
    const callId = await startCall(RELEASE.id);
    const pick = standIn.press("card.pick", undefined, { question: "day", value: "thu" });
    const press = standIn.press("card.press", undefined, {
      button: "ship",
      version: "offer-release-1/life-release-1",
    });
    await until(() => resultOf(press), "the press's result");
    await until(() => resultOf(pick), "the pick's result");
    // A phone's call offers the voice work alone, so a press it was never offered is no act on the card.
    expect(standIn.tools()).toEqual(["work"]);
    expect(drafts.of(RELEASE.id).answers).toEqual([]);
    expect(pressed).toEqual([]);
    calls.end(callId);
  });
});

describe("picking a live voice model", () => {
  it("keeps Grok Voice once its test call spoke and called work, counting its tokens as a check", async () => {
    const view = await models.set({
      pick: { source: "xai", model: GROK_VOICE_MODEL },
      approve: LIVE_VOICE_APPROVAL_VERSION,
    });
    expect(view.check).toEqual({ outcome: "passed" });
    expect(view.state).toBe("ready");
    expect(settings.getLiveVoice().pick).toEqual({ source: "xai", model: GROK_VOICE_MODEL });
    expect(usage.every((entry) => entry.taskId === LIVE_VOICE_CHECK_PURPOSE)).toBe(true);
    expect(usage.length).toBeGreaterThan(0);
  });

  it("keeps no pick when xAI refuses the sign-in, and says so", async () => {
    standIn.refuseWith = 401;
    const view = await models.set({
      pick: { source: "xai", model: GROK_VOICE_MODEL },
      approve: LIVE_VOICE_APPROVAL_VERSION,
    });
    expect(view.check).toEqual({ outcome: "unreachable", reason: "sign-in" });
    expect(settings.getLiveVoice().pick).toBeNull();
  });

  it("marks nothing about the model when xAI closes the connection during setup", async () => {
    standIn.closeAtSetup = 1011;
    const view = await models.set({
      pick: { source: "xai", model: GROK_VOICE_MODEL },
      approve: LIVE_VOICE_APPROVAL_VERSION,
    });
    expect(view.check).toEqual({ outcome: "unreachable", reason: "network" });
    expect(settings.getLiveVoice().pick).toBeNull();
    expect(settings.getLiveVoiceRefusals()).toEqual([]);
  });

  it("keeps the earlier pick and marks the model refused when its test call speaks but never calls work", async () => {
    const earlier = { source: "gemini" as const, model: "gemini-live-earlier" };
    settings.setLiveVoice({
      version: 1,
      pick: earlier,
      approvals: { gemini: LIVE_VOICE_APPROVAL_VERSION },
    });
    standIn.speaksWithoutWork = true;
    const view = await models.set({
      pick: { source: "xai", model: GROK_VOICE_MODEL },
      approve: LIVE_VOICE_APPROVAL_VERSION,
    });
    expect(view.check).toEqual({ outcome: "refused" });
    expect(settings.getLiveVoice().pick).toEqual(earlier);
    expect(settings.getLiveVoiceRefusals()).toEqual([`xai/${GROK_VOICE_MODEL}`]);
  });

  it("names the model a refused test call tried on every read until the next write, never the earlier pick it kept", async () => {
    // Settings closed and opened again reads the view afresh, and its line names `tried`
    // (docs/live-voice.md, "Settings").
    const earlier = { source: "gemini" as const, model: "gemini-live-earlier" };
    settings.setLiveVoice({
      version: 1,
      pick: earlier,
      approvals: { gemini: LIVE_VOICE_APPROVAL_VERSION },
    });
    standIn.speaksWithoutWork = true;
    await models.set({
      pick: { source: "xai", model: GROK_VOICE_MODEL },
      approve: LIVE_VOICE_APPROVAL_VERSION,
    });
    const reopened = models.view();
    expect(reopened.pick).toEqual(earlier);
    expect(reopened.check).toEqual({ outcome: "refused" });
    expect(reopened.tried).toEqual({ source: "xai", model: GROK_VOICE_MODEL });

    const afterWrite = await models.set({ pick: earlier });
    expect(afterWrite.check).toBeUndefined();
    expect(afterWrite.tried).toBeUndefined();
  });

  it("opens no session for a new pick sent without its approval", async () => {
    await expect(models.set({ pick: { source: "xai", model: GROK_VOICE_MODEL } })).rejects.toThrow(
      "approve this model first",
    );
    expect(standIn.urls).toEqual([]);
    expect(settings.getLiveVoice().pick).toBeNull();
  });
});

/** A window or phone whose connection lists `call-turns`. */
const turnsListener = { ...listener, turns: true };

const turnsHeard = () => heard.flatMap((live) => (live.kind === "turn" ? [live.turn] : []));

/**
 * Part call-turns-core of INF-15922's approved plan: core owns a call's turns
 * and sends each as it changes to a listener that reads them, "and keeps
 * today's words pushes so older phones keep their captions"; "each audio
 * push names its reply"; "each spoken request's message carries its turn".
 */
describe("a call's turns", () => {
  async function spokenRequest(who: typeof listener): Promise<string> {
    pickGrok();
    const started = await calls.start({}, who);
    if (!started.started) throw new Error(`call did not start: ${started.reason}`);
    standIn.takesTurn("item-1");
    standIn.hears("Show me the next important card", "item-1");
    await until(() => heard.find((live) => live.kind === "words"), "the captain's words");
    standIn.askForWork("Show me the next important card");
    await until(() => asked[0], "the request reaching the first mate");
    broadcast({
      type: "user_turn",
      text: "Show me the next important card",
      spoken: true,
      askId: "ask-1",
    });
    broadcast({
      type: "firstmate_reply",
      text: "The next card is the release plan.",
      askId: "ask-1",
    });
    await until(() => heard.find((live) => live.kind === "audio"), "the voice saying the answer");
    return started.callId;
  }

  it("sends a listener that reads turns one turn from the heard words through the request to the answer, under one key", async () => {
    const callId = await spokenRequest(turnsListener);
    const turns = turnsHeard();
    expect(new Set(turns.map((turn) => turn.key))).toEqual(new Set([`${callId}.1`]));
    expect(asked[0]?.callTurn).toBe(`${callId}.1`);
    expect(turns.at(-1)).toMatchObject({
      words: [{ id: "item-1", text: "Show me the next important card", settled: true, sent: true }],
      requests: [{ ask: "ask-1", text: "Show me the next important card", open: false }],
      working: false,
      answer: "The next card is the release plan.",
      closed: "answered",
    });
    const audio = heard.flatMap((live) => (live.kind === "audio" ? [live] : []));
    expect(audio.every((live) => live.reply === turns.at(-1)?.voice?.reply)).toBe(true);
    expect(audio[0]?.reply).toBeDefined();
    calls.end(callId);
    expect(turnsHeard().at(-1)).toMatchObject({ key: `${callId}.1`, closed: "answered" });
  });

  it("opens a turn hearing the captain at their first sound, before the provider writes any words", async () => {
    // INF-15922, rule 2: a turn opens when the app's own speech detector
    // hears the captain; the Dec 19 trace's words came 6.2 s after it.
    const hears = (pcm: Buffer) => Promise.resolve(pcm.readInt16LE(2) === 1);
    models = modelsWith({ speech: async () => ({ hears }) });
    calls = new Calls({
      voices: models,
      firstMate: { converse: async () => {}, spokenOnCall: () => {} },
      card: (id) => CARDS.get(id),
      onEvent: () => () => {},
      recordUsage: () => {},
    });
    pickGrok();
    const started = await calls.start({}, turnsListener);
    if (!started.started) throw new Error(`call did not start: ${started.reason}`);
    const speech = Buffer.alloc(3_200);
    speech.writeInt16LE(1, 2);
    calls.audio(started.callId, speech.toString("base64"));
    const opened = await until(() => turnsHeard()[0], "a turn");
    expect(opened).toEqual({
      key: `${started.callId}.1`,
      words: [],
      requests: [],
      presses: [],
      hearing: true,
      working: false,
    });
    calls.audio(started.callId, Buffer.alloc(3_200).toString("base64"));
    await until(() => turnsHeard()[1], "the turn after the captain stopped");
    expect(turnsHeard()[1]).toMatchObject({ key: `${started.callId}.1`, hearing: false });
    calls.end(started.callId);
  });

  // The project's call replay, Grok Voice call 7: the voice's two responses read
  // "Going to card four.No card is titled card four." on every window and phone.
  it("spaces a second response's words from the first in one reply, in its turn and its words pushes", async () => {
    pickGrok();
    const started = await calls.start({}, turnsListener);
    if (!started.started) throw new Error(`call did not start: ${started.reason}`);
    standIn.say("Going to card four.", 2);
    standIn.say("No card is titled card four.");
    await until(
      () =>
        turnsHeard().find(
          (turn) => turn.voice?.text.endsWith("card four.") && turn.voice.text.length > 20,
        ),
      "both responses in the turn",
    );
    expect(turnsHeard().at(-1)?.voice?.text).toBe(
      "Going to card four. No card is titled card four.",
    );
    expect(
      heard.flatMap((live) =>
        live.kind === "words" && live.who === "first-mate" ? [live.text] : [],
      ),
    ).toEqual(["Going to card four.", " No card is titled card four."]);
    calls.end(started.callId);
  });

  it("holds a provider's taken item in its turn before its words arrive (rule 5)", async () => {
    pickGrok();
    const started = await calls.start({}, turnsListener);
    if (!started.started) throw new Error(`call did not start: ${started.reason}`);
    standIn.takesTurn("item-1");
    const taken = await until(() => turnsHeard()[0], "a turn holding the taken item");
    expect(taken).toMatchObject({
      key: `${started.callId}.1`,
      words: [{ id: "item-1", text: "", settled: false, sent: false }],
    });
    calls.end(started.callId);
  });

  it("sends a listener that does not read turns only today's pushes, with no turn and no reply on its audio", async () => {
    const callId = await spokenRequest(listener);
    calls.end(callId);
    expect([...new Set(heard.map((live) => live.kind))].sort()).toEqual([
      "audio",
      "state",
      "words",
      "working",
    ]);
    expect(heard.filter((live) => live.kind === "audio" && "reply" in live)).toEqual([]);
    expect(heard.find((live) => live.kind === "words" && live.who === "captain")).toMatchObject({
      text: "Show me the next important card",
    });
  });

  it("draws the words the provider is still writing out as they come, then settles them in place", async () => {
    // Part call-interim-words of INF-15922's approved plan: a turn's bubble
    // fills while the captain speaks, and a corrected snapshot replaces its
    // own words (rule 3); an older listener keeps only the completed words.
    pickGrok();
    const started = await calls.start({}, turnsListener);
    if (!started.started) throw new Error(`call did not start: ${started.reason}`);
    const updated = (transcript: string) => ({
      type: "conversation.item.input_audio_transcription.updated",
      item_id: "item-1",
      transcript,
    });
    standIn.replays([updated("Show me the neck"), updated("Show me the next important")]);
    await until(
      () => turnsHeard().find((turn) => turn.words[0]?.text === "Show me the next important"),
      "the corrected interim words",
    );
    standIn.hears("Show me the next important card", "item-1");
    await until(() => heard.find((live) => live.kind === "words"), "the completed words");
    expect(turnsHeard().map((turn) => turn.words)).toEqual([
      [{ id: "item-1", text: "Show me the neck", settled: false, sent: false }],
      [{ id: "item-1", text: "Show me the next important", settled: false, sent: false }],
      [{ id: "item-1", text: "Show me the next important card", settled: true, sent: false }],
    ]);
    expect(heard.filter((live) => live.kind === "words")).toEqual([
      {
        kind: "words",
        callId: started.callId,
        who: "captain",
        text: "Show me the next important card",
      },
    ]);
    calls.end(started.callId);
  });

  it("ends a turn's words that came to nothing empty, with no words push", async () => {
    pickGrok();
    const started = await calls.start({}, turnsListener);
    if (!started.started) throw new Error(`call did not start: ${started.reason}`);
    standIn.replays([
      {
        type: "conversation.item.input_audio_transcription.updated",
        item_id: "item-1",
        transcript: "Mm",
      },
    ]);
    standIn.hears("", "item-1");
    await until(() => turnsHeard().find((turn) => turn.words[0]?.settled), "the item settling");
    expect(turnsHeard().at(-1)?.words).toEqual([
      { id: "item-1", text: "", settled: true, sent: false },
    ]);
    expect(heard.filter((live) => live.kind === "words")).toEqual([]);
    calls.end(started.callId);
  });
});
