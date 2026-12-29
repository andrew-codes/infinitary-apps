import { randomUUID } from "node:crypto";
import type { CardSection } from "@shared/cardSectionName";
import type { Card } from "@shared/cards";
import { cardVersionOf } from "@shared/cardVersion";
import type { FmEvent } from "@shared/events";
import {
  type CallEnd,
  type CallLive,
  type CallMoved,
  type CallOutput,
  type CallSection,
  type CallStarted,
  SECTION_WORDS_CHARS,
  voiceViewSchema,
} from "@shared/liveVoice";
import { cutText } from "@shared/textCut";
import {
  isVoiceCardAct,
  isVoiceMove,
  VOICE_MOVE_REFUSALS,
  type VoiceCardAct,
  type VoiceMove,
} from "@shared/voiceMoves";
import { asTheVoice } from "../askedFromTheCommand";
import { contractChange, listsChange } from "../connection/contractChanges";
import {
  CALL_SETUP,
  CARD_ACT_REFUSALS,
  CARD_REPLIED_RESULT,
  cardActRefusedResult,
  cardArmedResult,
  cardChangedResult,
  cardPressAgainResult,
  cardPressedResult,
  MOVE_UNANSWERED_RESULT,
  MOVING_CALL_SETUP,
  movedResult,
  moveRefusedResult,
  NOT_A_MOVE_RESULT,
  SECTION_CALL_SETUP,
  SECTION_REFUSALS,
  sectionShownResult,
  WORK_FAILED_RESULT,
} from "../prompts/liveVoiceCall";
import { CallBridge, type WorkResult } from "./callBridge";
import { type CallCard, CallCardHandles, callCardsText, weighGoTo } from "./callCards";
import { CallSectionHandles } from "./callSections";
import { type CallTrace, type CallTraces, NO_TRACES } from "./callTrace";
import { type CallTurnEvent, CallTurns, ReplyClock } from "./callTurns";
import { cardNoteOf } from "./cardNote";
import { type LiveVoiceModels, NoVoice, type OpenedVoice } from "./liveVoiceModels";
import {
  unversionedPress,
  type VoiceCardActResult,
  type VoiceCardHost,
  voiceCardAct,
  voiceHoldOf,
} from "./voiceCardActs";
import {
  failureOf,
  type VoiceClosedDetail,
  type VoiceEvents,
  type VoicePressArgs,
  type VoiceUsage,
} from "./voiceSession";

/**
 * A call with the first mate (docs/live-voice.md): the live voice model the
 * person picked talks and listens, knows the card in front, and sends
 * anything the app or the crew must do to the first mate's own turn as a
 * message marked spoken, whose reply it speaks as its own. One call at a
 * time; it belongs to the window that started it, and ends when that window
 * goes. Its audio is only ever in memory.
 */

/** The usage purpose a call's voice tokens land under (docs/usage.md). */
export const LIVE_VOICE_CALL_PURPOSE = "live-voice-call";

/** How long a work request waits for the first mate before the voice says it goes on a card. */
export const WORK_WAIT_MS = 3 * 60_000;

/** How long a move waits for its window to say what it came to. */
export const MOVE_WAIT_MS = 5_000;

/** Who started a call: its pushes go to that one window alone. */
export type CallListener = {
  hear(live: CallLive): void;
  onGone(listener: () => void): void;
  /** It runs the voice's moves on its card stack and answers them (`call-voice-moves`). */
  moves?: boolean;
  viewSwitch?: boolean;
  /** It brings a go-to's card forward by the id the move names (`call-voice-card-ids`). */
  ids?: boolean;
  /** It brings a section of its card into view (`call-voice-sections`); a phone does not. */
  sections?: boolean;
  /** It lights a held button while it waits for the captain's yes, and opens a hand-off's browser (`call-voice-held-presses`). */
  held?: boolean;
  /** It is a phone, whose own tap leaves some buttons to the computer, so its voice leaves them there too. */
  phone?: boolean;
  /** It reads the call's turns and the reply each piece of audio belongs to (`call-turns`). */
  turns?: boolean;
};

const CALL_VOICE_MOVES = contractChange("call-voice-moves");
const CALL_VOICE_VIEW = contractChange("call-voice-view");
const CALL_VOICE_CARD_IDS = contractChange("call-voice-card-ids");
const CALL_VOICE_SECTIONS = contractChange("call-voice-sections");
const CALL_VOICE_HELD_PRESSES = contractChange("call-voice-held-presses");
const CALL_TURNS = contractChange("call-turns");

