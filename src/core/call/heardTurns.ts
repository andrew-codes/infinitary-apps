/**
 * Which of the captain's words a hand-off is about (docs/live-voice.md,
 * "GPT-Live"). GPT-Live marks the moment it needs work and says nothing of
 * what was asked, so the request is read from the transcript of both sides:
 * the captain's newest words up to that moment that no earlier request took.
 * No word is ever in two requests. The same transcript says whether the voice
 * answered words it never marked.
 */

export type Speaker = "captain" | "voice";

type Turn = { who: Speaker; text: string; start: number; end: number; taken: boolean };

type Sentence = { start: number; end: number; ended: boolean };

/**
 * Words of one speaker closer than this are one turn, even with the other's
 * words between them; so a voice answer the captain cuts inside it answered
 * nothing (`callTurns.ts`).
 */
export const SAME_TURN_MS = 1_000;

/** A pause this long ends what the captain was saying, unless the voice invited them to go on. */
export const MID_REQUEST_MS = 2_000;

/**
 * GPT-Live starts a reply to words it takes as finished within this long of
 * their end: in recorded call replays, 95% of its turns after the captain's
 * words started within 800 ms. A short sound it makes later in the captain's
 * pause, such as "Mm.", replies to nothing; it invites them to go on.
 */
const REPLY_MS = 1_000;

/** A voice turn this short, such as "mm-hmm" or "got it", never splits what the captain was saying. */
const LISTENING_WORDS = 3;

/** A sentence's last mark in any script, with any closing quote or bracket after it. */
const SENTENCE_END = /[.!?…。！？؟]["'”’)\]]*$/u;
/** A piece of the voice's words that ends one sentence and goes on into the next. */
const SENTENCE_WITHIN = /[.!?…。！？؟]["'”’)\]]*\s+\S/u;

export class HeardTurns {
  private readonly turns: Turn[] = [];
  private readonly sentences: Sentence[] = [];

  /** A piece of the transcript, at its place on the session's own timeline. */
  add(who: Speaker, text: string, start: number, end: number): void {
    if (who === "voice") this.sentence(text, start, end);
    const last = this.turns.findLast((turn) => turn.who === who);
    if (last && !last.taken && start - last.end < SAME_TURN_MS) {
      last.text += text;
      last.end = Math.max(last.end, end);
      return;
    }
    const turn: Turn = { who, text, start, end, taken: false };
    const after = this.turns.findLastIndex((other) => other.start <= start);
    this.turns.splice(after + 1, 0, turn);
  }

  /** The newest moment on the timeline any words reach. */
  get end(): number {
    return this.turns.reduce((latest, turn) => Math.max(latest, turn.end), 0);
  }

  /**
   * Whether the voice answered what the captain said up to this moment that
   * no request took: with a sentence it began after those words began, still
   * going past this moment. With no such words, any sentence past it counts.
   */
  answered(offset: number): boolean {
    const since = this.request(offset)[0]?.start ?? 0;
    return this.sentences.some((sentence) => sentence.start >= since && sentence.end > offset);
  }

  /** Whether the captain said anything up to this moment that no request has taken. */
  waiting(offset: number): boolean {
    return this.request(offset).length > 0;
  }

  /** The captain's request at this moment, taken so no later one repeats it; nothing when there is none. */
  take(offset: number): string | undefined {
    const turns = this.request(offset);
    for (const turn of turns) turn.taken = true;
    const words = turns.map((turn) => turn.text.trim()).join(" ");
    return words || undefined;
  }

  /**
   * Files a piece of the voice's words under the sentence it belongs to.
   * GPT-Live can pause mid-sentence while the captain speaks and finish it
   * after, as in "Sure, setting … that now.", so the rest of a sentence is
   * never an answer to what was said during the pause. A sentence the captain
   * cut off ends with no mark, so a capital letter begins the next one too.
   */
  private sentence(text: string, start: number, end: number): void {
    const words = text.trim();
    if (!words) return;
    const ended = SENTENCE_END.test(words);
    const last = this.sentences.at(-1);
    if (last && !last.ended && !/^\p{Lu}/u.test(words) && !SENTENCE_WITHIN.test(words)) {
      last.end = Math.max(last.end, end);
      last.ended = ended;
    } else this.sentences.push({ start, end, ended });
  }

  /**
   * The turns a request is made of, oldest first: back from the moment, past
   * what the voice said since, and on through a short voice turn the captain
   * spoke on after or a question they were answering, to the last thing the
   * voice told them. A short turn the voice began as the captain stopped
   * replies to them once they pause past `MID_REQUEST_MS`, as "Sure." replies
   * to "Hang on a second."; one it began later in their pause, as "Mm.",
   * invites them to go on, as a question does, whatever the pause.
   */
  private request(offset: number): Turn[] {
    const found: Turn[] = [];
    // The earliest short voice turn since the captain's words found last.
    let sound: Turn | undefined;
    for (const turn of this.turns.toReversed()) {
      if (turn.start > offset) continue;
      if (turn.who === "captain") {
        if (turn.taken) break;
        const next = found[0];
        const replied = sound !== undefined && sound.start - turn.end < REPLY_MS;
        if (next && replied && next.start - turn.end > MID_REQUEST_MS) break;
        sound = undefined;
        if (turn.text.trim()) found.unshift(turn);
      } else if (found.length > 0 && !asks(turn.text)) {
        if (turn.text.trim().split(/\s+/).length > LISTENING_WORDS) break;
        sound = turn;
      }
    }
    return found;
  }
}

/** Whether the voice asked something, so the captain's next words belong with what they said before. */
function asks(text: string): boolean {
  return /[?？؟]$/.test(text.trim());
}
