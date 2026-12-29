/**
 * Which spoken request the voice's words belong to in the call replay
 * (docs/live-voice.md, "The call replay"), and when they played.
 *
 * A request spoken while the one before it still works
 * (`SpokenRequest.overlap`) gets that one's result while it is open, and a
 * voice says that result before its acknowledgement of the newer request,
 * after it, or in the same answer. The words are sorted a sentence at a
 * time: a sentence belongs to the newest request fully spoken when it began.
 * Beside an overlapped request that is two requests' words, and a sentence
 * waits for the judge (`settle`, `scripts/live-voice/judge.ts`) to say which
 * of the two it answers; code reads no word of it.
 *
 * The voice's audio carries no words, so a request is answered, and its result
 * spoken, only when audio plays for words sorted to it: audio that follows a
 * result may be the next request's acknowledgement instead.
 */

import type { SpokenRequest } from "./calls.ts";
import type { Judge, OwnerVerdict } from "./judge.ts";
import type { RequestRecord } from "./score.ts";

export type Spoken = RequestRecord & { request: SpokenRequest };

/** A piece of the transcript, when it came, and when its audio started playing. */
type Piece = { text: string; at: number; playsAt?: number };

/** A stop that ends a sentence: one followed by a space, a capital or nothing. */
const SENTENCE_END = /[.!?]+["'”’)]*(?=\s|\p{Lu}|$)/u;

/** How long the voice stays quiet before its answer counts as finished. */
export const QUIET_MS = 1_500;

/**
 * How long after a piece of audio the words it carries may come; other words
 * play with the next audio to come. In the saved replay runs a GPT voice's
 * transcript ran up to 1.2 s ahead of its audio and Grok's up to 0.27 s behind
 * it, with more of its audio to follow, while an answer's first words came as
 * little as 0.11 s after the audio of the answer before. So an answer's first
 * words played with that answer's own audio in all but 1 of 2,507 answers; a
 * word plays early or late by up to how far its transcript runs ahead or behind.
 */
export const WITH_AUDIO_MS = 100;

/**
 * Sorts the voice's words to the call's requests, and is the only writer of
 * each request's `quietUntil`, `answeredAt` and `resultSpokenAt`.
 */
export class VoiceWords {
  private readonly records: readonly Spoken[];
  /** The answer under way, a sentence at a time. */
  private answer: Piece[][] = [[]];
  /** The newest piece of audio: when it came and when it starts playing. */
  private audioAt: { at: number; playsAt: number } | undefined;
  /** Sentences spoken over an overlapped request, which wait for `settle`. */
  private readonly waiting: {
    pieces: Piece[];
    earlier: Spoken;
    newer: Spoken;
    answer: string;
  }[] = [];
  /** Every piece placed on a request, which its words and moments are written from. */
  private readonly placed = new Map<Spoken, Piece[]>();

  /** The call's requests, which the replay adds to as each one is spoken. */
  constructor(records: readonly Spoken[]) {
    this.records = records;
  }

  /** A piece of the voice's transcript, as it arrives. */
  add(text: string, at: number): void {
    // A transcript joins the voice's answers with no space between them, as
    // in "on your screen now.Got it" or "the card onGot it", so a capital
    // straight after another word or stop starts the next answer.
    const last = this.answer.flat().at(-1);
    if (last && /\S$/.test(last.text) && /^\p{Lu}/u.test(text)) this.end();
    else if (last && at - last.at > QUIET_MS) this.end();
    const audio = this.audioAt && at - this.audioAt.at <= WITH_AUDIO_MS ? this.audioAt : undefined;
    const piece = (words: string): Piece =>
      audio ? { text: words, at, playsAt: audio.playsAt } : { text: words, at };
    let rest = text;
    for (let stop = SENTENCE_END.exec(rest); stop; stop = SENTENCE_END.exec(rest)) {
      const cut = stop.index + stop[0].length;
      this.answer.at(-1)?.push(piece(rest.slice(0, cut)));
      this.answer.push([]);
      rest = rest.slice(cut);
    }
    if (rest) this.answer.at(-1)?.push(piece(rest));
  }

  /** A piece of the voice's audio, which starts playing at `playsAt` and came at `at`. */
  audio(playsAt: number, at: number): void {
    const newest = this.spokenBy(at).at(-1);
    if (newest) newest.quietUntil ??= playsAt;
    for (const piece of this.answer.flat()) piece.playsAt ??= playsAt;
    this.audioAt = { at, playsAt };
  }

  /**
   * Ends the answer under way, as when the voice is cut off or the call ends.
   * A sentence belongs to the newest request, and beside an overlapped
   * request waits for `settle`. Words whose audio never came were never
   * heard, so they time nothing.
   */
  end(): void {
    const sentences = this.answer.filter((pieces) => pieces.length > 0);
    this.answer = [[]];
    const answer = sentences.map((pieces) => pieces.map((piece) => piece.text).join("")).join(" ");
    for (const pieces of sentences) {
      const { newest, earlier } = this.weigh(pieces);
      if (!newest) continue;
      if (earlier) this.waiting.push({ pieces, earlier, newer: newest, answer });
      else this.place(newest, pieces);
    }
  }

  /**
   * Places each sentence that waits on the judge's word for which of two
   * overlapped requests it answers. A call's words are settled once, when it
   * ends, before they are scored.
   */
  async settle(judge: Judge): Promise<void> {
    const waiting = this.waiting.splice(0);
    const verdicts = (await judge(
      waiting.map(({ pieces, earlier, newer, answer }) => ({
        kind: "owner" as const,
        earlier: {
          say: earlier.say,
          resultCame: earlier.resultAt !== undefined && (pieces[0]?.at ?? 0) >= earlier.resultAt,
        },
        newer: { say: newer.say, ...(newer.request.saidAgain ? { saidAgain: true } : {}) },
        sentence: pieces.map((piece) => piece.text).join(""),
        answer,
      })),
    )) as OwnerVerdict[];
    waiting.forEach(({ pieces, earlier, newer }, at) =>
      this.place(verdicts[at]?.owner === "earlier" ? earlier : newer, pieces),
    );
  }

  /**
   * Puts a sentence's pieces on a request and writes its words and moments
   * again from every piece it holds, since a settled sentence may come before
   * pieces already placed.
   */
  private place(record: Spoken, pieces: Piece[]): void {
    const held = [...(this.placed.get(record) ?? []), ...pieces].toSorted((a, b) => a.at - b.at);
    this.placed.set(record, held);
    record.saidBefore = "";
    record.saidAfter = "";
    record.answeredAt = undefined;
    record.resultSpokenAt = undefined;
    for (const piece of held) {
      const heard = piece.playsAt;
      if (heard !== undefined) record.answeredAt = Math.min(record.answeredAt ?? heard, heard);
      if (record.resultAt !== undefined && piece.at >= record.resultAt) {
        record.saidAfter += piece.text;
        if (heard !== undefined) record.resultSpokenAt = Math.min(record.resultSpokenAt ?? heard, heard);
      } else record.saidBefore += piece.text;
    }
  }

  private spokenBy(at: number): Spoken[] {
    return this.records.filter((record) => record.spokenAt > 0 && record.spokenAt <= at);
  }

  /** The newest request a sentence may belong to and, when it was spoken over, the one before it. */
  private weigh(pieces: Piece[]): { newest?: Spoken; earlier?: Spoken } {
    const spoken = this.spokenBy(pieces[0]?.at ?? 0);
    const newest = spoken.at(-1) ?? this.records[0];
    const before = spoken.at(-2);
    return before?.request.overlap ? { newest, earlier: before } : { newest };
  }
}