export function callCapabilities(changes: readonly string[] | null | undefined) {
  return {
    moves: listsChange(changes, CALL_VOICE_MOVES),
    viewSwitch: listsChange(changes, CALL_VOICE_VIEW),
    ids: listsChange(changes, CALL_VOICE_CARD_IDS),
    sections: listsChange(changes, CALL_VOICE_SECTIONS),
    held: listsChange(changes, CALL_VOICE_HELD_PRESSES),
    turns: listsChange(changes, CALL_TURNS),
  };
}

/** What a call asks of the first mate. */
export type CallFirstMate = {
  /**
   * One spoken request as a captain message; `onAsk` names its message as it
   * opens. `replaces` names the message it takes the place of, which the
   * first mate takes back only while it is still the newest.
   */
  converse(turn: {
    text: string;
    visibleCardId?: string;
    spoken: true;
    replaces?: string;
    /** The call's turn the request belongs to (docs/live-voice.md, "Turns"), which its message keeps. */
    callTurn?: string;
    onAsk: (askId: string) => void;
  }): Promise<void>;
  /** The reply to these spoken messages went to the live voice to say: it answers them. */
  spokenOnCall(askIds: readonly string[]): void;
};

export type CallsOptions = {
  voices: Pick<LiveVoiceModels, "open">;
  firstMate: CallFirstMate;
  card(cardId: string): Card | undefined;
  /**
   * The cards a moving call's voice can bring up (`callCards.ts`), as the
   * home's one place reader places them. Absent, the voice is given no cards
   * list and a go-to moves nothing.
   */
  cards?(): readonly CallCard[];
  /** Every event the first mate broadcasts; answers the unsubscribe. */
  onEvent(listener: (event: FmEvent) => void): () => void;
  recordUsage(input: {
    taskId: string;
    accountId?: string;
    model: { provider: string; id: string };
    usage: VoiceUsage;
  }): void;
  /**
   * What the voice does on the card in front (`voiceCardActs.ts`): the card
   * as the stage shows it, its draft and its press. Absent, the voice reads
   * only the card's own fields and answers no card.
   */
  cardActs?: VoiceCardHost;
  workWaitMs?: number;
  moveWaitMs?: number;
  /** Where each call writes its start's trace (`callTrace.ts`); none when absent. */
  traces?: CallTraces;
};

/**
 * A button held for the captain's click that the voice pressed once
 * (docs/live-voice.md, "Buttons held for the click"): the card, its version
 * and the button, and where on the call's own order of events it was armed,
 * its read-back was said and the captain's next words were heard. The press
 * runs only on a confirm once both happened, in that order.
 */
type Arm = {
  cardId: string;
  version: string;
  button: string;
  label: string;
  at: number;
  readBack?: number;
  heard?: number;
};

/** The most taken turns a call remembers, which is far more than one arm's span reaches. */
const TAKEN_KEPT = 64;

type Call = {
  id: string;
  listener: CallListener;
  opened?: OpenedVoice;
  cardId?: string;
  /** The card note the voice was last given, so a revision is told and nothing else twice. */
  note?: string;
  /** Each card's handle on the cards list, for the whole call. */
  handles: CallCardHandles;
  /** Each section's handle in the card notes, for the whole call. */
  sections: CallSectionHandles;
  /** The captain's newest words as the provider wrote them out, which a go-to's own must be among. */
  lastHeard?: string;
  /** The card a go-to asked the voice to look at again before it comes forward. */
  looking?: string;
  /** The cards list the voice was last given, so it is told again only once it changed. */
  cardsList?: string;
  /** Moves sent to the window and not yet answered, each with its wait. */
  moves: Map<string, { move: VoiceMove; timer: NodeJS.Timeout; section?: string }>;
  bridge: CallBridge;
  trace: CallTrace;
  /**
   * The message the voice's newest request opened, while it has no answer:
   * a request finishing it replaces it.
   */
  lastAsk?: string;
  timers: Map<string, NodeJS.Timeout>;
  /** The call's turns (`callTurns.ts`), in memory for the call alone. */
  turns: CallTurns;
  replies: ReplyClock;
  /** When the call started, which the turns' clock counts from. */
  startedAt: number;
  /** The wait for the next moment time alone changes a turn or ends a reply. */
  turnTimer?: NodeJS.Timeout;
  ended: boolean;
  unsubscribe: () => void;
  /** The held press waiting for the captain's yes, if any. */
  arm?: Arm;
  /** The call's own order of events an arm reads: each arm, read-back, heard turn and taken turn moves it on. */
  tick: number;
  /** The captain's turns the provider took, by its item id, at the tick each was taken. */
  taken: Map<string, number>;
};

