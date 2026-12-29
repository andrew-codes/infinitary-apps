import {
  CALL_AUDIO_IN_RATE,
  CALL_AUDIO_OUT_RATE,
  type CallEnd,
  type CallLive,
  type CallTurn,
} from "@shared/liveVoice";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lendCardStage } from "../app/cardStage";
import { followDictationKey } from "../app/dictationKey";
import { READING_MS } from "../app/lastTurnFade";
import { callFirstMate } from "../app/shellCommands";
import { shownEntry } from "../app/stack";
import { useShellStore } from "../app/store";
import { card, DECIDE } from "../app/storeTestKit";
import { readCallLevels } from "../voice/callLevels";
import { SPEAKERS_POLL_MS, SPEAKERS_WAIT_MS } from "./callAudio";
import {
  type CallProblem,
  endCall,
  followSharedCall,
  startCall,
  toggleMute,
  useCallStore,
  useEndedTurns,
} from "./callController";
import {
  clearCallStage,
  openMicrophone,
  playSpeakers,
  reaches,
  type StageContext,
  settled,
  speakers,
  stage,
  stubCallStage,
} from "./callTestKit";
import { turnLine, turnWords } from "./callTurns";

// The approved look's rules for Mute and for a call that ends by itself
// (docs/live-voice.md, "Mute" and "A call that ends by itself").

const defaultShell = useShellStore.getState();
let unfollow = () => {};

beforeEach(() => {
  stubCallStage();
  clearCallStage();
  useShellStore.setState({ callsShown: true });
  unfollow = followDictationKey();
});
afterEach(async () => {
  vi.useRealTimers();
  endCall();
  await settled();
  unfollow();
  useCallStore.setState({ problem: null });
  useEndedTurns.setState({ turns: [], leaving: false });
  useShellStore.setState(defaultShell, true);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The speakers' sound reaches the device, and the window has looked since. */
async function speakersPlay(): Promise<void> {
  playSpeakers();
  await new Promise((looked) => setTimeout(looked, SPEAKERS_POLL_MS));
  await settled();
}

async function onACall(call: () => unknown = startCall): Promise<void> {
  void call();
  await settled();
  stage.computer.take();
  stage.computer.answer();
  await settled();
  openMicrophone();
  await settled();
  await speakersPlay();
  expect(useCallStore.getState().state).toBe("live");
}

const call = () => {
  const { muted, heldOpen } = useCallStore.getState();
  return { muted, heldOpen };
};

// The approved look gives the dictation key to the call, so a recording would have no key left to stop it.
it("starts no call while a recording runs", async () => {
  useShellStore.setState({ recording: true });
  callFirstMate();
  await settled();
  expect(useCallStore.getState().state).toBe("idle");
  useShellStore.setState({ recording: false });
  await onACall(callFirstMate);
});

describe("the dictation key on a call", () => {
  let now = 0;
  const key = (type: "keydown" | "keyup", code = "AltRight") =>
    window.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { code }));

  beforeEach(() => {
    now = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    useShellStore.setState({ dictation: { enabled: true, key: "AltRight" } });
  });

  it("mutes and unmutes with a tap, and opens a muted microphone only while held", async () => {
    await onACall();
    key("keydown");
    key("keyup");
    expect(call()).toEqual({ muted: true, heldOpen: false });

    key("keydown");
    expect(call()).toEqual({ muted: true, heldOpen: true });
    now += 2_000;
    key("keyup");
    expect(call()).toEqual({ muted: true, heldOpen: false });

    key("keydown");
    key("keyup");
    expect(call()).toEqual({ muted: false, heldOpen: false });
  });

  it("closes a held microphone when another key makes the press a shortcut", async () => {
    await onACall();
    toggleMute();
    key("keydown");
    key("keydown", "MetaLeft");
    expect(call()).toEqual({ muted: true, heldOpen: false });
    key("keyup");
    expect(call()).toEqual({ muted: true, heldOpen: false });
  });

  it("starts no dictation when the call ends under a held key", async () => {
    const record = vi.fn();
    useShellStore.setState({ startRecording: record });
    await onACall();
    key("keydown");
    endCall();
    key("keydown");
    key("keyup");
    expect(record).not.toHaveBeenCalled();
  });
});

