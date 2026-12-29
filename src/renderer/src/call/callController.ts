import type { CallAsk, DrawnTurn, SharedCall } from "@shared/callShare";
import type { CallEnd, CallLive, CallState } from "@shared/liveVoice";
import { create } from "zustand";
import { fadeDurationMs, READING_MS } from "../app/lastTurnFade";
import { isHeldEntry, shownEntry } from "../app/stack";
import { useShellStore } from "../app/store";
import { setCallLevels } from "../voice/callLevels";
import { readMicAccess, settledMicLine } from "../voice/micAccess";
import { microphone } from "../voice/microphone";
import { CallCapture, CallPlayback } from "./callAudio";
import { turnsAfterRecord, turnsEnded, turnsFromWords, turnsPaced, turnTaken } from "./callTurns";
import { broughtBack, runVoiceMove, shownCardArriving } from "./voiceMove";

/**
 * The window's side of a call with the first mate (docs/live-voice.md): it
 * starts and ends the call, sends the microphone, plays the voice, names
 * the card in front whenever it changes, and runs the voice's moves on its
 * cards. It draws nothing; the call's
 * look reads `useCallStore`, the one place the window keeps a call.
 */

/**
 * Why a call is over without the captain ending it, as the line under the
 * message box says it: a call that was on dropped, or one could not start.
 * Two lines are the card overlay's alone, which opens no Settings and no
 * question of macOS: no live voice model is picked (`no-model`), and macOS
 * has not asked for the microphone yet (`mic-first`).
 */
export type CallProblem =
  | "dropped"
  | "not-started"
  | "unavailable"
  | "busy"
  | "no-model"
  | "mic-first";

const NO_TURNS: readonly DrawnTurn[] = [];

export type CallView = {
  callId: string | null;
  /** `connecting` until the voice answers, the microphone is open and the speakers play. */
  state: CallState | "idle";
  /** When the call came on, on `performance.now()`'s clock: the timer counts from here. */
  liveAt: number | null;
  problem: CallProblem | null;
  /** The call's newest turns, oldest first (./callTurns). */
  turns: readonly DrawnTurn[];
  /** Requests the voice sent to the first mate that have no answer yet. */
  working: number;
  muted: boolean;
  /** The dictation key is held while muted: the microphone is open until it comes up. */
  heldOpen: boolean;
  /**
   * The button the voice got ready on a card, lit while it waits for the
   * captain's yes to its read-back (docs/live-voice.md, "Buttons held for the
   * click").
   */
  armed: { cardId: string; actionId: string } | null;
};

const IDLE: CallView = {
  callId: null,
  state: "idle",
  liveAt: null,
  problem: null,
  turns: NO_TURNS,
  working: 0,
  muted: false,
  heldOpen: false,
  armed: null,
};

export const useCallStore = create<CallView>(() => IDLE);

export const callOn = (call: Pick<CallView, "state">): boolean => call.state !== "idle";

/**
 * The call another page of this program holds, the window's or the card
 * overlay's, as that page tells it (docs/live-voice/one-call-in-every-page.md), or null while none
 * does. This page draws it and asks the holder to act on it.
 */
export const useSharedCall = create<{ call: SharedCall | null }>(() => ({ call: null }));

/** Whether a call is on in this page or another of this program. */
export function anyCallOn(): boolean {
  return callOn(useCallStore.getState()) || useSharedCall.getState().call !== null;
}

/** Whether a call is on in this page or another, for what draws it. */
export function useAnyCallOn(): boolean {
  const here = useCallStore(callOn);
  const elsewhere = useSharedCall((s) => s.call !== null);
  return here || elsewhere;
}

/** Whether the microphone of the call on now is muted, wherever it is held. */
export function callMuted(): boolean {
  return current ? useCallStore.getState().muted : (useSharedCall.getState().call?.muted ?? false);
}

/**
 * The turns of a call that is over, still drawn for a round's reading time:
 * what no request took is on no record, so it dissolves (`leaving`) and goes
 * (docs/live-voice/the-words.md). A recorded turn stays, as its round.
 */
export const useEndedTurns = create<{ turns: readonly DrawnTurn[]; leaving: boolean }>(() => ({
  turns: NO_TURNS,
  leaving: false,
}));
let endedTimer: ReturnType<typeof setTimeout> | undefined;

function dropEndedTurns(): void {
  clearTimeout(endedTimer);
  if (useEndedTurns.getState().turns.length > 0)
    useEndedTurns.setState({ turns: NO_TURNS, leaving: false });
}