/**
 * Why a call that opened no session is over. `unavailable` sends the person
 * to Settings, so only a sign-in, key or approval that is not there reads as
 * it; a network, a limit or a provider's fault may pass, and the same call may
 * work again.
 */
function endOf(why: NoVoice["why"]): CallEnd {
  if (typeof why === "string") return why;
  const gone =
    why.outcome === "unreachable" && (why.reason === "sign-in" || why.reason === "no-account");
  return gone ? "unavailable" : "failed";
}

/**
 * Whether the call can hold a press for the captain's yes: its window lights
 * the button, and its voice names the captain's turns, without which a late
 * transcript of an earlier turn could pass for the yes (the captain's answer
 * on the review of INF-15546).
 */
function canArm(call: Call): boolean {
  return call.listener.held === true && call.opened?.namesTurns === true;
}

/** Whether the listener's window brings sections into view, whatever its voice can do. */
const showsSections = (listener: CallListener): boolean =>
  listener.moves === true && listener.sections === true && listener.phone !== true;

type Refusal = Extract<VoiceCardActResult, { refused: string }>;

/** What the voice hears for an act that did not happen: one it mends by pressing again, or one it tells the captain. */
function refusedWords(refusal: Refusal): string {
  return refusal.pressAgain
    ? cardPressAgainResult(refusal.refused)
    : cardActRefusedResult(refusal.refused);
}

export class Calls {
  private call: Call | undefined;

  constructor(private readonly options: CallsOptions) {}

  /** Whether a call is on; the window's microphone permission reads it. */
  get live(): boolean {
    return this.call !== undefined && !this.call.ended;
  }

  async start(input: { cardId?: string }, listener: CallListener): Promise<CallStarted> {
    if (this.call && !this.call.ended) return { started: false, reason: "busy" };
    const id = randomUUID();
    const call: Call = {
      id,
      listener,
      ...(input.cardId ? { cardId: input.cardId } : {}),
      moves: new Map(),
      handles: new CallCardHandles(),
      sections: new CallSectionHandles(),
      bridge: new CallBridge(),
      trace: (this.options.traces ?? NO_TRACES).open(id),
      timers: new Map(),
      turns: new CallTurns(`${id}.`),
      replies: new ReplyClock(`${id}.`),
      startedAt: Date.now(),
      ended: false,
      unsubscribe: () => {},
      tick: 0,
      taken: new Map(),
    };
    this.call = call;
    listener.onGone(() => this.end(call.id, "listener-gone"));
    listener.hear({ kind: "state", callId: call.id, state: "connecting" });
    call.unsubscribe = this.options.onEvent((event) => this.heard(call, event));
    try {
      call.opened = await this.options.voices.open(
        showsSections(listener)
          ? SECTION_CALL_SETUP
          : listener.moves
            ? MOVING_CALL_SETUP
            : CALL_SETUP,
        this.events(call),
      );
    } catch (error) {
      const reason = error instanceof NoVoice ? endOf(error.why) : "failed";
      this.finish(call, reason, { error: failureOf(error) });
      return { started: false, reason };
    }
    if (call.ended) {
      call.opened.session.close();
      return { started: false, reason: "hung-up" };
    }
    call.trace.voice(call.opened.model);
    this.show(call, call.cardId, true);
    listener.hear({ kind: "state", callId: call.id, state: "live" });
    call.trace.live();
    return { started: true, callId: call.id };
  }

  /** A piece of the captain's speech, 16 kHz 16-bit mono as base64. */
  audio(callId: string, pcm: string): void {
    const call = this.current(callId);
    if (!call?.opened) return;
    const piece = Buffer.from(pcm, "base64");
    call.trace.piece(piece);
    call.opened.session.sendAudio(piece);
  }

  /** Where the phone that started the call plays the voice now (`call-output`); only the trace keeps it. */
  output(callId: string, output: CallOutput): void {
    this.current(callId)?.trace.output(output);
  }

  /** The card in front changed, or none is. */
  card(callId: string, cardId: string | undefined): void {
    const call = this.current(callId);
    if (call) this.show(call, cardId);
  }

  /**
   * Some card changed: a revision of the card in front is told to the voice
   * with its version, and a change to the cards list with the new list.
   */
  cardsChanged(): void {
    const call = this.call;
    if (call && !call.ended) this.show(call, call.cardId);
  }

