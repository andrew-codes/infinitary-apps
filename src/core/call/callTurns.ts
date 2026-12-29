import { CALL_TURN_TEXT_MAX, type CallTurn, type CallTurnWord, joinHeard } from "@shared/liveVoice";
import { SAME_TURN_MS } from "./heardTurns";

/**
 * A call's words as open turns (docs/live-voice.md, "Turns"): one turn per
 * exchange, holding the captain's words in order, the requests that took
 * them, the voice's words and one answer, under one key for its whole life.
 * The rule reads typed call events, each timed on the call's own clock, and
 * never the words' meaning: where a turn ends comes from the speech
 * detector, the provider's item ids, the requests and answers, the voice's
 * replies, a typed message, the call's end and the time between them.
 * It draws nothing; every window and phone draws the snapshots it gives.
 */

/**
 * How long the captain stays quiet before their turn takes no more words:
 * long enough for a pause mid-request, short enough that the next request
 * after an answer opens a new bubble.
 */
export const QUIET_TURN_MS = 5_000;

/**
 * How long after the voice's audio ran out of playback a reply counts as
 * over. Providers send speech faster than it plays but not always evenly; a
 * gap shorter than this between two pieces is one reply.
 */
export const REPLY_GAP_MS = 500;

/**
 * How long the captain stays quiet before a reply they spoke over may answer
 * after all: longer than a provider takes to cut its voice (OpenRouter's
 * relay about 1.9 s), since the speech detector turns off at every pause
 * between words. A reply no cut followed by then was most likely heard
 * through the voice's own sound in the microphone.
 */
export const CUT_WAIT_MS = 2_500;

/**
 * A quiet gap longer than the pauses between words (at most 0.64 s in the
 * Dec 19 traces): speech that starts again after it, past a held reply's
 * first second, is the captain's next exchange, so the reply answers the
 * turn before it.
 */
export const RESUME_GAP_MS = 800;

/** The voice's speech is 24 kHz 16-bit mono: bytes a millisecond of playback. */
export const VOICE_BYTES_MS = 48;

/** `speech`: the app's own speech detector heard the captain start (`on`) or stop. */
export type CallTurnEvent = {
  at: number;
} & (
  | { kind: "speech"; on: boolean }
  /**
   * Words the provider heard. With `item`, `text` is the whole of that item
   * so far and replaces what it held; without, it is a piece that follows
   * the last one. `interim` words may still change.
   */
  | { kind: "heard"; text: string; item?: string; interim?: true }
  /** The provider took the captain's turn as `item`, whose words may come later. */
  | { kind: "taken"; item: string }
  /** The voice began a reply, with its first audio or words. */
  | { kind: "reply-start"; reply: string }
  /** Words of the voice's current reply. */
  | { kind: "said"; text: string }
  /** The captain talked over the voice: the reply stops where it was. */
  | { kind: "reply-cut"; reply: string }
  /** The reply's audio finished playing. */
  | { kind: "reply-end"; reply: string }
  /**
   * The voice sent a request (`id`, its work call's) in these words;
   * `replaces` names the message of the request it takes the place of.
   */
  | { kind: "request"; id: string; text: string; replaces?: string }
  /** The request opened message `ask`. */
  | { kind: "asked"; id: string; ask: string }
  /** The request reached no first mate, so nothing took its words. */
  | { kind: "unsent"; id: string }
  /**
   * The first mate answered message `ask` and, with it, every message in
   * `also`; `text` absent when its turn failed. `spoken` says the voice was
   * handed it to say, so its next reply says it.
   */
  | { kind: "answer"; ask: string; text?: string; also: readonly string[]; spoken: boolean }
  /** The voice pressed a move or an answer on the cards. */
  | { kind: "press"; id: string; move: string }
  /** The captain sent a typed message. */
  | { kind: "typed" }
  /** The call ended. */
  | { kind: "end" }
  /** Only time passed. */
  | { kind: "tick" }
);

type Request = CallTurn["requests"][number] & { took: string[] };

type Turn = Omit<CallTurn, "requests"> & {
  requests: Request[];
  /** When the captain last spoke or was heard in it. */
  lastCaptainAt: number;
  /** Closed by the voice's own answer rather than the first mate's. */
  byVoice?: true;
};