function keepEndedTurns(turns: readonly DrawnTurn[]): void {
  dropEndedTurns();
  if (turns.length === 0) return;
  useEndedTurns.setState({ turns: turnsEnded(turns), leaving: false });
  endedTimer = setTimeout(() => {
    useEndedTurns.setState({ leaving: true });
    endedTimer = setTimeout(dropEndedTurns, fadeDurationMs());
  }, READING_MS);
}

/** The call's turns to draw: this page's own call's, those the holder tells, or the last call's while they still show. */
export function useCallTurns(): readonly DrawnTurn[] {
  const own = useCallStore((s) => (callOn(s) ? s.turns : null));
  const shared = useSharedCall((s) => s.call?.turns ?? null);
  const ended = useEndedTurns((s) => s.turns);
  return own ?? shared ?? ended;
}

/**
 * The button the call's voice got ready on this card, or null: the light
 * shows in every page that draws the card, whichever page holds the call.
 */
export function useArmedAction(cardId: string): string | null {
  const own = useCallStore((s) => s.armed);
  const shared = useSharedCall((s) => s.call?.armed ?? null);
  const armed = own ?? shared;
  return armed?.cardId === cardId ? armed.actionId : null;
}

/** Whether what the captain says now goes to the first mate, once the call is on. */
export const microphoneOpen = (call: Pick<CallView, "muted" | "heldOpen">): boolean =>
  !call.muted || call.heldOpen;

/**
 * One press of Call, from its start to its end. Everything it holds is
 * given back by `finish`, and every answer it waits for finds it here, so an
 * answer that comes after the hang-up opens nothing.
 */
type Attempt = {
  /** Lets this window's microphone go (../voice/microphone). */
  releaseMicrophone: () => void;
  id: string | null;
  /** Stops telling the other pages how this call stands. */
  unshare: () => void;
  /** Why it ended, once it has; `hung-up` only when the captain ended it here. */
  over: CallEnd | null;
  /** The first mate's computer sends turns; one that sends none is read from its words alone. */
  sendsTurns: boolean;
  /**
   * On a computer that sends no turns, whose words come next: a recorded
   * spoken round's own (`captain`), its answer's (`first-mate`), or a new
   * exchange's.
   */
  roundsOwn: "captain" | "first-mate" | null;
  /** Follows the voice's sound while its words are still being heard. */
  pacing: ReturnType<typeof setInterval> | undefined;
  capture: CallCapture | null;
  playback: CallPlayback;
  unhear: () => void;
  unfollow: () => void;
};

let current: Attempt | null = null;
/**
 * Settles once the newest start has its answer. The core holds one call at a
 * time, so a call started right after a hang-up waits for the hung-up one's
 * answer, and the first state pushed after a start is always that start's.
 */
let answered: Promise<unknown> = Promise.resolve();

/**
 * The card another page shows in front, while it names one: the card
 * overlay's while it is open, which is the card the person reads then.
 * Undefined while no other page names one.
 */
let namedElsewhere: { cardId: string | null } | undefined;
/** Looks at the card in front again, for the call this page holds. */
let lookAgain: (() => void) | null = null;
/**
 * The main process keeps this page's microphone shut whatever Mute says:
 * on Windows, while a program holds exclusive full screen (`hush`).
 */
let hushed = false;

/**
 * Whether the microphone of the call this page holds carries the captain's words now:
 * never before the call's speakers play, nor while hushed, whatever Mute says.
 */
const microphoneLive = (): boolean => {
  const call = useCallStore.getState();
  return call.state === "live" && !hushed && microphoneOpen(call);
};

/** The card in front, as the composer names it: none while a held entry or no card shows. */
function cardInFront(): string | undefined {
  if (namedElsewhere) return namedElsewhere.cardId ?? undefined;
  const entry = shownEntry(useShellStore.getState());
  return entry && !isHeldEntry(entry) ? (entry.pastCardId ?? entry.id) : undefined;
}

/** How this page's call stands, as the other pages draw it. */
function sharedOf(view: CallView): SharedCall | null {
  if (view.state === "idle") return null;
  return {
    callId: view.callId,
    state: view.state === "live" ? "live" : "connecting",
    liveSince: view.liveAt === null ? null : performance.timeOrigin + view.liveAt,
    muted: view.muted,
    heldOpen: view.heldOpen,
    working: view.working,
    turns: [...view.turns],
    armed: view.armed,
  };
}

function share(call: SharedCall | null): void {
  void window.infinitary.voice.shareCall(call).catch(() => {});
}

