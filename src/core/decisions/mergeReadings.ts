import { createHash } from "node:crypto";
import type { DecisionAnswer, DecisionQuestion } from "@shared/decisions";
import type { EventScreenModels } from "./eventScreen";
import {
  type MergeDirection,
  type RadarReading,
  READING_QUESTION_VERSION,
  readingQuestion,
  readingState,
} from "./mergeQuestion";
import { type MergeWords, WORDS_QUESTION_VERSION, wordsQuestion } from "./mergeWords";

/**
 * One question asked of each direction's words alone and kept: `id` names it
 * in the call, and its options are the only readings a kept row may hold.
 */
export type ReadingKind<R extends string> = {
  /** What an answer to `question` is, checked against its options as a kept row is read. */
  readonly reading?: R;
  id: "reading" | "words";
  version: string;
  question(d: Pick<MergeDirection, "id">): DecisionQuestion;
};
export const RADAR_READING: ReadingKind<RadarReading> = {
  id: "reading",
  version: READING_QUESTION_VERSION,
  question: readingQuestion,
};
export const WORDS_READING: ReadingKind<MergeWords> = {
  id: "words",
  version: WORDS_QUESTION_VERSION,
  question: wordsQuestion,
};

const TOLD_VERSION = `${READING_QUESTION_VERSION}+${WORDS_QUESTION_VERSION}`;

/** A direction's kept reading, by the words it read and the reading question's version. */
export type KeptMergeReading = {
  directionId: string;
  wordsSha: string;
  version: string;
  reading: string;
};

export type MergeReadingLedger = {
  mergeReading(
    directionId: string,
    wordsSha: string,
    version: string,
  ): KeptMergeReading | undefined;
  recordMergeReading(
    at: number,
    kept: KeptMergeReading,
    answeredVersion: string,
    model?: string,
  ): void;
  mergeReadingTold(directionId: string, wordsSha: string, version: string): boolean;
  recordMergeReadingTold(
    at: number,
    told: { directionId: string; wordsSha: string; version: string },
  ): void;
};

/**
 * How many times a direction's words are read before a reading is kept. The
 * reading is kept for as long as the words stand, so one stray answer would
 * stay: development scoring showed the low-tier model giving a sweep
 * direction a different reading in about one run in five.
 */
export const READING_VOTES = 3;

/**
 * The reading most answers gave, when it is more than half of the votes
 * asked. With no majority among every vote answered, the words are unclear,
 * which reads as unsure; with a vote missing, failed or abstained, the
 * missing one could have decided, so nothing is kept and a later read asks
 * again. A kept unsure stops every merge under its direction until the words
 * change.
 */
export function majority<R extends string>(
  readings: readonly (R | "unsure")[],
): R | "unsure" | undefined {
  const needed = Math.floor(READING_VOTES / 2) + 1;
  const counts = new Map<R | "unsure", number>();
  for (const reading of readings) counts.set(reading, (counts.get(reading) ?? 0) + 1);
  for (const [reading, count] of counts) if (count >= needed) return reading;
  return readings.length === READING_VOTES ? "unsure" : undefined;
}

/** What a reading depends on: the direction's own words, and nothing of any change. */
export function wordsSha(direction: Pick<MergeDirection, "text">): string {
  return createHash("sha256").update(direction.text).digest("hex").slice(0, 16);
}

/**
 * Each direction's reading under one question (`ReadingKind`), asked once for its words and kept
 * (INF-14691: the captain chose "Read each direction once, when its words are
 * added or change, and keep the reading"). A reading reads only its own
 * direction's words, so the same words always need the same answer: a merge
 * offer reads kept readings with no call, and only a direction added or
 * reworded since, or whose earlier ask failed, is asked. Each is read
 * `READING_VOTES` times and the majority kept. An incomplete read with no
 * majority keeps nothing, so the next offer or change asks again.
 */
export class MergeReadings<R extends string> {
  private readonly asking = new Map<string, Promise<R | "unsure" | undefined>>();
  /**
   * Readings the ledger gave, which never change for the same words: the merge
   * gate reads every direction's on each pass, and a look in the ledger scans
   * every reading ever kept.
   */
  private readonly held = new Map<string, R | "unsure">();
  private readonly options: ReadonlySet<string>;
  constructor(
    private readonly kind: ReadingKind<R>,
    private readonly models: EventScreenModels & { switchMark(): number },
    private readonly ledger: MergeReadingLedger,
    private readonly now: () => number = Date.now,
    /**
     * Told once per direction's words when they are kept as unsure, or when
     * most votes abstained: either way merges under that direction ask, and
     * the person would not know why otherwise. An abstention keeps nothing,
     * so it is asked again at each offer; the ledger's told mark keeps that
     * quiet across restarts.
     */
    private readonly onUnreadable?: (direction: MergeDirection) => void,
  ) {
    this.options = new Set(Object.keys(kind.question({ id: "" }).criteria));
  }