type Reply = {
  id: string;
  turn: string;
  at: number;
  speaksAnswer: boolean;
  /** Its audio played out; kept until its first second has passed and, if held, until its hold ends. */
  ended?: true;
  /**
   * The captain spoke inside its first second, or as it started. Held until a
   * cut withdraws it, `CUT_WAIT_MS` of quiet lets it answer, or the captain
   * starts again after more than `RESUME_GAP_MS` of quiet.
   */
  held?: true;
};

const PIECE = "piece-";

export class CallTurns {
  private readonly turns: Turn[] = [];
  /** Which turn holds each provider item, for words written out after their turn moved on. */
  private readonly items = new Map<string, string>();
  private count = 0;
  private pieces = 0;
  private reply: Reply | undefined;
  /**
   * The turn the voice's next reply stands in: the one whose answer it was
   * handed to say (`answer`), or the one it pressed a move or an answer in,
   * whose result it is told and may speak in a reply of its own after the
   * turn closed.
   * Kept until that reply starts or the captain speaks in another turn
   * first: the voice then answers them, and its reply stands in their turn.
   */
  private next: { turn: string; answer: boolean } | undefined;
  private hearing = false;
  /** When the detector last stopped hearing the captain. */
  private quietAt = 0;

  /** `prefix` makes every key unique past the call, as the record keeps them. */
  constructor(private readonly prefix: string) {}

  /** Every turn as it stands, oldest first. */
  get all(): CallTurn[] {
    return this.turns.map(snapshot);
  }

  /** The key of the turn holding request `id`. */
  turnOf(id: string): string | undefined {
    return this.turns.find((turn) => turn.requests.some((request) => request.id === id))?.key;
  }

  /** The next moment time alone changes a turn, on the call's clock. */
  get deadline(): number | undefined {
    const times: number[] = [];
    const open = this.open();
    if (open && !open.hearing) times.push(open.lastCaptainAt + QUIET_TURN_MS);
    const reply = this.reply;
    if (reply?.held && !this.hearing) times.push(this.quietAt + CUT_WAIT_MS);
    if (reply && !reply.held && (reply.ended || this.voiceMayAnswer()))
      times.push(reply.at + SAME_TURN_MS);
    return times.length > 0 ? Math.min(...times) : undefined;
  }

  /** Takes one event and returns each turn it changed, as it now stands. */
  step(event: CallTurnEvent): CallTurn[] {
    const before = new Map(this.turns.map((turn) => [turn.key, JSON.stringify(snapshot(turn))]));
    this.pass(event.at);
    this.take(event);
    return this.turns.map(snapshot).filter((turn) => before.get(turn.key) !== JSON.stringify(turn));
  }