/** Tells the other pages how this page's call stands whenever it changes, until it ends. */
function shareWhileOn(): () => void {
  let told = "";
  const tell = (view: CallView) => {
    const call = sharedOf(view);
    const text = JSON.stringify(call);
    if (text === told) return;
    told = text;
    share(call);
  };
  tell(useCallStore.getState());
  return useCallStore.subscribe(tell);
}

/**
 * What another page, or the mute key, asks of the call this page holds. A
 * page that holds no call does nothing with it: the main process sends it to
 * the holder alone. A voice move and a browser hand-off are the exceptions:
 * they come to the page whose cards are in front, holder or not.
 */
function asked(ask: CallAsk): void {
  if (ask.kind === "card" || ask.kind === "card-back") {
    namedElsewhere = ask.kind === "card" ? { cardId: ask.cardId } : undefined;
    lookAgain?.();
    return;
  }
  if (ask.kind === "hush") {
    hushed = ask.on;
    current?.capture?.setOpen(microphoneLive());
    return;
  }
  if (ask.kind === "move" || ask.kind === "browser") {
    // The main process sends these to the page naming its card, or back to the holder
    // once none does: either way these are the cards in front.
    const call = current;
    const over = call
      ? () => call.over !== null || call.id !== ask.callId
      : () => useSharedCall.getState().call?.callId !== ask.callId;
    if (over()) return;
    if (ask.kind === "move") move(over, ask);
    else openHandOff(ask);
    return;
  }
  if (!current) return;
  if (ask.kind === "mute") toggleMute();
  else if (ask.kind === "hold") holdMicrophoneOpen(ask.held);
  else endCall();
}

/** Lets go of this page's microphone, kept for the call another page holds. */
let releaseShared: (() => void) | null = null;

/**
 * A call another page holds uses this computer's microphone, so it takes it
 * from a card here as this page's own call does
 * (docs/live-voice/who-has-the-microphone.md).
 */
function holdForShared(): void {
  if (useSharedCall.getState().call) releaseShared ??= microphone.claim("call");
}

function heardShared(call: SharedCall | null): void {
  useSharedCall.setState({ call });
  holdForShared();
  if (call) return;
  releaseShared?.();
  releaseShared = null;
}

/**
 * This page's part in the one call of this program: it draws a call
 * another page holds and acts on what other pages ask of the call it holds.
 * Started once per page.
 */
export function followSharedCall(): () => void {
  const api = window.infinitary.voice;
  const stopShared = api.onSharedCall((call) => {
    const before = useSharedCall.getState().call;
    if (call) dropEndedTurns();
    else if (before) keepEndedTurns(before.turns);
    heardShared(call);
  });
  // Dictation here can end while the call goes on elsewhere: the call has the microphone next.
  const stopFree = microphone.onFree(holdForShared);
  const stopAsked = api.onCallAsked(asked);
  void api
    .sharedCall()
    .then(heardShared)
    .catch(() => {});
  return () => {
    stopShared();
    stopFree();
    stopAsked();
  };
}

/** Asks the page holding the call another page holds, when this page holds none. */
function askHolder(ask: CallAsk): boolean {
  if (current || useSharedCall.getState().call === null) return false;
  void window.infinitary.voice.askCall(ask).catch(() => {});
  return true;
}

function tellEnd(callId: string): void {
  void window.infinitary.voice.callEnd(callId).catch(() => {});
}

/** The newest moment the record holds, as far as this page knows: what a turn that opens now stands after. */
function recorded(): number {
  const { lastTurn, stripPage } = useShellStore.getState();
  return Math.max(
    0,
    lastTurn?.sentAt ?? 0,
    lastTurn?.previous?.sentAt ?? 0,
    ...(stripPage?.rounds.map((round) => round.at) ?? []),
  );
}

const drawnNow = () => ({ recorded: recorded(), at: Date.now() });

/** How often the voice's words are read against its sound: a few times a word. */
const PACE_MS = 80;

/** Brings the voice's words to where its sound is, and keeps following it until all of it was heard. */
function pace(call: Attempt): void {
  const { turns } = useCallStore.getState();
  const next = turnsPaced(turns, (reply) => call.playback.played(reply));
  if (next !== turns) useCallStore.setState({ turns: next });
  if (!call.playback.speaking) {
    clearInterval(call.pacing);
    call.pacing = undefined;
  } else call.pacing ??= setInterval(() => pace(call), PACE_MS);
}