  /**
   * What the window's run of a move came to (`inf:call:moved`): the card in
   * front is told first, then the result, which the voice says.
   */
  moved(callId: string, moveId: string, moved: CallMoved): void {
    const call = this.current(callId);
    const pending = call?.moves.get(moveId);
    if (!call || !pending) return;
    clearTimeout(pending.timer);
    call.moves.delete(moveId);
    if (!moved.ran) {
      call.opened?.session.sendResult(moveId, moveRefusedResult(moved.refusal), true);
      return;
    }
    this.show(call, moved.cardId ?? undefined);
    const title = call.cardId ? this.options.card(call.cardId)?.title : undefined;
    if (pending.section !== undefined) {
      call.opened?.session.sendResult(
        moveId,
        sectionShownResult(pending.section, moved.words),
        true,
      );
      return;
    }
    call.opened?.session.sendResult(
      moveId,
      movedResult(pending.move, title, moved.from, moved.view, moved.column),
      true,
    );
  }

  /**
   * The first mate's answer said before its turn ends (docs/live-voice.md,
   * "Speaking before the turn ends"), beside the newest message its turn
   * read. It takes the reply line's own path, so it answers the same
   * requests and counts the same way; the line at the turn's end then finds
   * them answered and is not spoken again. Whether any request took it.
   */
  say(askId: string, words: string): boolean {
    const call = this.call;
    if (!call || call.ended || !call.opened) return false;
    const open = call.bridge.open;
    this.heard(call, { type: "firstmate_reply", text: words, askId });
    return call.bridge.open < open;
  }

  end(callId: string, reason: CallEnd = "hung-up"): void {
    const call = this.current(callId);
    if (call) this.finish(call, reason);
  }

  private current(callId: string): Call | undefined {
    const call = this.call;
    return call && !call.ended && call.id === callId ? call : undefined;
  }

  /** Ends the call; `detail` is what its session's end said, which only the trace keeps. */
  private finish(call: Call, reason: CallEnd, detail?: VoiceClosedDetail): void {
    if (call.ended) return;
    this.turn(call, [{ at: this.clock(call), kind: "end" }]);
    clearTimeout(call.turnTimer);
    call.ended = true;
    delete call.arm;
    call.unsubscribe();
    for (const timer of call.timers.values()) clearTimeout(timer);
    call.timers.clear();
    for (const { timer } of call.moves.values()) clearTimeout(timer);
    call.moves.clear();
    call.opened?.session.close();
    void call.trace.end(reason, detail);
    call.listener.hear({
      kind: "state",
      callId: call.id,
      state: "ended",
      ended: reason,
    });
  }

  /** A card as the stage shows it, or as the home keeps it on a call that answers no card. */
  private front(cardId: string | undefined): Card | undefined {
    if (!cardId) return undefined;
    return this.options.cardActs?.card(cardId) ?? this.options.card(cardId);
  }

  /** The cards list as the voice reads it now, on a call whose window runs its moves. */
  private cardsList(call: Call): string | undefined {
    const cards = this.options.cards;
    return call.listener.moves && cards ? callCardsText(cards(), call.handles) : undefined;
  }

  /**
   * Gives the voice the card in front when it or its version changed, and
   * the cards list when it changed, or both always at the start.
   */
  private show(call: Call, cardId: string | undefined, always = false): void {
    const acts = this.options.cardActs;
    const list = this.cardsList(call);
    const listChanged = list !== undefined && (always || list !== call.cardsList);
    // The list gives every card its handle, so the note names the card in front's.
    const handle = cardId ? call.handles.has(cardId) : undefined;
    const card = this.front(cardId);
    // A held press waits only on the card and version it was armed on.
    const arm = call.arm;
    if (arm && (cardId !== arm.cardId || !card || cardVersionOf(card) !== arm.version))
      this.disarm(call);
    // A voice that calls no tool presses no handle, so it keeps the short note.
    const sections =
      card && showsSections(call.listener) && !call.opened?.talks
        ? (listed: readonly CardSection[]) => call.sections.of(card, listed)
        : undefined;
    const note = card
      ? acts
        ? cardNoteOf(
            card,
            acts.draft(card.id),
            (actionId) => {
              const action = card.actions.find((one) => one.id === actionId);
              const hold = action
                ? voiceHoldOf(action, acts.holds(card), undefined, call.listener.phone === true)
                : undefined;
              return hold === "yes" && !canArm(call) ? "click" : hold;
            },
            handle,
            sections,
          )
        : cardNoteOf(card, undefined, undefined, handle, sections)
      : undefined;
    if (!always && !listChanged && call.cardId === cardId && call.note === note?.text) return;
    if (cardId) call.cardId = cardId;
    else delete call.cardId;
    if (note) {
      call.note = note.text;
      call.trace.card({ chars: note.chars, sent: note.text.length });
    } else delete call.note;
    if (listChanged) call.cardsList = list;
    call.opened?.session.setCard(note?.text, listChanged ? list : undefined);
  }