  private take(event: CallTurnEvent): void {
    const at = event.at;
    switch (event.kind) {
      case "speech": {
        this.hearing = event.on;
        const reply = this.reply;
        if (!event.on) this.quietAt = at;
        // The captain went on inside the voice's first second: its reply
        // answers nothing until the provider's cut withdraws it, however
        // late and even once played out, or they have been quiet
        // `CUT_WAIT_MS` with no cut. Speech starting again past that second
        // after more than `RESUME_GAP_MS` of quiet is their next exchange:
        // the reply answers its turn now.
        if (reply && event.on && at - reply.at < SAME_TURN_MS) reply.held = true;
        else if (reply?.held && event.on && at - this.quietAt > RESUME_GAP_MS) {
          delete reply.held;
          this.pass(at);
        }
        if (event.on) {
          const turn = this.captainIn(this.openOrNew(at));
          turn.hearing = true;
          turn.lastCaptainAt = at;
        } else {
          const turn = this.open();
          if (turn) {
            turn.hearing = false;
            turn.lastCaptainAt = at;
          }
        }
        return;
      }
      case "heard":
        this.heard(event.text, at, event.item, event.interim);
        return;
      case "taken": {
        if (this.items.has(event.item)) return;
        const turn = this.captainIn(this.openOrNew(at));
        turn.words.push({ id: event.item, text: "", settled: false, sent: false });
        this.items.set(event.item, turn.key);
        return;
      }
      case "reply-start": {
        const next = this.next;
        const following = next ? this.byKey(next.turn) : undefined;
        delete this.next;
        const turn = following ?? this.openOrNew(at);
        turn.voice = { reply: event.reply, text: "" };
        this.reply = {
          id: event.reply,
          turn: turn.key,
          at,
          speaksAnswer: Boolean(following && next?.answer),
          // A reply begun while the captain is still speaking is held as one
          // they spoke over inside its first second.
          ...(this.hearing ? { held: true as const } : {}),
        };
        return;
      }
      case "said": {
        const turn = this.reply && this.byKey(this.reply.turn);
        // A new response's space before its first words falls away when they open a reply.
        if (turn?.voice?.reply === this.reply?.id && turn?.voice)
          turn.voice.text += turn.voice.text ? event.text : event.text.trimStart();
        return;
      }
      case "reply-cut":
      case "reply-end": {
        const reply = this.reply;
        if (!reply || reply.id !== event.reply) return;
        const turn = this.byKey(reply.turn);
        if (event.kind === "reply-end") {
          if (turn?.voice?.reply === reply.id) turn.voice.ended = "done";
          // A reply shorter than a second, or a held one, stays until `pass`
          // lets it answer or a cut withdraws it.
          if (at - reply.at < SAME_TURN_MS || reply.held) reply.ended = true;
          else {
            delete this.reply;
            if (turn?.voice?.reply === reply.id && this.mayAnswer(reply, turn))
              this.close(turn, "answered", at, true);
          }
          return;
        }
        if (at - reply.at < SAME_TURN_MS || reply.held) {
          this.withdraw(reply);
          return;
        }
        delete this.reply;
        if (turn?.voice?.reply === reply.id) turn.voice.ended = "cut";
        return;
      }
      case "request":
        this.request(event.id, event.text, at, event.replaces);
        return;
      case "asked": {
        const request = this.requestById(event.id);
        if (request) request.ask = event.ask;
        return;
      }
      case "unsent": {
        const turn = this.turns.find((one) => one.requests.some((r) => r.id === event.id));
        if (!turn) return;
        const request = turn.requests.find((r) => r.id === event.id);
        turn.requests = turn.requests.filter((r) => r.id !== event.id);
        for (const word of turn.words) if (request?.took.includes(word.id)) word.sent = false;
        turn.working = working(turn);
        return;
      }
      case "answer":
        this.answer(event.ask, event.also, event.text, event.spoken, at);
        return;
      case "press": {
        const turn = this.target(at);
        this.send(turn);
        turn.presses.push({ id: event.id, move: event.move });
        this.next = { turn: turn.key, answer: false };
        return;
      }
      case "typed": {
        const turn = this.open();
        if (turn) this.close(turn, "typed", at);
        return;
      }
      case "end":
        for (const turn of this.turns) {
          // No provider completes words after the call: what was shown is all it said.
          for (const word of turn.words) word.settled = true;
          if (!turn.closed) this.close(turn, "ended", at);
        }
        delete this.reply;
        delete this.next;
        return;
      case "tick":
        return;
    }
  }

  /** What time alone did up to `at`: the voice's answer of a second uncut, and the captain's quiet. */
  private pass(at: number): void {
    const reply = this.reply;
    if (reply?.held && !this.hearing && at - this.quietAt >= CUT_WAIT_MS) delete reply.held;
    if (reply && !reply.held && at - reply.at >= SAME_TURN_MS) {
      const turn = this.byKey(reply.turn);
      if (turn && this.mayAnswer(reply, turn)) this.close(turn, "answered", at, true);
      if (reply.ended) delete this.reply;
    }
    const open = this.open();
    if (open && !open.hearing && at - open.lastCaptainAt >= QUIET_TURN_MS)
      this.close(open, "quiet", at);
  }

  /**
   * An answer the captain cut or went on inside its first second answered
   * nothing: its words go and the turn goes on taking words. The voice
   * speaking a first mate's answer, or into a closed turn, keeps its words.
   */
  private withdraw(reply: Reply): void {
    delete this.reply;
    const turn = this.byKey(reply.turn);
    if (!turn?.voice || turn.voice.reply !== reply.id) return;
    if (!reply.speaksAnswer && !turn.closed) delete turn.voice;
    else turn.voice.ended ??= "cut";
  }

