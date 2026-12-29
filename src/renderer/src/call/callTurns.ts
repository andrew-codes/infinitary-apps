import { CALL_TURNS_KEPT, type DrawnTurn } from "@shared/callShare";
import { type CallTurn, joinHeard } from "@shared/liveVoice";
import { wordEnds } from "../design/core/wholeWords";

/**
 * A call's turns as a page draws them (docs/live-voice/the-words.md). The
 * first mate's computer owns where a turn starts and ends and what it holds
 * (src/core/call/callTurns.ts); this says what each line of a turn shows,
 * which of the voice's words have been heard, and where a turn stands among
 * the recorded rounds. It draws nothing and keeps nothing.
 */

/**
 * The turns with `turn` as it now stands: its own place kept, or last when it
 * is new. One that closed holding nothing, a sound with no words, is let go:
 * it draws no round and would take one of the few places kept.
 */
export function turnTaken(
  turns: readonly DrawnTurn[],
  turn: CallTurn,
  now: { recorded: number; at: number },
): DrawnTurn[] {
  const held = turns.find((one) => one.turn.key === turn.key);
  if (turn.closed && isEmpty(turn)) return turns.filter((one) => one !== held);
  if (!held)
    return [
      ...turns,
      { turn, after: now.recorded, openedAt: now.at, heard: spokenIn(turn), said: "" },
    ].slice(-CALL_TURNS_KEPT);
  const next: DrawnTurn = {
    ...held,
    turn,
    after: isEmpty(held.turn) ? now.recorded : held.after,
    heard: held.heard || spokenIn(turn),
    said: turn.voice?.reply === held.turn.voice?.reply ? held.said : "",
  };
  return turns.map((one) => (one === held ? next : one));
}

/** The captain spoke in the turn: the app hears them, or the provider took words it has yet to write. */
const spokenIn = (turn: CallTurn): boolean => turn.hearing || turn.words.length > 0;

/** A word the provider wrote nothing for is no word; one it still writes may be. */
const isEmpty = (turn: CallTurn): boolean =>
  turn.words.every((word) => word.settled && !word.text.trim()) &&
  turn.requests.length === 0 &&
  turn.presses.length === 0 &&
  !turn.voice;

/**
 * The turns with a new round recorded. A typed message closes one turn and
 * opens the next in the same moment, and may reach the page after both: a
 * turn that holds nothing yet stands below it.
 */
export function turnsAfterRecord(
  turns: readonly DrawnTurn[],
  recorded: number,
): readonly DrawnTurn[] {
  if (!turns.some((one) => isEmpty(one.turn) && one.after !== recorded)) return turns;
  return turns.map((one) => (isEmpty(one.turn) ? { ...one, after: recorded } : one));
}

/** The turns once their call is over: nothing more is heard, written or said in them. */
export function turnsEnded(turns: readonly DrawnTurn[]): DrawnTurn[] {
  return turns.map((one) => ({
    ...one,
    turn: {
      ...one.turn,
      words: one.turn.words.map((word) => ({ ...word, settled: true })),
      hearing: false,
      closed: one.turn.closed ?? "ended",
      ...(one.turn.voice
        ? {
            voice: {
              ...one.turn.voice,
              ended: one.said === one.turn.voice.text ? ("done" as const) : ("cut" as const),
            },
          }
        : {}),
    },
  }));
}

/** How much of one reply's sound the speakers have played, in seconds, of what came so far. */
export type Played = { seconds: number; queued: number };

/** Scripts written without spaces, whose every character is about a syllable. */
const SYLLABLE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;
/** A brisk voice, so words paced before all their sound came rarely run behind it. */
const LETTER_SECONDS = 1 / 17;
const SYLLABLE_SECONDS = 1 / 6;

const secondsOf = (character: string) =>
  SYLLABLE.test(character) ? SYLLABLE_SECONDS : LETTER_SECONDS;

/**
 * The voice's words whose sound has played: whole words, never fewer than
 * `before`. A provider writes a reply out far ahead of its sound and times no
 * word, so each word stands where its letters fall along the reply: along
 * the sound that came, or, while more may come, along the time a brisk
 * voice takes to say the words when that is longer.
 */
