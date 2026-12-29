import { setImmediate as nextTurn } from "node:timers/promises";
import type { MergeQuestionAnswer, MergeQuestionInput } from "../recordReads/protocol";
import type { TaskRecord } from "../storage/taskRecords";
import { TRANSCRIPT_EVENT_KINDS } from "../tasks/crewTranscript";
import { STARTED_RUN_KEY } from "../tasks/taskOrigin";
import type { TaskService } from "../tasks/taskService";
import { standingApprovals } from "./mergeAuthorization";
import type { MergeDirections } from "./mergeDirections";
import { askedHead } from "./mergeIssuerWords";

/** What a start reads ahead with, where the host has it; without either, each change is read in its turn. */
export type MergeReadsAhead = {
  /** The rows the question reads, read in the record's own process (`RecordReader.mergeQuestion`). */
  rowsAhead?(input: MergeQuestionInput): Promise<MergeQuestionAnswer>;
  /** The files the captain's words are read from, read off the main thread (`CrewTranscripts.readAhead`). */
  wordsAhead?(record: TaskRecord): Promise<void>;
};

type Question = { record: TaskRecord; review: string | undefined; head: string };

// Few enough that a slow disk reads each group well inside the record process's wait for one
// answer (`RECORD_READER_TIMEOUTS`), and a search asked meanwhile is answered between two groups.
const QUESTIONS_PER_READ = 8;
// The share of one main thread turn the changes read ahead take before the next turn.
const TURN_MS = 10;

/**
 * The merge question's reads for every approval standing at a start, taken before anything reads
 * the question for all of them at once. After a restart of the computer nothing the question reads
 * is in the system's file cache, and one pass over the approved changes would hold the main thread
 * for each disk read in turn. The record's own process and the file system's threads read them
 * first, then the question is asked for each change over as many turns as that takes, so a change
 * neither of them could read costs its own turn rather than the pass's.
 */
export class MergeQuestionReads {
  private reading: Promise<void> | undefined;
  private over = false;

  constructor(
    private readonly tasks: Pick<TaskService, "listLive" | "readProjection">,
    private readonly question: Pick<MergeDirections, "enabled" | "current" | "ledgerTarget">,
    private readonly ahead: MergeReadsAhead,
  ) {}

  /**
   * The read while it is out, started by the first caller; undefined once it is over, and where
   * the merge use is off or no standing approval asks the question. It never rejects: what it
   * could not read, the pass reads.
   */
  out(): Promise<void> | undefined {
    if (this.over || !this.question.enabled()) return undefined;
    if (!this.reading) {
      const asked = this.asked();
      if (asked.length === 0) {
        this.over = true;
        return undefined;
      }
      this.reading = this.read(asked)
        .catch((caught: unknown) => {
          console.warn("[merge] the approved changes could not be read ahead:", caught);
        })
        .finally(() => {
          this.over = true;
        });
    }
    return this.reading;
  }

  private asked(): Question[] {
    return this.tasks.listLive().flatMap((record) =>
      standingApprovals(record.delivery).flatMap((approval) => {
        const head = askedHead(approval);
        return head ? [{ record, review: approval.review?.id, head }] : [];
      }),
    );
  }

  private async read(asked: readonly Question[]): Promise<void> {
    let rowsAhead = this.ahead.rowsAhead?.bind(this.ahead);
    for (let from = 0; from < asked.length; from += QUESTIONS_PER_READ) {
      const group = asked.slice(from, from + QUESTIONS_PER_READ);
      const rows = rowsAhead?.({
        tasks: group.map(({ record, review }) => {
          const target = this.question.ledgerTarget(record, review);
          return { taskId: record.id, targets: target ? [target] : [] };
        }),
        runKey: STARTED_RUN_KEY,
        kinds: TRANSCRIPT_EVENT_KINDS,
      }).catch((caught: unknown) => {
        console.warn("[merge] the record's process could not read ahead:", caught);
        // Asking again would wait out the same failure once per group.
        rowsAhead = undefined;
      });
      await Promise.all([rows, ...group.map(({ record }) => this.ahead.wordsAhead?.(record))]);
      await this.ask(group);
    }
  }

  private async ask(group: Question[]): Promise<void> {
    const left = [...group];
    while (left.length > 0) {
      await nextTurn();
      const since = performance.now();
      this.tasks.readProjection(() => {
        do {
          const next = left.shift();
          if (next) this.question.current(next.record, next.review, next.head);
        } while (left.length > 0 && performance.now() - since < TURN_MS);
      });
    }
  }
}