it("sends a second of silence after a mute, so the voice answers words said just before it, then nothing", async () => {
  await onACall();
  toggleMute();
  const frame = new Float32Array(CALL_AUDIO_IN_RATE / 10).fill(0.5);
  for (let i = 0; i < 30; i++) for (const listen of stage.heard) listen(frame);
  // 10 pieces of 100 ms, each 1,600 samples of two zero bytes.
  expect(stage.computer.spoken).toEqual(Array(10).fill(btoa("\0".repeat(3_200))));
});

// The captain's ask (INF-17105): "Make sure the audio can actually be heard before saying the
// call has started, otherwise the response comes back and the user cannot hear anything."
// Chromium says a new context is running before its first sound reaches the device, which took
// 0.3 seconds on a Mac mini.
describe("a call that waits for its speakers to play", () => {
  const speech = new Float32Array(CALL_AUDIO_IN_RATE / 10).fill(0.5);
  const speak = () => {
    for (const listen of stage.heard) listen(speech);
  };
  async function toTheSpeakers(): Promise<void> {
    void startCall();
    await settled();
    stage.computer.take();
    stage.computer.answer();
    await settled();
    openMicrophone();
    await settled();
  }

  it("says the call is on only once its speakers play, and sends the captain's words only from then", async () => {
    await toTheSpeakers();
    speak();
    await new Promise((later) => setTimeout(later, SPEAKERS_POLL_MS * 3));
    expect(useCallStore.getState()).toMatchObject({ state: "connecting", liveAt: null });
    expect(stage.computer.spoken).toEqual([]);

    await speakersPlay();
    expect(useCallStore.getState().state).toBe("live");
    speak();
    expect(stage.computer.spoken).toHaveLength(1);
  });

  it("ends a call whose speakers never play as one that could not start, and gives the microphone back", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await toTheSpeakers();
    vi.advanceTimersByTime(SPEAKERS_WAIT_MS - SPEAKERS_POLL_MS);
    await settled();
    expect(useCallStore.getState().state).toBe("connecting");

    vi.advanceTimersByTime(SPEAKERS_POLL_MS);
    await settled();
    expect(useCallStore.getState()).toMatchObject({ state: "idle", problem: "not-started" });
    expect(stage.tracks.filter((track) => track.live)).toHaveLength(0);
    expect(stage.computer.call).toBeNull();
    expect(speakers()?.closed).toBe(true);
  });
});