/** The words of a call whose computer sends no turns. */
function words(call: Attempt, live: Extract<CallLive, { kind: "words" }>): void {
  if (call.sendsTurns) return;
  if (call.roundsOwn === "captain" && live.who === "captain") return;
  if (call.roundsOwn && live.who === "first-mate") {
    call.roundsOwn = "first-mate";
    return;
  }
  call.roundsOwn = null;
  const { turns } = useCallStore.getState();
  useCallStore.setState({ turns: turnsFromWords(turns, live.who, live.text, drawnNow()) });
}

function heard(call: Attempt, live: CallLive): void {
  if (call.id === null) {
    if (live.kind !== "state" || live.state !== "connecting") return;
    call.id = live.callId;
    // Hung up before the core had named the call: it ends as soon as it has a name.
    if (call.over) tellEnd(live.callId);
    else useCallStore.setState({ callId: live.callId });
    return;
  }
  if (call.over || live.callId !== call.id) return;
  if (live.kind === "audio") {
    call.playback.play(live.pcm, live.reply);
    pace(call);
  } else if (live.kind === "cut") {
    pace(call);
    call.playback.cut();
  } else if (live.kind === "turn") {
    const { turns } = useCallStore.getState();
    useCallStore.setState({
      turns: turnTaken(call.sendsTurns ? turns : [], live.turn, drawnNow()),
    });
    call.sendsTurns = true;
    pace(call);
  } else if (live.kind === "working") {
    useCallStore.setState({ working: live.open });
    if (live.open === 0 && call.roundsOwn === "captain") call.roundsOwn = "first-mate";
  } else if (live.kind === "words") words(call, live);
  else if (live.kind === "move") {
    if (!passOn(live)) move(() => call.over !== null, live);
  } else if (live.kind === "armed")
    useCallStore.setState({
      armed: live.cardId && live.actionId ? { cardId: live.cardId, actionId: live.actionId } : null,
    });
  else if (live.kind === "browser") {
    if (!passOn(live)) openHandOff(live);
  } else if (live.kind === "state" && live.state === "ended") finish(call, live.ended ?? "failed");
}

/**
 * While another page names its card to this call, the voice was told that
 * card is in front, so what the voice does there is that page's to run.
 */
function passOn(live: Extract<CallLive, { kind: "move" | "browser" }>): boolean {
  if (!namedElsewhere) return false;
  void window.infinitary.voice.askCall(live).catch(() => {});
  return true;
}

/** A hand-off the voice pressed opens the task's page here, as the button's click does. */
function openHandOff({ browser }: Extract<CallLive, { kind: "browser" }>): void {
  useShellStore.getState().openBrowserView(browser.taskId, {
    cardId: browser.cardId,
    session: browser.session,
    generation: browser.generation,
  });
}

/**
 * Runs a move the voice made on this window's cards and says what it came
 * to, with the card in front once the stage has drawn the move.
 */
function move(over: () => boolean, live: Extract<CallLive, { kind: "move" }>): void {
  // Moves spoken one after another land while the card the last one brought up still
  // draws, which the window's commands refuse; the voice's move waits for it instead.
  // Settings draws no cards: the window returns to them first, and the stage that then
  // mounts reads as a card still arriving, so the same wait covers it.
  const shell = useShellStore.getState();
  if (shell.view !== "home") shell.setView("home");
  const started = Date.now();
  const when = () => {
    if (over()) return;
    if (shownCardArriving() && Date.now() - started < ARRIVAL_WAIT_MS)
      setTimeout(when, TARGET_POLL_MS);
    else void ranMove(over, live);
  };
  when();
}