export function wordsPlayed(
  voice: NonNullable<CallTurn["voice"]>,
  played: Played | undefined,
  before: string,
): string {
  const { text, ended } = voice;
  if (!played || played.queued === 0) return ended === "done" ? text : before;
  const done = ended === "done";
  if (done && played.seconds >= played.queued) return text;
  const characters = [...text];
  const spoken = characters.reduce((sum, one) => sum + secondsOf(one), 0);
  const whole = done ? played.queued : Math.max(played.queued, spoken);
  const reached = (played.seconds / whole) * spoken;
  let at = 0;
  let sum = 0;
  for (const one of characters) {
    sum += secondsOf(one);
    // A sum of many small parts lands a hair off the whole.
    if (sum > reached + 1e-6) break;
    at += one.length;
  }
  const ends = wordEnds(text);
  // The last word may still be part way written; a finished sentence is not.
  if (done || /[\s\p{P}]$/u.test(text)) ends.push(text.length);
  const shown = text.slice(0, ends.findLast((end) => end <= at) ?? 0);
  return shown.length < before.length && text.startsWith(before) ? before : shown;
}

/** The turns with each voice line at the words its sound has reached; the same list when none moved. */
export function turnsPaced(
  turns: readonly DrawnTurn[],
  heard: (reply: string) => Played | undefined,
): readonly DrawnTurn[] {
  let moved = false;
  const next = turns.map((one) => {
    const voice = one.turn.voice;
    const said = voice ? wordsPlayed(voice, heard(voice.reply), one.said) : "";
    if (said === one.said) return one;
    moved = true;
    return { ...one, said };
  });
  return moved ? next : turns;
}

/** A run of the captain's words in one ink; `dim` while they may change or no request took them. */
export type TurnPart = { text: string; dim: boolean };

/** Two runs of words the provider wrote as turns of their own, spaced where their script is. */
function joined(before: string, next: string): string {
  if (!before || !next) return before + next;
  const last = [...before].at(-1) ?? "";
  if (
    /\s$/.test(before) ||
    /^\s/.test(next) ||
    (SYLLABLE.test(last) && SYLLABLE.test(next[0] ?? ""))
  )
    return before + next;
  return `${before} ${next}`;
}

/** The captain's words in a turn, and whether more of them are arriving. */
export function turnWords(turn: CallTurn): { parts: TurnPart[]; text: string; arriving: boolean } {
  const parts: TurnPart[] = [];
  const add = (text: string, dim: boolean) => {
    const words = text.trim();
    if (!words) return;
    const last = parts.at(-1);
    const spaced = last ? joined(last.text, words).slice(last.text.length) : words;
    if (last && last.dim === dim) last.text += spaced;
    else parts.push({ text: spaced, dim });
  };
  const sent = turn.words.filter((word) => word.sent && word.text.trim());
  // A press takes words with no request of its own, so the words as heard are all that say them.
  const asked = turn.requests.length > 0 && (turn.presses.length === 0 || sent.length === 0);
  if (asked) for (const request of turn.requests) add(request.text, false);
  else for (const word of sent) add(word.text, !word.settled);
  for (const word of turn.words) if (!word.sent) add(word.text, true);
  return {
    parts,
    text: parts.map((part) => part.text).join(""),
    // The provider may still write a turn's words after it closed.
    arriving:
      (!turn.closed && parts.some((part) => part.dim)) ||
      turn.words.some((word) => !word.settled && !(asked && word.sent)),
  };
}

/** The first mate's line in a turn, by the order the captain approved: its answer, work under way, the voice's own words. */
export type TurnLine =
  | { kind: "answer"; text: string }
  | { kind: "working" }
  | { kind: "said"; text: string; arriving: boolean };

export function turnLine({ turn, said }: DrawnTurn): TurnLine | null {
  const answer = turn.answer?.replace(/\s+/g, " ").trim();
  if (answer) return { kind: "answer", text: answer };
  if (turn.working) return { kind: "working" };
  if (!said.trim() || !turn.voice) return null;
  const arriving =
    turn.voice.ended === undefined || (turn.voice.ended === "done" && said !== turn.voice.text);
  return { kind: "said", text: said.trim(), arriving };
}

/** Whether a turn holds anything to draw: a sound no words came of leaves no row behind. */
export function turnDrawn(one: DrawnTurn): boolean {
  const { turn } = one;
  return (
    turn.hearing ||
    turn.requests.length > 0 ||
    turnWords(turn).parts.length > 0 ||
    turnLine(one) !== null ||
    (one.heard && !turn.closed) ||
    turn.words.some((word) => !word.settled)
  );
}

/** A turn among the recorded rounds: the rounds it holds, oldest first, and the live turn while a page keeps it. */
export type PlacedTurn<R> = { turn: string; parts: R[]; live?: DrawnTurn };
export type Placed<R> = { round: R } | PlacedTurn<R>;