// The captain's pick on the INF-15074 answer: a steady 30 Hz hum from call
// start to call end keeps USB speakers and adapters awake, so each reply
// keeps its first word. INF-15944 measured its level on a MacBook's built-in
// microphone: at -40 dB peak the echo canceller dropped the person's first
// words in the call's first seconds; at -60 dB the sentence stayed whole and
// the USB speakers stayed awake.
describe("the hum that keeps the sound device awake", () => {
  const humOf = (ctx: StageContext) => ctx.nodes.filter((node) => node.kind === "oscillator");

  it("plays from the moment the speakers open, before the call is live or any reply, and stops when it ends", async () => {
    void startCall();
    await settled();
    stage.computer.take();
    stage.computer.answer();
    await settled();
    expect(speakers()).toBeUndefined();
    openMicrophone();
    await settled();
    expect(useCallStore.getState().state).toBe("connecting");

    const ctx = speakers();
    if (!ctx) throw new Error("the call opened no speakers once the microphone opened");
    const hum = humOf(ctx);
    expect(hum).toHaveLength(1);
    expect(hum[0]).toMatchObject({ type: "sine", frequency: { value: 30 }, started: true });
    const level = hum[0]?.to[0];
    expect(level).toMatchObject({ kind: "gain", gain: { value: 10 ** (-60 / 20) } });
    expect(level && reaches(level, ctx.destination)).toBe(true);

    endCall();
    expect(ctx.closed).toBe(true);
  });

  it("keeps out of the voice's level, and plays once however many replies come", async () => {
    await onACall();
    const ctx = speakers();
    if (!ctx) throw new Error("the call opened no speakers when it went live");
    const meter = ctx.nodes.find((node) => node.kind === "analyser");
    if (!meter) throw new Error("the call's speakers have no level meter");
    const [hum] = humOf(ctx);
    if (!hum) throw new Error("the call plays no hum");
    expect(reaches(hum, meter)).toBe(false);
    expect(readCallLevels()).toMatchObject({ firstMate: 0, speaking: false });

    const reply = btoa("\x01\x00".repeat(2_400));
    stage.computer.push({ kind: "audio", callId: "call-1", pcm: reply });
    stage.computer.push({ kind: "audio", callId: "call-1", pcm: reply });
    const pieces = ctx.nodes.filter((node) => node.kind === "buffer");
    expect(pieces).toHaveLength(2);
    for (const piece of pieces) expect(reaches(piece, meter)).toBe(true);
    expect(humOf(ctx)).toHaveLength(1);
    expect(stage.contexts.filter((one) => one.sampleRate === CALL_AUDIO_OUT_RATE)).toHaveLength(1);
  });
});

// The last is what a joined computer's window hears when its connection to
// the first mate's computer drops (INF-13680).
it.each<[CallEnd, CallProblem]>([
  ["provider-closed", "dropped"],
  ["failed", "dropped"],
  ["listener-gone", "dropped"],
])("says a call that ends by itself with %s was %s", async (reason, problem) => {
  await onACall();
  stage.computer.end("call-1", reason);
  expect(useCallStore.getState()).toMatchObject({ state: "idle", problem });
});

it("says why a call never came on, and nothing after the captain's own hang-up", async () => {
  void startCall();
  await settled();
  stage.computer.take();
  stage.computer.end("call-1", "unavailable");
  await settled();
  expect(useCallStore.getState()).toMatchObject({ state: "idle", problem: "unavailable" });

  void startCall();
  await settled();
  stage.computer.take();
  stage.computer.end("call-2", "failed");
  await settled();
  expect(useCallStore.getState()).toMatchObject({ state: "idle", problem: "not-started" });

  clearCallStage();
  await onACall();
  endCall();
  expect(useCallStore.getState().problem).toBeNull();
});

// The look's rule that Call with no model picked opens Settings, when the call's end arrives
// before the answer to its start.
it("says no model is picked when the call's end arrives before the answer to its start", async () => {
  const refused = startCall();
  await settled();
  stage.computer.take();
  stage.computer.end("call-1", "no-model");
  expect(await refused).toBe("no-model");
  expect(useCallStore.getState()).toMatchObject({ state: "idle", problem: null });
});

// INF-15533's approved plan, part voice-card-moves: the voice says what moved, so its answer to
// putting the card in front aside names the card in front once the home has saved it aside.
it("answers a put-aside with the card in front once the home saved it aside, however long that takes", async () => {
  vi.stubGlobal("document", {
    activeElement: null,
    querySelector: () => null,
    querySelectorAll: () => [],
  });
  vi.stubGlobal("HTMLElement", class {});
  vi.stubGlobal("CSS", { escape: (text: string) => text });
  vi.stubGlobal("requestAnimationFrame", (next: () => void) => setTimeout(next, 16));
  const first = card({
    id: "card-a",
    title: "Pick the launch day",
    status: "ready",
    actions: DECIDE,
  });
  const second = card({
    id: "card-b",
    title: "Name the release",
    status: "ready",
    actions: DECIDE,
  });
  useShellStore.setState({
    cards: [first, second],
    cardIndex: 0,
    readyCardId: "card-a",
    view: "home",
  });
  const SAVED_AFTER_MS = 300;
  const giveBack = lendCardStage(() => ({
    shownId: shownEntry(useShellStore.getState())?.id ?? "",
    visibleId: shownEntry(useShellStore.getState())?.id,
    page: () => {},
    showNew: () => {},
    close: () => {},
    maximized: false,
    toggleSize: () => {},
    // The minus's request: the window reads the card aside only once the home saved it.
    minimize: () =>
      void setTimeout(
        () =>
          useShellStore.setState({
            cards: [{ ...first, minimized: true }, second],
            readyCardId: "card-b",
          }),
        SAVED_AFTER_MS,
      ),
  }));
  try {
    await onACall();
    stage.computer.push({
      kind: "move",
      callId: "call-1",
      moveId: "move-1",
      move: "cards.minimize",
    });
    await vi.waitFor(() => expect(stage.computer.moved).toHaveLength(1), { timeout: 2_000 });
    expect(stage.computer.moved).toEqual([{ moveId: "move-1", ran: true, cardId: "card-b" }]);
  } finally {
    giveBack();
  }
});