async function ranMove(
  over: () => boolean,
  live: Extract<CallLive, { kind: "move" }>,
): Promise<void> {
  const api = window.infinitary.voice;
  const named = {
    ...(live.cardId ? { id: live.cardId } : {}),
    ...(live.card ? { title: live.card } : {}),
  };
  const asked = live.section && {
    section: live.section,
    ...(live.words ? { words: live.words } : {}),
  };
  const run = await runVoiceMove(live.move, named, live.value, asked);
  if (over()) return;
  if (!run.ran) {
    void api
      .callMoved(live.callId, live.moveId, { ran: false, refusal: run.refusal })
      .catch(() => {});
    return;
  }
  const from = run.from ? { from: run.from } : {};
  const words = run.words ? { words: run.words } : {};
  let answered = false;
  const answer = () => {
    if (answered || over()) return;
    answered = true;
    const cardId = cardInFront() ?? null;
    const view = run.view ? { view: run.view, ...(run.column ? { column: run.column } : {}) } : {};
    void api
      .callMoved(live.callId, live.moveId, { ran: true, cardId, ...from, ...view, ...words })
      .catch(() => {});
  };
  const { target, leaves, brings } = run;
  if (target !== undefined || leaves !== undefined || brings !== undefined) {
    // A go-to's answer waits for its card to reach the front. A card put aside, brought back
    // from aside by a go-to or brought back with every card moves only once the home saved it
    // and the window read the cards again, so those answers wait for that, up to a limit.
    const landed = () =>
      target !== undefined
        ? cardInFront() === target
        : leaves !== undefined
          ? cardInFront() !== leaves
          : broughtBack(brings ?? []);
    const started = Date.now();
    const check = () => {
      if (landed() || Date.now() - started >= TARGET_WAIT_MS) answer();
      else setTimeout(check, TARGET_POLL_MS);
    };
    check();
    return;
  }
  // A page settles the stage's front entry by the next frame.
  // A window in the background draws no frames, so a short timer answers then.
  requestAnimationFrame(() => requestAnimationFrame(answer));
  setTimeout(answer, MOVE_SETTLE_MS);
}

/** The longest a move's answer waits for the stage to draw it. */
const MOVE_SETTLE_MS = 120;
/** The longest a go-to's, put-aside's or bring-back's answer waits for the cards to move, below the core's own wait. */
const TARGET_WAIT_MS = 2_000;
const TARGET_POLL_MS = 40;
/** The longest a move waits for the card in front to finish drawing before it runs. */
const ARRIVAL_WAIT_MS = 1_500;

/**
 * What the line under the message box says of this end; nothing for the
 * captain's own, nor while no model is picked, since Settings opens instead.
 * `listener-gone` reaches a window only when its connection to the first
 * mate's computer dropped, so it reads as the dropped call it is.
 */
function problemOf(reason: CallEnd, wasLive: boolean): CallProblem | null {
  if (reason === "hung-up" || reason === "no-model") return null;
  if (reason === "unavailable" || reason === "busy") return reason;
  return wasLive ? "dropped" : "not-started";
}

/** Ends the call in this window, whoever ended it: the microphone and the voice stop here and now. */
function finish(call: Attempt, reason: CallEnd): void {
  if (call.over) return;
  call.over = reason;
  call.capture?.stop();
  clearInterval(call.pacing);
  call.playback.stop();
  call.unfollow();
  call.unshare();
  // Unnamed yet, it still listens for its name, to end the call the core is opening.
  if (call.id !== null) call.unhear();
  current = null;
  // A card another page named was for this call: the next call hears it named again.
  namedElsewhere = undefined;
  hushed = false;
  call.releaseMicrophone();
  setCallLevels(null);
  keepEndedTurns(useCallStore.getState().turns);
  useCallStore.setState({
    ...IDLE,
    problem: problemOf(reason, useCallStore.getState().state === "live"),
  });
  share(null);
}

/** Names the card in front to the call whenever it changes. */
function follow(call: Attempt, cardAtStart: string | undefined): void {
  let lastCard = cardAtStart;
  let lastRound = useShellStore.getState().lastTurnSeq;
  const look = () => {
    const card = cardInFront();
    if (card !== lastCard) {
      lastCard = card;
      if (call.id) void window.infinitary.voice.callCard(call.id, card ?? null).catch(() => {});
    }
    const { lastTurnSeq, lastTurn } = useShellStore.getState();
    if (lastTurnSeq === lastRound) return;
    lastRound = lastTurnSeq;
    if (call.sendsTurns) {
      const { turns } = useCallStore.getState();
      const next = turnsAfterRecord(turns, recorded());
      if (next !== turns) useCallStore.setState({ turns: next });
      return;
    }
    // The recorded round holds the exchange so far, and the words heard late are its own.
    call.roundsOwn = lastTurn?.spoken ? "captain" : "first-mate";
    useCallStore.setState({ turns: NO_TURNS });
  };
  const unsubscribe = useShellStore.subscribe(look);
  lookAgain = look;
  call.unfollow = () => {
    unsubscribe();
    if (lookAgain === look) lookAgain = null;
  };
  // A card that came to the front while the call was connecting.
  look();
}