  private events(call: Call): VoiceEvents {
    return {
      audio: (pcm) => {
        if (call.ended) return;
        this.turn(call, call.replies.audio(this.clock(call), pcm.length));
        const reply = call.listener.turns ? call.replies.reply : undefined;
        call.listener.hear({
          kind: "audio",
          callId: call.id,
          pcm: pcm.toString("base64"),
          ...(reply ? { reply } : {}),
        });
      },
      cut: () => {
        if (call.ended) return;
        this.turn(call, call.replies.cut(this.clock(call)));
        call.listener.hear({ kind: "cut", callId: call.id });
      },
      heard: (text, item) => {
        call.trace.words("heard", text);
        this.heardWords(call, text, item);
        if (call.ended) return;
        this.turn(call, [{ at: this.clock(call), kind: "heard", text, ...(item ? { item } : {}) }]);
        if (!text.trim()) return;
        call.lastHeard = text;
        call.listener.hear({
          kind: "words",
          callId: call.id,
          who: "captain",
          text,
        });
      },
      // Words still being written out reach turns alone: an older window or
      // phone draws each words push as new words, and `heard` brings the whole.
      hearing: (text, item) => {
        call.trace.hearing(text);
        if (call.ended) return;
        this.turn(call, [{ at: this.clock(call), kind: "heard", text, item, interim: true }]);
      },
      said: (piece, opens) => {
        call.trace.words("said", piece);
        const arm = call.arm;
        if (arm && arm.readBack === undefined && piece.trim()) arm.readBack = ++call.tick;
        if (call.ended) return;
        const at = this.clock(call);
        this.turn(call, call.replies.said(at, piece, opens));
        call.listener.hear({
          kind: "words",
          callId: call.id,
          who: "first-mate",
          text: call.replies.words,
        });
      },
      speaking: (on) => {
        if (!call.ended) this.turn(call, [{ at: this.clock(call), kind: "speech", on }]);
      },
      work: (request) => this.work(call, request),
      press: (press) => this.press(call, press),
      usage: (usage) => {
        if (!call.opened) return;
        this.options.recordUsage({
          taskId: LIVE_VOICE_CALL_PURPOSE,
          ...(call.opened.accountId ? { accountId: call.opened.accountId } : {}),
          model: call.opened.model,
          usage,
        });
      },
      closed: (how, detail) =>
        this.finish(call, how === "failed" ? "failed" : "provider-closed", detail),
      taken: (item) => {
        if (!item) return;
        if (!call.taken.has(item)) {
          call.taken.set(item, ++call.tick);
          const oldest = call.taken.keys().next().value;
          if (call.taken.size > TAKEN_KEPT && oldest !== undefined) call.taken.delete(oldest);
        }
        if (!call.ended) this.turn(call, [{ at: this.clock(call), kind: "taken", item }]);
      },
      provider: (event) => call.trace.provider(event),
      scored: (score) => call.trace.score(score),
      reopened: (why, fromAudioMs) => call.trace.session(why, fromAudioMs),
    };
  }

  /**
   * The voice asked for work: one message to the first mate, marked spoken,
   * with the card in front. A request that finishes the voice's last one,
   * before that one's answer, replaces its message, so the first mate acts on
   * the whole request once (docs/live-voice.md, "The bridge").
   */
  private work(call: Call, request: { id: string; request: string; finishesLast?: true }): void {
    if (call.ended || call.bridge.has(request.id)) return;
    const text = request.request.trim();
    const replaces = request.finishesLast ? call.lastAsk : undefined;
    let askId: string | undefined;
    if (text) {
      const at = this.clock(call);
      this.turn(call, [
        { at, kind: "request", id: request.id, text, ...(replaces ? { replaces } : {}) },
      ]);
      const callTurn = call.turns.turnOf(request.id);
      void this.options.firstMate
        .converse({
          text,
          ...(call.cardId ? { visibleCardId: call.cardId } : {}),
          spoken: true,
          ...(replaces ? { replaces } : {}),
          ...(callTurn ? { callTurn } : {}),
          onAsk: (id) => {
            askId = id;
          },
        })
        .catch(() => this.failed(call, call.bridge.unsent(request.id)));
      this.turn(call, [
        askId
          ? { at, kind: "asked", id: request.id, ask: askId }
          : { at, kind: "unsent", id: request.id },
      ]);
    }
    if (askId) call.lastAsk = askId;
    else delete call.lastAsk;
    call.bridge.requested(request.id, askId);
    if (!askId) {
      // Nothing reached the first mate, so nothing will answer it.
      this.send(call, call.bridge.unsent(request.id));
      return;
    }
    call.timers.set(
      request.id,
      setTimeout(
        () => this.send(call, call.bridge.slow(request.id)),
        this.options.workWaitMs ?? WORK_WAIT_MS,
      ),
    );
    this.working(call);
  }