  /** Whether the current reply, by running a second uncut, answers its turn. */
  private voiceMayAnswer(): boolean {
    const reply = this.reply;
    const turn = reply && this.byKey(reply.turn);
    return Boolean(reply && turn && this.mayAnswer(reply, turn));
  }

  private mayAnswer(reply: Reply, turn: Turn): boolean {
    return !reply.speaksAnswer && !turn.closed && !working(turn);
  }

  private captainIn(turn: Turn): Turn {
    if (this.next?.turn !== turn.key) delete this.next;
    return turn;
  }

  private heard(text: string, at: number, item?: string, interim?: true): void {
    if (item !== undefined) {
      const holder = this.items.get(item);
      const turn = holder ? this.byKey(holder) : undefined;
      const word = turn?.words.find((one) => one.id === item);
      if (turn && word) {
        // Its own words written out or corrected, in the turn that holds the
        // item, even after that turn moved on: never a second copy.
        word.text = text.trim();
        word.settled = !interim;
        if (!turn.closed) turn.lastCaptainAt = at;
        return;
      }
      const open = this.captainIn(this.openOrNew(at));
      open.words.push({ id: item, text: text.trim(), settled: !interim, sent: false });
      this.items.set(item, open.key);
      open.lastCaptainAt = at;
      return;
    }
    const open = this.openOrNew(at);
    const last = open.words.at(-1);
    if (text.trim()) this.captainIn(open);
    if (last?.id.startsWith(PIECE) && !last.sent) last.text = joinHeard(last.text, text);
    else if (!text.trim()) return;
    else
      open.words.push({
        id: `${PIECE}${++this.pieces}`,
        text: text.trimStart(),
        settled: true,
        sent: false,
      });
    open.lastCaptainAt = at;
  }

  /**
   * A request takes every word not yet sent in its turn; one replacing an
   * earlier request takes that one's words too, so the whole stands alone
   * in the turn holding the newest words.
   */
  private request(id: string, text: string, at: number, replaces?: string): void {
    if (this.requestById(id)) return;
    const replaced = replaces
      ? this.turns.find((turn) => turn.requests.some((request) => request.ask === replaces))
      : undefined;
    const turn = replaced && !this.waiting() ? replaced : this.target(at);
    const took = this.send(turn);
    if (replaced && replaces) {
      const old = replaced.requests.find((request) => request.ask === replaces);
      replaced.requests = replaced.requests.filter((request) => request !== old);
      const moving = replaced.words.filter((word) => old?.took.includes(word.id));
      if (replaced !== turn) {
        replaced.words = replaced.words.filter((word) => !moving.includes(word));
        turn.words.unshift(...moving);
        for (const word of moving) this.items.set(word.id, turn.key);
        replaced.working = working(replaced);
      }
      took.unshift(...moving.map((word) => word.id));
    }
    turn.requests.push({ id, text, open: true, took });
    turn.working = true;
  }

  private answer(
    ask: string,
    also: readonly string[],
    text: string | undefined,
    spoken: boolean,
    at: number,
  ): void {
    const asks = new Set([ask, ...also]);
    let saying: Turn | undefined;
    for (const turn of this.turns) {
      const answered = turn.requests.filter(
        (request) => request.open && request.ask && asks.has(request.ask),
      );
      const own = turn.requests.some((request) => request.ask === ask);
      if (answered.length === 0 && !own) continue;
      for (const request of answered) request.open = false;
      if (own) {
        if (text !== undefined) turn.answer = text;
        saying = turn;
      }
      turn.working = working(turn);
      if (!turn.working && !turn.closed) this.close(turn, "answered", at);
      saying ??= turn;
    }
    // The captain already speaks in a newer turn: the voice's next reply
    // answers them, so it stands in theirs.
    const open = this.open();
    const newer = open && open !== saying && (open.hearing || open.words.length > 0);
    if (spoken && saying && !newer) this.next = { turn: saying.key, answer: true };
  }