/** Starts a call; answers why it could not start, or null once it is on or was hung up. */
export async function startCall(): Promise<CallEnd | null> {
  if (current || useSharedCall.getState().call !== null) return null;
  const releaseMicrophone = microphone.claim("call");
  if (!releaseMicrophone) {
    // A dictation the person already let go of still waits for the computer's answer.
    useCallStore.setState({ problem: problemOf("failed", false) });
    return "failed";
  }
  const call: Attempt = {
    releaseMicrophone,
    id: null,
    unshare: () => {},
    over: null,
    sendsTurns: false,
    roundsOwn: null,
    pacing: undefined,
    capture: null,
    playback: new CallPlayback(),
    unhear: () => {},
    unfollow: () => {},
  };
  current = call;
  dropEndedTurns();
  useCallStore.setState({ ...IDLE, state: "connecting" });
  call.unshare = shareWhileOn();
  const before = answered;
  const place = (async () => {
    await before;
    if (call.over) return null;
    const api = window.infinitary.voice;
    // Listen before starting: the call's first pushes can arrive before its answer.
    call.unhear = api.onCall((live) => heard(call, live));
    const cardId = cardInFront();
    const started = await api
      .callStart(cardId ? { cardId } : {})
      .catch(() => ({ started: false as const, reason: "failed" as const }));
    return { started, cardId };
  })();
  answered = place;
  const placed = await place;
  if (!placed) return null;
  const { started, cardId } = placed;
  if (!started.started) {
    // The call's own end may arrive before this answer, and is no hang-up.
    const hungUp = call.over === "hung-up";
    call.unhear();
    finish(call, started.reason);
    return hungUp ? null : started.reason;
  }
  if (call.over) {
    call.unhear();
    tellEnd(started.callId);
    return null;
  }
  call.id = started.callId;
  useCallStore.setState({ callId: started.callId });
  follow(call, cardId);
  await openMicrophone(call, started.callId);
  return null;
}

/**
 * Opens the microphone, then the speakers, and says the call is on once the
 * speakers play, so the person hears the voice's first reply. The microphone
 * sends nothing until then, so the voice answers nothing the person could not
 * hear. The speakers open second: opening the microphone can move a
 * headset to its call profile, which reopens its sound.
 */
async function openMicrophone(call: Attempt, callId: string): Promise<void> {
  const api = window.infinitary.voice;
  const capture = new CallCapture((pcm) => {
    void api.callAudio(callId, pcm).catch(() => {});
  }, false);
  call.capture = capture;
  setCallLevels(() => ({
    captain: capture.level,
    firstMate: call.playback.level,
    speaking: call.playback.speaking,
  }));
  try {
    await capture.start();
  } catch {
    if (call.over) return;
    tellEnd(callId);
    finish(call, "failed");
    // The computer keeps the microphone shut: its own line says where to open it.
    const line = settledMicLine(await readMicAccess());
    if (!line || current) return;
    useCallStore.setState({ problem: null });
    useShellStore.setState({ voiceNotice: { kind: "mic", line }, voiceField: null });
    return;
  }
  if (call.over) return;
  const played = await call.playback.open();
  if (call.over) return;
  if (!played) {
    tellEnd(callId);
    finish(call, "failed");
    return;
  }
  useCallStore.setState({ state: "live", liveAt: performance.now() });
  capture.setOpen(microphoneLive());
}

/**
 * Ends the call this page holds, and never one another page holds: the
 * card overlay going ends its own call, never the window's.
 */
export function endOwnCall(): void {
  if (current) endCall();
}

export function endCall(): void {
  if (askHolder({ kind: "end" })) return;
  const call = current;
  if (!call) return;
  if (call.id !== null) tellEnd(call.id);
  finish(call, "hung-up");
}

function setMicrophone(next: Partial<Pick<CallView, "muted" | "heldOpen">>): void {
  if (!current) return;
  useCallStore.setState(next);
  current.capture?.setOpen(microphoneLive());
}

/** Mute, or open the microphone again. It may be pressed while the call connects. */
export function toggleMute(): void {
  if (askHolder({ kind: "mute" })) return;
  setMicrophone({ muted: !useCallStore.getState().muted, heldOpen: false });
}

/** The dictation key held while muted: the microphone is open until it comes up. */
export function holdMicrophoneOpen(held: boolean): void {
  if (askHolder({ kind: "hold", held })) return;
  setMicrophone({ heldOpen: held && useCallStore.getState().muted });
}

/** Puts up the line under the message box for a call that could not start here. */
export function showCallProblem(problem: CallProblem): void {
  useCallStore.setState({ problem });
}

/** Takes the line under the message box down. */
export function dismissCallProblem(): void {
  if (useCallStore.getState().problem) useCallStore.setState({ problem: null });
}