  /**
   * Words most votes abstained on, with the use switch mark at that time. A
   * read ahead skips them until a switch moves, since it runs at every start
   * and knowledge write and the same model would abstain again at three
   * billed calls each; a merge offer still asks.
   */
  private readonly abstained = new Map<string, number>();

  /** The kept reading of each direction that has one. */
  kept(directions: readonly MergeDirection[]): Record<string, R | "unsure"> {
    const readings: Record<string, R | "unsure"> = {};
    for (const d of directions) {
      const sha = wordsSha(d);
      const key = `${d.id}:${sha}`;
      const reading =
        this.held.get(key) ??
        this.option(this.ledger.mergeReading(d.id, sha, this.kind.version)?.reading);
      if (!reading) continue;
      this.held.set(key, reading);
      readings[d.id] = reading;
    }
    return readings;
  }

  /** A row another build wrote with an option this one does not offer is no reading here. */
  private option(value: string | undefined): R | "unsure" | undefined {
    return value !== undefined && this.options.has(value) ? (value as R) : undefined;
  }

  /**
   * Every direction's reading, asking only for those without a kept one;
   * absent where the ask got no answer. Words most votes abstained on read as
   * unsure for this read only and are never kept, so merges under other
   * directions can stand while that direction's merges ask, and a later read
   * asks again. One ask per words at a time: a merge offer and a read ahead of
   * it share the same call.
   */
  async read(
    directions: readonly MergeDirection[],
    signal: AbortSignal,
    taskId?: string,
  ): Promise<Record<string, R | "unsure">> {
    const readings = this.kept(directions);
    const missing = directions.filter((d) => !readings[d.id]);
    const asked = await Promise.all(missing.map((d) => this.ask(d, signal, taskId)));
    missing.forEach((d, i) => {
      const reading = asked[i];
      if (reading) readings[d.id] = reading;
    });
    return readings;
  }

  /**
   * Read one direction ahead of any offer, skipping words most votes just
   * abstained on. An ask an offer started ends at that offer's deadline, so
   * one this shared that gave nothing is asked again with a deadline of its own.
   */
  async readAhead(d: MergeDirection, deadline: () => AbortSignal): Promise<void> {
    const key = `${d.id}:${wordsSha(d)}`;
    if (this.abstained.get(key) === this.models.switchMark()) return;
    for (;;) {
      const shared = this.asking.has(key);
      const readings = await this.read([d], deadline());
      if (readings[d.id] || !shared) return;
    }
  }

  private ask(
    d: MergeDirection,
    signal: AbortSignal,
    taskId: string | undefined,
  ): Promise<R | "unsure" | undefined> {
    const sha = wordsSha(d);
    const key = `${d.id}:${sha}`;
    const running = this.asking.get(key);
    if (running) return running;
    const run = Promise.all(
      Array.from({ length: READING_VOTES }, () =>
        this.models
          .decide(
            { purpose: "merge-reading", ...(taskId ? { taskId } : {}), use: "merge" },
            readingState(d),
            { [this.kind.id]: this.kind.question(d) },
            signal,
          )
          .then((answers) => answers[this.kind.id])
          .catch(() => undefined),
      ),
    )
      .then((answers) => {
        // Only an answer is a vote. An abstention is a model that could not
        // tell, and kept as unsure it would stop every merge under the
        // direction until its words change (INF-15759: Jev's abstentions were
        // kept as unsure for every direction). A reasoning model's own unsure
        // is an answer, since the reading question offers it as an option.
        const given = answers.filter(
          (answer): answer is DecisionAnswer => answer?.outcome === "answered",
        );
        const abstained = answers.filter((answer) => answer?.outcome === "abstained").length;
        const reading = majority(given.map((answer) => answer.value as R));
        if (!reading) {
          if (abstained <= READING_VOTES / 2) return undefined;
          this.abstained.set(key, this.models.switchMark());
          this.tell(d, sha);
          return "unsure";
        }
        this.abstained.delete(key);
        const first = given.find((answer) => answer.value === reading);
        this.ledger.recordMergeReading(
          this.now(),
          { directionId: d.id, wordsSha: sha, version: this.kind.version, reading },
          first?.version ?? this.kind.version,
          first?.source,
        );
        if (reading === "unsure") this.tell(d, sha);
        return reading;
      })
      .catch(() => undefined)
      .finally(() => this.asking.delete(key));
    this.asking.set(key, run);
    return run;
  }

  /** Told under both questions' versions: one line covers a direction neither question could read. */
  private tell(d: MergeDirection, sha: string): void {
    if (this.ledger.mergeReadingTold(d.id, sha, TOLD_VERSION)) return;
    this.ledger.recordMergeReadingTold(this.now(), {
      directionId: d.id,
      wordsSha: sha,
      version: TOLD_VERSION,
    });
    this.onUnreadable?.(d);
  }
}