  /**
   * The turn a request or press belongs to: the one whose words the voice is
   * answering, else the open one; words left in a turn the first mate
   * already answered, or one a typed message or the call's end closed, go
   * on into a turn of their own.
   */
  private target(at: number): Turn {
    const open = this.open();
    const replying = this.replying();
    if (replying && this.unsentIn(replying)) return replying;
    if (open && this.unsentIn(open)) return open;
    const lastClosed = this.turns.findLast((turn) => turn.closed);
    if (lastClosed && this.unsentIn(lastClosed)) {
      if (lastClosed.closed === "quiet" || lastClosed.byVoice) return lastClosed;
      const into = open ?? this.newTurn(at);
      const moving = lastClosed.words.filter((word) => !word.sent);
      lastClosed.words = lastClosed.words.filter((word) => word.sent);
      into.words.unshift(...moving);
      for (const word of moving) if (!word.id.startsWith(PIECE)) this.items.set(word.id, into.key);
      return into;
    }
    return open ?? replying ?? this.newTurn(at);
  }

  /** Whether any turn a request could take words from holds words not yet sent. */
  private waiting(): boolean {
    const lastClosed = this.turns.findLast((turn) => turn.closed);
    return [this.replying(), this.open(), lastClosed].some((turn) => turn && this.unsentIn(turn));
  }

  /** The turn whose words the voice's current reply answers. */
  private replying(): Turn | undefined {
    return this.reply && !this.reply.speaksAnswer ? this.byKey(this.reply.turn) : undefined;
  }

  private unsentIn(turn: Turn): boolean {
    return turn.words.some((word) => !word.sent);
  }

  /** Marks a turn's unsent words sent and names them. */
  private send(turn: Turn): string[] {
    const took: string[] = [];
    for (const word of turn.words)
      if (!word.sent) {
        word.sent = true;
        took.push(word.id);
      }
    return took;
  }

  private close(
    turn: Turn,
    why: NonNullable<CallTurn["closed"]>,
    at: number,
    byVoice = false,
  ): void {
    turn.closed = why;
    turn.hearing = false;
    if (byVoice) turn.byVoice = true;
    // The captain is still speaking: what they say goes on in a turn of its
    // own from now, not once the provider writes it out.
    if (this.hearing && why !== "ended") this.newTurn(at);
  }

  private open(): Turn | undefined {
    return this.turns.find((turn) => !turn.closed);
  }

  private openOrNew(at: number): Turn {
    return this.open() ?? this.newTurn(at);
  }

  private newTurn(at: number): Turn {
    const turn: Turn = {
      key: `${this.prefix}${++this.count}`,
      words: [],
      requests: [],
      presses: [],
      hearing: false,
      working: false,
      lastCaptainAt: at,
    };
    // A turn opened while the detector still hears the captain hears them.
    if (this.hearing) turn.hearing = true;
    this.turns.push(turn);
    return turn;
  }

  private byKey(key: string): Turn | undefined {
    return this.turns.find((turn) => turn.key === key);
  }

  private requestById(id: string): Request | undefined {
    for (const turn of this.turns) {
      const request = turn.requests.find((one) => one.id === id);
      if (request) return request;
    }
    return undefined;
  }
}

function working(turn: Turn): boolean {
  return turn.requests.some((request) => request.open);
}

const cut = (text: string) => text.slice(0, CALL_TURN_TEXT_MAX);

function snapshot(turn: Turn): CallTurn {
  return {
    key: turn.key,
    words: turn.words.map((word): CallTurnWord => ({ ...word, text: cut(word.text) })),
    requests: turn.requests.map(({ id, ask, text, open }) => ({
      id,
      ...(ask ? { ask } : {}),
      text: cut(text),
      open,
    })),
    presses: turn.presses.map((press) => ({ ...press })),
    hearing: turn.hearing,
    working: turn.working,
    ...(turn.voice ? { voice: { ...turn.voice, text: cut(turn.voice.text) } } : {}),
    ...(turn.answer !== undefined ? { answer: cut(turn.answer) } : {}),
    ...(turn.closed ? { closed: turn.closed } : {}),
  };
}

type PlayingReply = {
  id: string;
  playsUntil: number;
  audible?: true;
  /** The reply's last words so far, held ones included. */
  tail?: string;
};