  /**
   * The voice pressed a move: the window holding the call runs it, with no
   * first mate turn. Anything that is not a move on the card stack, or a
   * window that runs none, moves nothing and the voice hears so.
   */
  private press(call: Call, press: { id: string; move: string } & VoicePressArgs): void {
    if (call.ended || call.moves.has(press.id)) return;
    // A press opens no message, so the voice's newest request has none a
    // flagged request could finish: words after "Show me the next" pressed
    // as a move would otherwise take back an earlier, unanswered request.
    delete call.lastAsk;
    const session = call.opened?.session;
    if (call.listener.moves && isVoiceCardAct(press.move))
      this.turn(call, [{ at: this.clock(call), kind: "press", id: press.id, move: press.move }]);
    if (call.listener.moves && press.move === "card.confirm") {
      this.confirm(call, press.id, press);
      return;
    }
    // Any other press drops a held press that waited for the captain's yes.
    this.disarm(call);
    if (call.listener.moves && isVoiceCardAct(press.move) && press.move !== "card.confirm") {
      this.answer(call, press.id, press.move, press);
      return;
    }
    if (press.move === "cards.view" && (!call.listener.viewSwitch || call.listener.phone)) {
      session?.sendResult(press.id, moveRefusedResult(VOICE_MOVE_REFUSALS.noViewSwitch), true);
      return;
    }
    if (!call.listener.moves || !isVoiceMove(press.move)) {
      session?.sendResult(press.id, NOT_A_MOVE_RESULT, true);
      return;
    }
    const move = press.move;
    // A go-to names a card by its handle on the cards list; the window or
    // phone gets that card's id and exact title, never the voice's words.
    let goTo: { id: string; title: string } | undefined;
    if (move === "cards.go-to") {
      const run = weighGoTo(this.options.cards?.() ?? [], call.handles, press, {
        heard: call.lastHeard,
        looking: call.looking,
      });
      delete call.looking;
      if ("looking" in run && run.looking) call.looking = run.looking;
      if ("refused" in run) {
        session?.sendResult(press.id, run.refused, true);
        return;
      }
      goTo = run.card;
    }
    // A section is named by its handle, and only on the version of the card the voice was told of.
    let section: CallSection | undefined;
    if (move === "cards.show-section") {
      const front = this.front(call.cardId);
      const named = showsSections(call.listener)
        ? call.sections.section(press.section ?? "", front)
        : { refused: SECTION_REFUSALS.noSections };
      if ("refused" in named || !front) {
        const why = "refused" in named ? named.refused : SECTION_REFUSALS.otherCard;
        session?.sendResult(press.id, moveRefusedResult(why), true);
        return;
      }
      const version = cardVersionOf(front);
      section = { cardId: front.id, ...(version ? { version } : {}), ...named.section };
    }
    const words = section ? cutText((press.words ?? "").trim(), SECTION_WORDS_CHARS) : "";
    const value = move === "cards.view" ? voiceViewSchema.safeParse(press.value).data : undefined;
    if (move === "cards.view" && !value) {
      session?.sendResult(press.id, moveRefusedResult(VOICE_MOVE_REFUSALS.sayWhichView), true);
      return;
    }
    this.turn(call, [{ at: this.clock(call), kind: "press", id: press.id, move }]);
    call.moves.set(press.id, {
      move,
      ...(section ? { section: section.name } : {}),
      timer: setTimeout(() => {
        if (!call.moves.delete(press.id) || call.ended) return;
        call.opened?.session.sendResult(press.id, MOVE_UNANSWERED_RESULT, true);
      }, this.options.moveWaitMs ?? MOVE_WAIT_MS),
    });
    call.listener.hear({
      kind: "move",
      callId: call.id,
      moveId: press.id,
      move,
      ...(value ? { value } : {}),
      // A window or phone without `call-voice-card-ids` matches title words,
      // which the exact title fits best.
      ...(goTo
        ? { card: goTo.title.slice(0, 200), ...(call.listener.ids ? { cardId: goTo.id } : {}) }
        : {}),
      ...(section ? { section } : {}),
      ...(words ? { words } : {}),
    });
  }