/** A message the captain took back: its id where the page knows it, and its words. */
export type TakenBack = { ask?: string | undefined; text: string };

/**
 * A live turn without the requests the captain took back: what it still asks
 * is all it says and waits for. One with nothing else left stays as it is,
 * and its recorded round says it was reverted.
 */
function withoutTakenBack(one: DrawnTurn, back: readonly TakenBack[]): DrawnTurn {
  const kept = [...one.turn.requests];
  for (const { ask, text } of back) {
    const at = kept.findLastIndex((request) =>
      ask && request.ask ? request.ask === ask : request.text.trim() === text.trim(),
    );
    if (at >= 0) kept.splice(at, 1);
  }
  if (kept.length === 0 || kept.length === one.turn.requests.length) return one;
  const { answer, ...turn } = one.turn;
  const working = kept.some((request) => request.open);
  return {
    ...one,
    // With a request still open, the answer that came is the reverted one's.
    turn: { ...turn, requests: kept, working, ...(answer && !working ? { answer } : {}) },
  };
}

/** The key a turn's one round draws under for its whole life, recorded or not. */
export const turnKey = (turn: string): string => `call:${turn}`;

/**
 * The recorded rounds, oldest first, with each turn as one round among them:
 * a round that belongs to a turn is drawn by the turn, by its own key or by
 * a message one of the turn's requests opened. A live turn stands after
 * every round recorded before it opened.
 */
export function placeTurns<R>(
  rounds: readonly R[],
  live: readonly DrawnTurn[],
  facts: (round: R) => {
    at?: number | undefined;
    turn?: string | undefined;
    ask?: string | undefined;
    takenBack?: TakenBack | undefined;
  },
): Placed<R>[] {
  const placed: Placed<R>[] = [];
  const byTurn = new Map<string, PlacedTurn<R>>();
  const byAsk = new Map<string, string>();
  for (const { turn } of live)
    for (const { ask } of turn.requests) if (ask) byAsk.set(ask, turn.key);
  const place = (turn: string): PlacedTurn<R> => {
    const held = byTurn.get(turn);
    if (held) return held;
    const one = live.find((each) => each.turn.key === turn);
    const entry: PlacedTurn<R> = { turn, parts: [], ...(one ? { live: one } : {}) };
    byTurn.set(turn, entry);
    placed.push(entry);
    return entry;
  };
  const waiting = [...live];
  for (const round of rounds) {
    const { at, turn, ask } = facts(round);
    while (waiting[0] && at !== undefined && waiting[0].after < at)
      place((waiting.shift() as DrawnTurn).turn.key);
    const own = (ask && byAsk.get(ask)) || turn;
    if (own) place(own).parts.push(round);
    else placed.push({ round });
  }
  for (const one of waiting) place(one.turn.key);
  for (const entry of byTurn.values()) {
    const back = entry.parts.flatMap((round) => facts(round).takenBack ?? []);
    if (entry.live && back.length > 0) entry.live = withoutTakenBack(entry.live, back);
  }
  return placed.filter(
    (entry) => "round" in entry || entry.parts.length > 0 || (entry.live && turnDrawn(entry.live)),
  );
}

/**
 * The turns of a call with a first mate's computer that sends none, from
 * the words it hears and says (`call-turns`, src/shared/contract-changes/):
 * one exchange at a time, over once the captain speaks after an answer.
 */
export function turnsFromWords(
  turns: readonly DrawnTurn[],
  who: "captain" | "first-mate",
  text: string,
  now: { recorded: number; at: number },
): DrawnTurn[] {
  const last = turns.at(-1)?.turn;
  const open = last && (who === "first-mate" || !last.voice) ? last : undefined;
  const before = open?.words[0]?.text ?? "";
  const heard = who === "captain" ? joinHeard(before, text).trimStart() : before;
  const said = (open?.voice?.text ?? "") + (who === "captain" ? "" : text);
  const turn: CallTurn = {
    key: open?.key ?? `words-${now.at}-${turns.length}`,
    words: heard ? [{ id: "piece-1", text: heard, settled: true, sent: false }] : [],
    requests: [],
    presses: [],
    hearing: false,
    working: false,
    ...(said ? { voice: { reply: "words", text: said, ended: "done" } } : {}),
  };
  return turnTaken(turns, turn, now).map((one) =>
    one.turn.key === turn.key ? { ...one, said } : one,
  );
}