/**
 * Where each of the voice's replies starts and ends, from its audio
 * (docs/live-voice.md, "Turns"): a reply starts with the first audio or
 * words after the last one ended, and ends once its audio has played out,
 * at 24 kHz from its first piece, with `REPLY_GAP_MS` to spare.
 *
 * Words that come after a reply's audio played out, inside that spare, are
 * held: GPT-Realtime sends the next response's first words up to half a
 * second before its audio, which may start after the spare ran out (Dec 20
 * replay, 270 to 490 ms after playout). Audio inside the spare puts them in
 * the reply it continues; the spare running out, or a cut, starts a reply
 * of their own, which audio soon after then joins.
 *
 * A new response's first words get a space when they join a reply whose
 * words end without one: Grok writes "Going to card four." and "No card is
 * titled card four." as two responses, with no space between. Only the
 * response's start decides it, since words inside one response, such as
 * "1." and "5", are joined as they come.
 */
export class ReplyClock {
  private count = 0;
  private current: PlayingReply | undefined;
  private held: string[] = [];
  /** The last words `said` took, with the space it gave them; what the words push sends. */
  words = "";
  /**
   * The reply that played out last, until the next starts: a provider's cut
   * can come after the audio it stops ran out here, and still names it.
   */
  private last: string | undefined;

  constructor(private readonly prefix: string) {}

  /** The reply now playing. */
  get reply(): string | undefined {
    return this.current?.id;
  }

  get deadline(): number | undefined {
    return this.current ? this.current.playsUntil + REPLY_GAP_MS : undefined;
  }

  /** A piece of the voice's audio of `bytes`; the events it starts. */
  audio(at: number, bytes: number): CallTurnEvent[] {
    const events = this.pass(at);
    const started = this.start(at, events);
    this.release(at, events);
    started.playsUntil = Math.max(started.playsUntil, at) + bytes / VOICE_BYTES_MS;
    started.audible = true;
    return events;
  }

  /**
   * Words of the voice, `opens` when they start a new response; a reply
   * whose words come before its audio starts with them.
   */
  said(at: number, piece: string, opens?: boolean): CallTurnEvent[] {
    const events = this.pass(at);
    const current = this.current;
    const text =
      opens && /\S$/.test(current?.tail ?? "") && /^\S/.test(piece) ? ` ${piece}` : piece;
    this.words = text;
    if (current) current.tail = text;
    if (current?.audible && at >= current.playsUntil) {
      this.held.push(text);
      return events;
    }
    this.start(at, events).tail = text;
    events.push({ at, kind: "said", text });
    return events;
  }

  cut(at: number): CallTurnEvent[] {
    const events = this.pass(at);
    if (this.held.length > 0) this.own(at, events);
    const reply = this.current?.id ?? this.last;
    if (reply) events.push({ at, kind: "reply-cut", reply });
    delete this.current;
    delete this.last;
    return events;
  }

  /** A reply whose audio played out by `at` ends. */
  pass(at: number): CallTurnEvent[] {
    const current = this.current;
    if (!current || at < current.playsUntil + REPLY_GAP_MS) return [];
    const events: CallTurnEvent[] = [];
    this.end(at, events);
    if (this.held.length > 0) {
      this.start(at, events);
      this.release(at, events);
    }
    return events;
  }

  /** Held words begin a reply of their own after the one that played out. */
  private own(at: number, events: CallTurnEvent[]): void {
    this.end(at, events);
    this.start(at, events);
    this.release(at, events);
  }

  private end(at: number, events: CallTurnEvent[]): void {
    const current = this.current;
    if (!current) return;
    delete this.current;
    this.last = current.id;
    events.push({ at, kind: "reply-end", reply: current.id });
  }

  private release(at: number, events: CallTurnEvent[]): void {
    for (const text of this.held) events.push({ at, kind: "said", text });
    this.held = [];
  }

  private start(at: number, events: CallTurnEvent[]): PlayingReply {
    if (this.current) return this.current;
    const reply: PlayingReply = { id: `${this.prefix}r${++this.count}`, playsUntil: at };
    this.current = reply;
    delete this.last;
    events.push({ at, kind: "reply-start", reply: reply.id });
    return reply;
  }
}