// The same plan rule for bringing back every card put aside: with every card aside, the answer
// names the card that comes back to the front once the home saved it, never no card at all.
it("answers a bring-back with the card in front once the home brought the cards back", async () => {
  vi.stubGlobal("document", {
    activeElement: null,
    querySelector: () => null,
    querySelectorAll: () => [],
  });
  vi.stubGlobal("HTMLElement", class {});
  vi.stubGlobal("CSS", { escape: (text: string) => text });
  vi.stubGlobal("requestAnimationFrame", (next: () => void) => setTimeout(next, 16));
  const first = card({
    id: "card-a",
    title: "Pick the launch day",
    status: "ready",
    actions: DECIDE,
  });
  const second = card({
    id: "card-b",
    title: "Name the release",
    status: "ready",
    actions: DECIDE,
  });
  useShellStore.setState({
    cards: [
      { ...first, minimized: true },
      { ...second, minimized: true },
    ],
    cardIndex: 0,
    view: "home",
  });
  const SAVED_AFTER_MS = 300;
  // The minus's request on the home, which saves each card back a moment later.
  Object.assign(window.infinitary, {
    cards: {
      minimize: () => new Promise((saved) => setTimeout(() => saved({ ok: true }), SAVED_AFTER_MS)),
      list: async () => [first, second],
    },
  });
  await onACall();
  stage.computer.push({
    kind: "move",
    callId: "call-1",
    moveId: "move-1",
    move: "cards.minimize-all",
  });
  await vi.waitFor(() => expect(stage.computer.moved).toHaveLength(1), { timeout: 2_000 });
  expect(stage.computer.moved).toEqual([{ moveId: "move-1", ran: true, cardId: "card-a" }]);
});

