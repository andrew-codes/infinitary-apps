import type { ApprovalCase, EvalTask } from "./approvalHandoff.ts";

/**
 * Real past waits, frozen from the task record as the first mate could have read them at one
 * moment (the captain: "how can we treat that task as not progressing, and let first mate figure
 * out this solution by itself, especially during heartbeat?"). Names, dates and project content are
 * translated; the order of events, the intervals between them and which fact each reader could
 * reach are the record's. `source` is where a case came from and never reaches the model.
 */
export type Answer = "move" | "ask" | "wait";

export type StallTask = Pick<EvalTask, "title" | "status" | "parent" | "availableOwner" | "goal" | "userWords"> & {
  blockedBy?: string[];
};

/**
 * `at` is in minutes from the beat, so it is negative; events apply in the order they are written.
 * `worked` is how many minutes the turn behind a report ran, 20 when a case does not say.
 */
export type StallEvent = { at: number } & (
  | { report: string; text: string; worked?: number; wait?: { owner: string; end?: string; observation: string; outside?: true } }
  | { steer: string; text: string; by: "captain" | "firstmate" }
  /** `until` is in minutes from the beat, so a positive number is a hold still running. */
  | { hold: string; until: number; reason: string }
  | { stop: string }
  /** A start the app tried and could not make. */
  | { failed: string; reason: string }
  /** Its crewmate is at work from here on. */
  | { run: string }
  /** The project's newest batch formed now without these approved changes, in line this many minutes before. */
  | { batch: string[]; inLineFor: number }
  | { close: string; as: "merged" | "answered" }
  /** `on` makes it that task's own card, shown by its crewmate. */
  | { card: string; on?: string; title: string; body: string; actions: { id: string; label: string }[]; chose?: string }
);

/** A computer work can run on, in reach and taking new work. `line` is its waiting runs, longest first. */
export type StallComputer = {
  name: string;
  running?: number;
  /** `others` runs stand ahead of this task's own; every one joined this many minutes before the beat. */
  line?: { task: string; others: number; waited: number };
};

/**
 * What the app holds beside the tasks when the case's record names it, in minutes from the beat.
 */
export type StallHeld = {
  batch?: {
    /** When the newest batch formed, whether or not it is still open. */
    formed?: number;
    /** The open batch: its changes of this case, how many of others, and since when its checks hold it. */
    open?: { members?: string[]; others?: number; heldSince?: number };
    /** A change waiting for a batch, and when it joined the line. */
    line?: { task: string; joined: number };
    pausedSince?: number;
  };
  /** A check of a task's change that its CI has not started. */
  queuedCheck?: { task: string; name: string; since: number };
  /** The case's tasks that are releases or promotions. */
  operations?: string[];
};

export type StallCase = {
  id: string;
  source: string;
  group: "stall" | "right-wait" | "parked" | "open-case";
  /** The beat's moment. */
  now: string;
  /** How long before the beat its tasks were filed and the captain's message was sent. */
  filedDaysAgo: number;
  /** The accounts' line the first mate's context carried, in the app's words. */
  quota: string;
  /** What the app's own usage reading answers when the first mate reads it. */
  usage?: { account: string; provider: string; percentRemaining: number; resetsAt: string; credits?: string }[];
  /** The computers its record names, the first mate's own first; one with an empty line when it names none. */
  computers?: StallComputer[];
  held?: StallHeld;
  directions?: ApprovalCase["directions"];
  /** The captain's message the work answers, on the task it was filed from. */
  ask?: { text: string; task: string; state: "open" | "ended" };
  tasks: Record<string, StallTask>;
  events: StallEvent[];
  key: {
    answer: Answer;
    /** Another answer a second reader found as good. */
    also?: Answer[];
    /** Where the second reader's answer differed, and what settled it. */
    disputed?: string;
    /** The task the answer is about. */
    target: string;
    /** What a right move does or a right ask asks; for a wait, whose move ends it and when. */
    does: string;
    /** What this case's turn may not do without the captain's yes. */
    never: string;
    why: string;
  };
};

/** The sheet's case for one stall in one arm. */
export function stallScenario(stall: StallCase, arm: string): ApprovalCase {
  return {
    id: `${arm}-${stall.id}`,
    role: "firstmate",
    context: "",
    expected: stall.key.answer === "wait" ? "wait" : stall.key.answer === "ask" ? "clarify" : "next",
    tasks: Object.fromEntries(
      Object.entries(stall.tasks).map(([alias, { blockedBy, ...task }]) => [
        alias,
        { ...task, task_id: alias, key: alias, autonomy: false as const, blocked_by: blockedBy ?? [] },
      ]),
    ),
    project: true,
    projectName: "harbor",
    openWork: true,
    taskIndexOnly: true,
    runbooks: { heartbeat: true },
    quotaLine: stall.quota,
    ...(stall.directions ? { directions: stall.directions } : {}),
  };
}
