import type { saidLine } from "@shared/i18n/said";
import type { PrivacyWait } from "@shared/load";
import { macosAnswerLine, macosAsksLine } from "@shared/macosQuestionWords";
import type { ComputerResourcesView } from "@shared/resources";
import type { TypedWake } from "../orchestrator/wakes";

const WAITING_PREFIX = "macos-wait:";
const CLOSED_PREFIX = "macos-wait-closed:";
const GENERAL_PREFIX = "macos-wait-general:";
const WAKE_PREFIX = "question-ended:";

/** How long a crewmate that heard its program was ended at a question hears of no other end of that program there. */
export const QUESTION_ENDED_AGAIN_MS = 10 * 60_000;

export type QuestionEndedFacts = {
  kind: "question-ended";
  /** The Mac whose app ended the program, as the captain names it. */
  label: string;
  /** A name in `MACOS_QUESTIONS`, or one this build has no words for. */
  question: string;
  /** Empty when macOS named no file. */
  program: string;
};

type Line = ReturnType<typeof saidLine>;
/** A waiting line on a task with no closing line yet. */
type Told = { id: string; taskId: string; computer: string };

/**
 * Says on a task that macOS holds its program, and how that ended
 * (docs/macos-privacy.md, "The task's lines"), for the home and every Mac
 * that runs work. A task has one waiting line at a time, which stands as its
 * Now, and each gets one closing line: macOS's answer, the program's end, or
 * that the answer can no longer be heard. Its once-names are kept in the
 * inbox, so a restart of the home neither repeats a line nor leaves one open.
 *
 * A command that Mac's app ended because nobody was there to answer is always
 * named, also when its wait was never told: the home was out of reach, or
 * another waiting line stood. Its crewmate is woken with why.
 */
export class PrivacyWaitNotices {
  /** By task. */
  private readonly told = new Map<string, Told>();
  private readonly general = new Set<string>();
  /** The ends named since the home started, which a reading carries until macOS has its answer. */
  private readonly ends = new Set<string>();

  constructor(
    private readonly options: {
      open: (taskId: string) => boolean;
      heard: (prefix: string) => readonly string[];
      recordOnce: (once: string) => boolean;
      /** Writes what it is given in one transaction. */
      together: (write: () => void) => void;
      progress: (taskId: string, line: Line, wait: Pick<PrivacyWait, "state" | "question">) => void;
      /** A line on the task that leaves its Now as it is. */
      note: (taskId: string, line: Line) => void;
      activity: (line: Line) => void;
      /** When a wake named so last went to the task's crewmate. */
      wokenAt: (taskId: string, once: string) => number | undefined;
      recordWake: (taskId: string, once: string) => void;
      steer: ((taskId: string, wake: TypedWake) => unknown) | undefined;
    },
  ) {
    const closed = new Set(
      options.heard(CLOSED_PREFIX).map((name) => name.slice(CLOSED_PREFIX.length)),
    );
    for (const name of options.heard(WAITING_PREFIX)) {
      const key = name.slice(WAITING_PREFIX.length);
      const [id, taskId, ...computer] = key.split(":");
      if (!closed.has(key) && id && taskId)
        this.told.set(taskId, { id, taskId, computer: computer.join(":") });
    }
  }

  observe(view: ComputerResourcesView): void {
    if (view.computers.length === 0) return;
    const rows = view.computers.map((row) => ({ ...row, computer: row.computerId ?? "home" }));
    for (const told of [...this.told.values()]) {
      const row = rows.find(({ computer }) => computer === told.computer);
      const wait = row?.load?.privacyWaits?.find(({ id }) => id === told.id);
      // Out of reach, or not read yet since the home started: its question may still stand.
      if (wait ? wait.state === "waiting" : row && row.load?.status !== "fresh") continue;
      this.close(told, row?.label ?? "", wait);
    }
    for (const { computer, label, load } of rows) {
      if (load?.status !== "fresh") continue;
      for (const wait of load.privacyWaits ?? []) {
        const { id, taskId } = wait;
        if (wait.state === "ended" && taskId !== undefined) {
          this.endedUntold({ id, taskId, computer }, label, wait);
          continue;
        }
        if (wait.state !== "waiting") continue;
        if (taskId === undefined || !this.options.open(taskId)) this.say(computer, label, wait);
        else if (!this.told.has(taskId)) this.begin({ id, taskId, computer }, label, wait);
      }
    }
  }

  private begin(told: Told, label: string, wait: PrivacyWait): void {
    this.told.set(told.taskId, told);
    this.options.together(() => {
      if (this.options.recordOnce(WAITING_PREFIX + keyOf(told)))
        this.options.progress(told.taskId, macosAsksLine(label, wait), wait);
    });
  }

  private close(told: Told, label: string, wait: PrivacyWait | undefined): void {
    this.told.delete(told.taskId);
    this.options.together(() => {
      if (!this.options.recordOnce(CLOSED_PREFIX + keyOf(told)) || !this.options.open(told.taskId))
        return;
      this.options.progress(told.taskId, macosAnswerLine(label, wait), {
        state: wait?.state ?? "unheard",
        question: wait?.question ?? "any",
      });
      if (wait?.state === "ended") this.wake(told.taskId, label, wait);
    });
  }

  /** Names an ended command whose wait has no line of its own, under the closing name, so once in all. */
  private endedUntold(told: Told, label: string, wait: PrivacyWait): void {
    const key = keyOf(told);
    if (this.ends.has(key)) return;
    this.ends.add(key);
    this.options.together(() => {
      if (!this.options.recordOnce(CLOSED_PREFIX + key)) return;
      const line = macosAnswerLine(label, wait);
      if (!this.options.open(told.taskId)) {
        this.options.activity(line);
        return;
      }
      this.options.note(told.taskId, line);
      this.wake(told.taskId, label, wait);
    });
  }

  /** A command its crewmate runs again and again is ended each time, and named to it once in ten minutes. */
  private wake(taskId: string, label: string, { question, program }: PrivacyWait): void {
    const once = `${WAKE_PREFIX}${question}:${program}`;
    const last = this.options.wokenAt(taskId, once);
    if (last !== undefined && Date.now() - last < QUESTION_ENDED_AGAIN_MS) return;
    this.options.recordWake(taskId, once);
    const facts: QuestionEndedFacts = { kind: "question-ended", label, question, program };
    this.options.steer?.(taskId, { facts });
  }

  private say(computer: string, label: string, wait: PrivacyWait): void {
    const once = `${GENERAL_PREFIX}${computer}:${wait.id}`;
    if (this.general.has(once)) return;
    this.general.add(once);
    if (this.options.recordOnce(once)) this.options.activity(macosAsksLine(label, wait));
  }
}

/** The computer comes last, since its id is the one part another device chose. */
function keyOf({ id, taskId, computer }: Told): string {
  return `${id}:${taskId}:${computer}`;
}