  /**
   * The voice answered the card in front (docs/live-voice.md, "Answering the
   * card in front"): run at once on the home, marked as the voice's, with no
   * first mate turn. The card note goes again with what changed before the
   * voice hears the result.
   */
  private answer(
    call: Call,
    id: string,
    act: Exclude<VoiceCardAct, "card.confirm">,
    args: VoicePressArgs,
  ): void {
    const acts = this.options.cardActs;
    if (!acts) {
      call.opened?.session.sendResult(
        id,
        cardActRefusedResult(CARD_ACT_REFUSALS.noAnswering),
        true,
      );
      return;
    }
    const result = asTheVoice(() =>
      voiceCardAct(acts, call.cardId, act, args, false, call.listener.phone === true),
    );
    if (call.ended) return;
    if ("armed" in result) {
      this.arm(call, id, result.armed);
      return;
    }
    this.answered(call, id, result);
  }

  /** The card note again with what changed, then the act's result, which the voice says. */
  private answered(
    call: Call,
    id: string,
    result: Exclude<VoiceCardActResult, { armed: unknown }>,
  ): void {
    this.show(call, call.cardId);
    // A phone shows no task's browser; the saved sign-in it may press needs none.
    if (
      "pressed" in result &&
      !call.listener.phone &&
      result.effect?.target === "browser" &&
      result.effect.browser
    )
      call.listener.hear({ kind: "browser", callId: call.id, browser: result.effect.browser });
    const words =
      "refused" in result
        ? refusedWords(result)
        : "changed" in result
          ? cardChangedResult(result.changed)
          : "pressed" in result
            ? cardPressedResult(result.pressed)
            : CARD_REPLIED_RESULT;
    call.opened?.session.sendResult(id, words, true);
  }

  /**
   * The voice pressed a button held for the captain's click (docs/live-voice.md,
   * "Buttons held for the click"): nothing runs yet. The call keeps the card,
   * its version and the button, the window holding the call lights it, and
   * the voice hears to read it back and wait for the captain's yes. A window
   * that cannot light it, or a voice that names no turns, leaves the button
   * to the click (`canArm`).
   */
  private arm(call: Call, id: string, armed: { button: string; label: string }): void {
    const cardId = call.cardId;
    const card = cardId ? this.options.cardActs?.card(cardId) : undefined;
    const version = card ? cardVersionOf(card) : undefined;
    if (!canArm(call) || !cardId || !card || version === undefined) {
      call.opened?.session.sendResult(
        id,
        cardActRefusedResult(CARD_ACT_REFUSALS.clickOnly(armed.label)),
        true,
      );
      return;
    }
    call.arm = { cardId, version, button: armed.button, label: armed.label, at: ++call.tick };
    call.listener.hear({ kind: "armed", callId: call.id, cardId, actionId: armed.button });
    call.opened?.session.sendResult(id, cardArmedResult(armed.label, card.title), true);
  }

  /** Drops the held press waiting for a yes, and puts out its light. */
  private disarm(call: Call): void {
    if (!call.arm) return;
    delete call.arm;
    if (!call.ended) call.listener.hear({ kind: "armed", callId: call.id, cardId: null });
  }

  /**
   * The captain's words, as the provider heard them: the first after an armed
   * press's read-back counts as their answer to it. A turn the provider took
   * at or before the read-back is one said before it, whose words were only
   * written out late, so it never counts.
   */
  private heardWords(call: Call, text: string, item: string | undefined): void {
    const arm = call.arm;
    if (!arm || arm.readBack === undefined || arm.heard !== undefined || !text.trim()) return;
    const taken = item === undefined ? undefined : call.taken.get(item);
    if (taken !== undefined && taken <= arm.readBack) return;
    arm.heard = ++call.tick;
  }

  /**
   * The voice confirmed the held press it armed (docs/live-voice.md, "Buttons
   * held for the click"). It runs only for the same card, version and button,
   * once the voice's read-back was said and the captain spoke after it; the
   * voice judged that what they said was yes. A confirm uses up the arm
   * whether or not it runs.
   */
  private confirm(call: Call, id: string, args: VoicePressArgs): void {
    const arm = call.arm;
    this.disarm(call);
    const acts = this.options.cardActs;
    const refusal = this.confirmRefusal(call, args, arm);
    if (refusal || !acts || !arm) {
      call.opened?.session.sendResult(
        id,
        refusedWords(refusal ?? { refused: CARD_ACT_REFUSALS.notArmed }),
        true,
      );
      return;
    }
    const result = asTheVoice(() =>
      voiceCardAct(
        acts,
        arm.cardId,
        "card.press",
        { button: arm.button, version: arm.version },
        true,
        call.listener.phone === true,
      ),
    );
    if (call.ended) return;
    // A confirmed press never arms again: the core path runs or refuses it.
    this.answered(
      call,
      id,
      "armed" in result ? { refused: CARD_ACT_REFUSALS.clickOnly(arm.label) } : result,
    );
  }

