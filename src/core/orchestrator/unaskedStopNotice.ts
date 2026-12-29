import type { FmEvent } from "@shared/events";
import type { UnaskedStop } from "@shared/unaskedStop";
import { commandExcerpt, type JobExit } from "../jobs/jobManager";
import type { JobRow } from "../session/conversationRules";
import { FIRSTMATE_RECIPIENT, type InboxStore } from "../storage/inboxStore";
import type { TaskService } from "../tasks/taskService";
import type { TypedWake, WakeKeyedTask } from "./wakes";

/** The facts the first mate hears after a stop signal nobody asked for (docs/run.md, "A stop nobody asked for"). */
export type UnaskedStopFacts = {
  kind: "unasked-stop";
  signal: string;
  at: string;
  /** How many came within the hour, this one included. */
  count: number;
  /** The run stayed stopped after it, one too many; unsaid once the computer started again, since its login may have started the run. */
  held?: true;
  /** This computer itself started again since, as after its shutdown. */
  computerStarted?: true;
  /** The tasks whose turn it cut; their guidance runs again by itself. */
  turns: WakeKeyedTask[];
  /** It cut the first mate's own turn. */
  ownTurn?: true;
  /** The background jobs it cut; one with no task was the first mate's. */
  jobs: { task?: WakeKeyedTask; command: string }[];
};

/**
 * What an unasked stop cut, and its telling. Made before the inbox recovers:
 * that puts every cut turn's rows back in line, and nothing then says which
 * they were.
 */
export class UnaskedStopNotice {
  private readonly facts: UnaskedStopFacts;
  private readonly cutJobs: ReadonlySet<string>;

  constructor(
    private readonly stop: UnaskedStop,
    from: {
      inbox: Pick<InboxStore, "inFlight">;
      tasks: Pick<TaskService, "listActive" | "get">;
      jobs: readonly JobRow[];
      /** When this computer last started. */
      booted: number;
    },
  ) {
    const computerStarted = stop.stoppedAt < from.booted;
    const named = (record: { id: string; key: string | null; title: string }): WakeKeyedTask => ({
      id: record.id,
      key: record.key ?? record.id,
      title: record.title,
    });
    const cut = from.jobs.filter(
      ({ exit, stoppedAt }) =>
        !exit && stoppedAt !== undefined && stoppedAt >= stop.at && stoppedAt <= stop.stoppedAt,
    );
    this.cutJobs = new Set(cut.map(({ id }) => id));
    this.facts = {
      kind: "unasked-stop",
      signal: stop.signal,
      at: new Date(stop.at).toISOString(),
      count: stop.count,
      ...(stop.held && !computerStarted ? { held: true as const } : {}),
      ...(computerStarted ? { computerStarted: true as const } : {}),
      // A turn on another computer went on without this one.
      turns: from.tasks
        .listActive()
        .filter((record) => !record.deviceId && from.inbox.inFlight(record.id).length > 0)
        .map(named),
      ...(from.inbox.inFlight(FIRSTMATE_RECIPIENT).length > 0 ? { ownTurn: true as const } : {}),
      jobs: cut.map((job) => {
        const task = from.tasks.get(job.ownerId);
        return { ...(task ? { task: named(task) } : {}), command: commandExcerpt(job.command) };
      }),
    };
  }

  /** The job's end as its owner hears it, saying so when this stop cut it. */
  end(exit: JobExit): JobExit {
    return exit.interrupted === "quit" && this.cutJobs.has(exit.jobId)
      ? { ...exit, unasked: true }
      : exit;
  }

  /**
   * The first mate hears it once however many starts read the same record, and
   * Activity with it, except after the computer itself started again: its own
   * shutdown most likely sent that signal, which is nothing to warn a person
   * of. Another program's stop from before that start gets no line either.
   */
  tell(to: {
    wake: (wake: TypedWake) => number | null;
    broadcastEvent: (event: FmEvent) => void;
  }): void {
    if (to.wake({ facts: this.facts, once: `unasked-stop:${this.stop.at}` }) === null) return;
    if (!this.facts.computerStarted)
      to.broadcastEvent({ type: "stop_unasked", held: this.stop.held });
  }
}

/** The most turns and jobs one notice names; the count says how many more. */
const NAMED_MAX = 8;

function listed(all: readonly string[]): string {
  const more = all.length - NAMED_MAX;
  // i18n-exempt: served to the first mate, never shown to a person
  return `${all.slice(0, NAMED_MAX).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

export function unaskedStopWords(facts: UnaskedStopFacts): string {
  // i18n-exempt: served to the first mate, never shown to a person
  const after = facts.held
    ? ", one too many, so Infinitary stayed stopped until someone started it again"
    : facts.computerStarted
      ? ""
      : ", and Infinitary started again by itself";
  const taskWords = (task: WakeKeyedTask) => `${task.key} "${task.title}"`;
  // i18n-exempt: served to the first mate, never shown to a person
  const turns = [
    ...(facts.ownTurn ? ["your own"] : []),
    ...facts.turns.map((task) => taskWords(task)),
  ];
  // i18n-exempt: served to the first mate, never shown to a person
  const jobs = facts.jobs.map(
    ({ task, command }) => `"${command}" (${task ? taskWords(task) : "yours"})`,
  );
  // i18n-exempt: served to the first mate, never shown to a person
  return [
    `[fm-op] A stop signal (${facts.signal}) ended Infinitary on this computer at ${facts.at}, and Infinitary has no record of anyone asking for that stop. It was number ${facts.count} within an hour${after}.`,
    facts.computerStarted
      ? "This computer has started again since, so its own shutdown most likely sent it."
      : "Another program may have sent it, such as a command that stops every process on a port; a log out of this computer reads the same.",
    ...(turns.length > 0
      ? [`It cut these turns, whose guidance runs again by itself: ${listed(turns)}.`]
      : []),
    ...(jobs.length > 0
      ? [
          `It cut these background jobs: ${listed(jobs)}. Each crewmate is told to check its command before running it again; run none of yours again before you check it did not send the signal.`,
        ]
      : []),
    "If you can tell which command sent it, steer its crewmate to stop only its own process. Show the captain no card for this unless it keeps happening.",
  ].join(" ");
}