// INF-15591's review finding overlay-voice-moves-target, on INF-15533's ask "Put aside this current
// card and show me the next one": a move acts on the card the person sees. While the overlay names
// its card to the window's call, the voice was told that card is in front, so the window passes
// the move on and leaves its own hidden cards alone; once the overlay lets go, its own cards move.
it("passes a voice move on while the overlay names its card, and runs it on its own cards after", async () => {
  vi.stubGlobal("document", {
    activeElement: null,
    querySelector: () => null,
    querySelectorAll: () => [],
  });
  vi.stubGlobal("HTMLElement", class {});
  vi.stubGlobal("CSS", { escape: (text: string) => text });
  vi.stubGlobal("requestAnimationFrame", (next: () => void) => setTimeout(next, 16));
  const first = card({
    id: "card-a",
    title: "Pick the launch day",
    status: "ready",
    actions: DECIDE,
  });
  const second = card({
    id: "card-b",
    title: "Name the release",
    status: "ready",
    actions: DECIDE,
  });
  useShellStore.setState({
    cards: [first, second],
    cardIndex: 0,
    readyCardId: "card-a",
    view: "home",
  });
  const putAside: string[] = [];
  const giveBack = lendCardStage(() => ({
    shownId: shownEntry(useShellStore.getState())?.id ?? "",
    visibleId: shownEntry(useShellStore.getState())?.id,
    page: () => {},
    showNew: () => {},
    close: () => {},
    maximized: false,
    toggleSize: () => {},
    minimize: () => {
      putAside.push(shownEntry(useShellStore.getState())?.id ?? "");
      useShellStore.setState({
        cards: [{ ...first, minimized: true }, second],
        readyCardId: "card-b",
      });
    },
  }));
  const unfollowShared = followSharedCall();
  try {
    await onACall();
    stage.computer.pass({ kind: "card", cardId: "overlay-card" });
    const minimize = {
      kind: "move",
      callId: "call-1",
      moveId: "move-1",
      move: "cards.minimize",
    } as const;
    stage.computer.push(minimize);
    await vi.waitFor(() => expect(stage.computer.passed).toEqual([minimize]), { timeout: 2_000 });
    // The overlay answers this move; the window neither runs nor answers it.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(putAside).toEqual([]);
    expect(stage.computer.moved).toEqual([]);

    stage.computer.pass({ kind: "card-back" });
    stage.computer.push({ ...minimize, moveId: "move-2" });
    await vi.waitFor(() => expect(stage.computer.moved).toHaveLength(1), { timeout: 2_000 });
    expect(putAside).toEqual(["card-a"]);
    expect(stage.computer.moved).toEqual([{ moveId: "move-2", ran: true, cardId: "card-b" }]);
    expect(stage.computer.passed).toEqual([minimize]);
  } finally {
    unfollowShared();
    giveBack();
  }
});

// INF-15546's approved part voice-held-presses, and INF-15618's handoff for the overlay: "Send both
// to the page naming its card, as voice moves do."
it("tells the other pages the button the voice got ready, and that its light went out", async () => {
  await onACall();
  const told = () => stage.computer.shared.at(-1)?.armed;
  expect(told()).toBeNull();
  stage.computer.push({ kind: "armed", callId: "call-1", cardId: "card-a", actionId: "go" });
  expect(told()).toEqual({ cardId: "card-a", actionId: "go" });
  stage.computer.push({ kind: "armed", callId: "call-1", cardId: null });
  expect(told()).toBeNull();
});

it("passes a hand-off and a view switch on while the overlay names its card, and opens the hand-off itself after", async () => {
  const opened: unknown[] = [];
  useShellStore.setState({ openBrowserView: (...asked) => void opened.push(asked) });
  const unfollowShared = followSharedCall();
  try {
    await onACall();
    stage.computer.pass({ kind: "card", cardId: "overlay-card" });
    const handOff = {
      kind: "browser",
      callId: "call-1",
      browser: { taskId: "task-1", cardId: "overlay-card", session: "browser-1", generation: 2 },
    } as const;
    const view = {
      kind: "move",
      callId: "call-1",
      moveId: "move-1",
      move: "cards.view",
      value: "list",
    } as const;
    stage.computer.push(handOff);
    stage.computer.push(view);
    await settled();
    expect(stage.computer.passed).toEqual([handOff, view]);
    expect(opened).toEqual([]);

    stage.computer.pass({ kind: "card-back" });
    stage.computer.push(handOff);
    await settled();
    expect(stage.computer.passed).toHaveLength(2);
    expect(opened).toEqual([
      ["task-1", { cardId: "overlay-card", session: "browser-1", generation: 2 }],
    ]);
  } finally {
    unfollowShared();
  }
});

/**
 * Intent: INF-15922's approved plan, rule 6 ("the voice's words appear in
 * step with playback and stop at the last word played when you cut in") and
 * its edge cases "The call ends mid-turn" and an older home. Fixture: the
 * plan's reply about the board, eight seconds of sound that all comes at once.
 * Failure: words show before their sound, go on after a cut, or stay after
 * the call.
 */