  /** Why a confirm of the held press `arm` cannot run, checked in this order; none when it can. */
  private confirmRefusal(
    call: Call,
    args: VoicePressArgs,
    arm: Arm | undefined,
  ): Refusal | undefined {
    const acts = this.options.cardActs;
    if (!acts) return { refused: CARD_ACT_REFUSALS.noAnswering };
    if (!arm) return { refused: CARD_ACT_REFUSALS.notArmed };
    const card = acts.card(arm.cardId);
    if (call.cardId !== arm.cardId || !card || cardVersionOf(card) !== arm.version)
      return { refused: CARD_ACT_REFUSALS.changed };
    if (!args.version?.trim()) return unversionedPress(card);
    if (args.version !== arm.version) return { refused: CARD_ACT_REFUSALS.changed };
    const asked = (args.button ?? "").trim();
    if (asked !== arm.button && asked.toLowerCase() !== arm.label.toLowerCase())
      return { refused: CARD_ACT_REFUSALS.otherButton };
    if (arm.readBack === undefined) return { refused: CARD_ACT_REFUSALS.noReadBack };
    if (arm.heard === undefined) return { refused: CARD_ACT_REFUSALS.notHeard };
    return undefined;
  }

  private heard(call: Call, event: FmEvent): void {
    if (call.ended) return;
    if (event.type === "user_turn") {
      if (event.askId) call.bridge.opened(event.askId);
      if (!event.spoken) this.turn(call, [{ at: this.clock(call), kind: "typed" }]);
    } else if (event.type === "firstmate_reply" && event.askId && event.interrupted) {
      this.failed(call, call.bridge.replied(event.askId, WORK_FAILED_RESULT));
    } else if (event.type === "firstmate_reply" && event.askId && !event.withdrawn) {
      // An answered request is no longer under way, so nothing said after its
      // answer finishes it: real voices flagged a new request as finishing an
      // answered one, which would take that one back and undo what it did.
      if (event.askId === call.lastAsk) delete call.lastAsk;
      const text = event.words ?? event.text;
      const results = call.bridge.replied(event.askId, text);
      const answered = this.send(call, results);
      this.turn(call, [
        {
          at: this.clock(call),
          kind: "answer",
          ask: event.askId,
          text,
          also: answered,
          spoken: results.some((result) => result.speak),
        },
      ]);
      if (answered.length > 0) this.options.firstMate.spokenOnCall(answered);
    } else if (event.type === "turn_failed" && event.taskId === "firstmate")
      this.failed(call, call.bridge.failed());
  }

  /** Requests that failed: the voice hears so, and their turns stop working with no answer. */
  private failed(call: Call, results: WorkResult[]): void {
    const asks = this.send(call, results);
    const newest = asks.at(-1);
    if (newest)
      this.turn(call, [
        {
          at: this.clock(call),
          kind: "answer",
          ask: newest,
          also: asks,
          spoken: results.some((r) => r.speak),
        },
      ]);
  }

  /** Milliseconds since the call started: the turns' clock. */
  private clock(call: Call): number {
    return Date.now() - call.startedAt;
  }

  /**
   * Feeds the call's turns and sends each turn that changed to a listener
   * that reads them; then waits for the next moment time alone changes one.
   */
  private turn(call: Call, events: readonly CallTurnEvent[]): void {
    if (call.ended) return;
    for (const event of events)
      for (const turn of call.turns.step(event))
        if (call.listener.turns) call.listener.hear({ kind: "turn", callId: call.id, turn });
    clearTimeout(call.turnTimer);
    const times = [call.turns.deadline, call.replies.deadline].filter(
      (time): time is number => time !== undefined,
    );
    if (times.length === 0) return;
    const wait = Math.max(0, Math.min(...times) - this.clock(call));
    call.turnTimer = setTimeout(() => {
      const at = this.clock(call);
      this.turn(call, [...call.replies.pass(at), { at, kind: "tick" }]);
    }, wait);
  }

  /** Hands results to the live session; answers the messages of those it took. */
  private send(call: Call, results: WorkResult[]): string[] {
    const session = call.opened?.session;
    if (call.ended || results.length === 0) return [];
    const taken: string[] = [];
    for (const result of results) {
      clearTimeout(call.timers.get(result.id));
      call.timers.delete(result.id);
      if (!session) continue;
      session.sendResult(result.id, result.result, result.speak);
      if (result.askId) taken.push(result.askId);
    }
    this.working(call);
    return taken;
  }

  private working(call: Call): void {
    call.listener.hear({
      kind: "working",
      callId: call.id,
      open: call.bridge.open,
    });
  }
}