describe("the turns of a call", () => {
  const REPLY = "Three tasks are running, two are done since breakfast, and one card waits on you.";
  const EIGHT_SECONDS = Buffer.alloc(8 * CALL_AUDIO_OUT_RATE * 2, 1).toString("base64");
  const turn = (over: Partial<CallTurn> = {}): CallTurn => ({
    key: "call-1.1",
    words: [{ id: "i1", text: "How is the board?", settled: true, sent: false }],
    requests: [],
    presses: [],
    hearing: false,
    working: false,
    voice: { reply: "r1", text: REPLY },
    ...over,
  });
  type Push = CallLive extends infer Live
    ? Live extends CallLive
      ? Omit<Live, "callId">
      : never
    : never;
  const push = (live: Push) =>
    stage.computer.push({ ...live, callId: useCallStore.getState().callId ?? "" } as CallLive);
  const lines = () =>
    useCallStore.getState().turns.map((one) => {
      const line = turnLine(one);
      return line && "text" in line ? line.text : (line?.kind ?? null);
    });
  const heardFor = (seconds: number) => {
    const ctx = speakers();
    if (ctx) ctx.currentTime = seconds;
    vi.advanceTimersByTime(100);
  };

  it("shows the voice's words as they are heard, and stops at the last word heard when cut", async () => {
    await onACall();
    vi.useFakeTimers();
    push({ kind: "turn", turn: turn() });
    push({ kind: "audio", pcm: EIGHT_SECONDS, reply: "r1" });
    expect(lines()).toEqual([null]);
    // Four of eight seconds: 41 of its 82 letters, inside "since".
    heardFor(4);
    expect(lines()).toEqual(["Three tasks are running, two are done"]);
    push({ kind: "turn", turn: turn({ voice: { reply: "r1", text: REPLY, ended: "cut" } }) });
    push({ kind: "cut" });
    heardFor(8);
    expect(lines()).toEqual(["Three tasks are running, two are done"]);
  });

  it("settles the turns as the call ends and drops them after a round's reading time", async () => {
    await onACall();
    vi.useFakeTimers();
    push({ kind: "turn", turn: turn({ voice: undefined, hearing: true }) });
    endCall();
    const [ended] = useEndedTurns.getState().turns;
    expect(ended && turnWords(ended.turn)).toMatchObject({
      text: "How is the board?",
      arriving: false,
    });
    vi.advanceTimersByTime(READING_MS - 1);
    expect(useEndedTurns.getState()).toMatchObject({ leaving: false, turns: [ended] });
    vi.advanceTimersByTime(1);
    expect(useEndedTurns.getState().leaving).toBe(true);
    vi.runAllTimers();
    expect(useEndedTurns.getState()).toEqual({ leaving: false, turns: [] });
  });

  it("reads the words alone until turns come, and gives them up to a recorded round and to turns", async () => {
    await onACall();
    const words = (who: "captain" | "first-mate", text: string) =>
      push({ kind: "words", who, text });
    const shown = () => useCallStore.getState().turns.map((one) => turnWords(one.turn).text);
    words("captain", "Show me the board.");
    expect(shown()).toEqual(["Show me the board."]);
    // The request is recorded; its words written out late and its answer are its round's own.
    push({ kind: "working", open: 1 });
    useShellStore.setState({
      lastTurn: { you: "Show me the board.", reply: null, spoken: true },
      lastTurnSeq: 1,
    });
    words("captain", "Show me the board.");
    words("first-mate", "It is up.");
    expect(shown()).toEqual([]);
    words("captain", "Thanks.");
    expect(shown()).toEqual(["Thanks."]);
    // A typed message takes the exchange's place, and what is said after it is a new one.
    useShellStore.setState({ lastTurn: { you: "Also this", reply: null }, lastTurnSeq: 2 });
    expect(shown()).toEqual([]);
    words("captain", "And one more thing.");
    expect(shown()).toEqual(["And one more thing."]);
    push({ kind: "turn", turn: turn() });
    words("captain", "How is the board?");
    expect(shown()).toEqual(["How is the board?"]);
  });
});
