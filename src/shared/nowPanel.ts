import * as m from "./i18n/messages.generated.ts";
import { stepAsksCaptain } from "./requiredActions.ts";
import { taskStatusOf } from "./taskPresentation";
import type { TaskView } from "./tasks";

/**
 * The now panel's one rule (task-system design section 10, P4): which
 * board rows the panel shows and under which group. The Tasks panel, an
 * ordinary panel folder (src/panels/now/), reads it from the panel library
 * (`@infinitary/ui`), as its board's lanes do and as any panel that draws
 * tasks may; the record card's meta line names a row's state in the same
 * words.
 *
 * Five groups, in the order the panel lists them - nearest to happening
 * first. The kanban board (FI3-979) names its row and columns with the same
 * five words.
 *
 * - `waiting` - a task the captain can act on now (`waitsOnCaptain`): a
 *               live task with a reachable ready decision or a step whose
 *               card is up or put off, a note's answer, a card put aside.
 *               Rows shown by default.
 * - `working` - active, whether still working or idle with unmerged work.
 *               Rows shown by default. A task still starting is not here.
 *               The panel lists a working task's live tree beside it
 *               (`nowGroupsOf`); its finished parts stay under `landed`.
 * - `queued`  - open work that starts by itself when nothing holds it (start
 *               policy when-ready), blocked or held included, a task that is
 *               starting until its crewmate begins, and a captain's step
 *               whose card is still held on its waits, which comes up by
 *               itself once they clear (`stepAsksCaptain`).
 * - `backlog` - open work that waits for the captain's word (start policy
 *               on-request), blocked or held included, and started work
 *               that went back to the backlog (INF-2062) with its work kept.
 * - `landed`  - done work within the board's recent window.
 *
 * Deliberately outside the panel: dropped rows (history, one detail read
 * away), and closed question/operation rows - an answered question or a
 * finished fleet operation is not landed work, and every plain captain turn
 * files one (P1), so listing them would bury the rail in chit-chat.
 *
 * The panel itself (src/panels/now/panel.tsx) imports this rule rather
 * than restating it, and tests/e2e/now-panel.spec.ts pins that what it
 * paints agrees with the board the window holds.
 */

export const NOW_GROUPS = ["waiting", "working", "queued", "backlog", "landed"] as const;
export type NowGroup = (typeof NOW_GROUPS)[number];

/** The group's label as the panel prints it. */
export const NOW_GROUP_LABELS: Record<NowGroup, string> = {
  waiting: "waiting on you",
  working: "working",
  queued: "queued",
  backlog: "backlog",
  landed: "done · 7d",
};

/**
 * Each group's name as a person reads it, in the process's language: the panel's headers and the phone's.
 * `NOW_GROUP_LABELS` keeps the English the app's own commands answer.
 */
export const NOW_GROUP_TITLES: Readonly<Record<NowGroup, string>> = {
  get waiting() {
    return m.taskGroupWaiting();
  },
  get working() {
    return m.taskGroupWorking();
  },
  get queued() {
    return m.taskGroupQueued();
  },
  get backlog() {
    return m.taskGroupBacklog();
  },
  get landed() {
    return m.taskGroupLanded();
  },
};

/**
 * What the grouping reads of a task: a board row of the app's own, or the
 * one a panel reads (`PanelTaskRow`).
 */
export type NowGroupInput = Pick<
  TaskView,
  | "kind"
  | "status"
  | "requiredAction"
  | "waitingCardId"
  | "minimizedCardId"
  | "answerNoteId"
  | "captainWait"
  | "startPolicy"
  | "startAttempt"
  | "activity"
> &
  Partial<Pick<TaskView, "backlogSince" | "workPosture" | "firstmate">>;

/**
 * Whether a task waits on the captain now, so it lists under Waiting on you
 * and counts there: a note's answer or a card of it put aside, or, while it
 * is live, a ready decision (`waitingCardId`, which only `isReadyDecision`
 * cards make) or a step whose card is up or that they put off
 * (`stepAsksCaptain`). Anything else a card or step waits on - other work, a
 * tag, an event, a review or a merge held behind its change - is not the
 * captain's to act on yet, so it never lists the task here. Every reader of
 * Waiting on you asks this: the panel's groups, the counts, each project's
 * count and, through the generated table, both phone apps.
 */
export function waitsOnCaptain(
  task: Pick<
    NowGroupInput,
    "status" | "requiredAction" | "waitingCardId" | "minimizedCardId" | "answerNoteId"
  >,
): boolean {
  if (task.answerNoteId || task.minimizedCardId) return true;
  if (task.status !== "open" && task.status !== "active") return false;
  return Boolean(
    task.waitingCardId || (task.requiredAction && stepAsksCaptain(task.requiredAction)),
  );
}

export function nowGroupOf(task: NowGroupInput): NowGroup | null {
  if (waitsOnCaptain(task)) return "waiting";
  // A step held on its waits comes up by itself once they clear
  // (docs/required-actions.md, "A step's waits"), as queued work starts.
  if (task.requiredAction && (task.status === "open" || task.status === "active")) return "queued";
  // A task that is starting (a start attempt preparing or checking, or a
  // claimed row whose crewmate has not begun) is queued until it begins.
  if (
    (task.startAttempt?.phase === "preparing" ||
      task.startAttempt?.phase === "checking" ||
      (task.status === "active" && task.activity === "starting")) &&
    task.status !== "done" &&
    task.status !== "dropped"
  ) {
    return "queued";
  }
  switch (task.status) {
    case "dropped":
      return null;
    case "done":
      return task.kind === "work" || task.requiredAction ? "landed" : null;
    case "active":
      return task.backlogSince !== undefined ? "backlog" : "working";
    case "open":
      // Handed to the first mate, which works on it: Working, though it never went active.
      if (task.firstmate === "handed") return "working";
      return task.startPolicy === "on-request" ? "backlog" : "queued";
  }
}

/**
 * Where a started task rests at the end of Working (INF-7344's plan, the
 * captain's choices "At the end of Working, under 'waiting on others', out
 * of its count" and "waits on a clock should count. my own put off should
 * not"): `others` while only someone outside the captain and crew can move
 * it - another project's maintainers, an event something connected tells,
 * or a person its crewmate declared - and `you` while a card of it waits
 * for the captain's own word. Null for every other task, a timed wait
 * included. The host's posture already ranks a running turn, a job, queued
 * guidance and a check still running above these, so a rest is never
 * moving work; nowGroupOf does not change.
 */
export type WorkingRest = "others" | "you";

/** Each rest's sub-line under Working, in the order they list. */
export const WORKING_RESTS = ["others", "you"] as const satisfies readonly WorkingRest[];

/** A rest's sub-line words, in the process's language. */
export const WORKING_REST_TITLES: Readonly<Record<WorkingRest, string>> = {
  get others() {
    return m.taskGroupWaitingOnOthers();
  },
  get you() {
    return m.taskGroupPutOffByYou();
  },
};

export function workingRestOf(
  task: Pick<TaskView, "status"> & Partial<Pick<TaskView, "workPosture">>,
): WorkingRest | null {
  const posture = task.workPosture;
  if (task.status !== "active" || posture?.state !== "idle") return null;
  if (posture.maintainers || posture.outside !== undefined) return "others";
  return posture.putOff === "word" ? "you" : null;
}

/**
 * Whether a task counts as working: listed in Working and not resting
 * there. The collapsed Tasks list, the top bar's pills and the app's own
 * status read this, so they agree; the board's Working column counts every
 * tile it lists, resting ones included.
 */
export function countsAsWorking(task: NowGroupInput): boolean {
  return nowGroupOf(task) === "working" && workingRestOf(task) === null;
}

/** How a counted task reads in the counts: its row mark's color (INF-9261). */
export type WorkingLight = "now" | "idle";

/**
 * Whether a task that counts as working is working now or idle, by its own
 * row mark (INF-9261's plan, the captain's "Split by color: ember counts
 * crew working now, cyan the rest"): `now` while the mark is the ember
 * working mark - a turn, a background job, queued guidance or a settlement,
 * a running crewmate whose posture is not read yet, or work the first mate
 * holds - and `idle` for every other counted task: a checks or batch wait,
 * which the stage banks to cyan, a dependency or timed wait, nothing
 * continuing, paused and unknown. It reads the posture fields
 * `taskStatusOf` draws the mark from, never a color. Null for a task that
 * does not count as working. The stage's spoken count keeps a checks wait
 * among the working (INF-676); only the counts the pill, the Tasks summary,
 * the phone and the widget draw beside the marks read this.
 */
export function workingLightOf(task: NowGroupInput): WorkingLight | null {
  if (!countsAsWorking(task)) return null;
  const posture = task.workPosture;
  // Open work counts as working only while the first mate holds it.
  if (task.status === "open") return "now";
  if (posture) return posture.state === "active" && posture.reason !== "checks" ? "now" : "idle";
  return task.activity === "running" || task.activity === "starting" ? "now" : "idle";
}

/** The three numbers the pill and the collapsed Tasks summary draw. */
export type WorkingCounts = { waiting: number; working: number; idle: number };

/**
 * Which of those numbers a task counts in, each task once by its own state:
 * waiting on you, working now or idle; null for a task resting at Working's
 * end or outside both groups.
 */
export function countedAs(task: NowGroupInput): keyof WorkingCounts | null {
  if (nowGroupOf(task) === "waiting") return "waiting";
  const light = workingLightOf(task);
  return light === "now" ? "working" : light;
}

/** Count `tasks` as the pill and the collapsed Tasks summary do (`countedAs`). */
export function workingCountsOf(tasks: Iterable<NowGroupInput>): WorkingCounts {
  const counts = { waiting: 0, working: 0, idle: 0 };
  for (const task of tasks) {
    const counted = countedAs(task);
    if (counted) counts[counted] += 1;
  }
  return counts;
}

type PlacedTask = NowGroupInput & Pick<TaskView, "id" | "parentId">;

/**
 * Resolve each task's visible group, keeping a working parent tree together.
 * The tree is live work only: a closed task - a finished review, plan or part
 * - keeps its own group and does not hold the tree together, so Working never
 * lists finished work (the captain: "remove already-done tasks from the
 * 'working' section").
 */
export function nowGroupsOf(board: { tasks: readonly PlacedTask[] }): Map<string, NowGroup | null> {
  const byId = new Map(board.tasks.map((task) => [task.id, task]));
  const live = (task: PlacedTask | undefined) =>
    task && task.status !== "done" && task.status !== "dropped" ? task : undefined;
  const liveParentOf = (task: PlacedTask) =>
    task.parentId ? live(byId.get(task.parentId)) : undefined;
  const workingTrees = new Set<string>();
  for (const task of board.tasks) {
    if (nowGroupOf(task) !== "working") continue;
    for (let member = live(task); member; member = liveParentOf(member)) {
      workingTrees.add(member.id);
    }
  }
  for (const task of board.tasks) {
    if (!live(task)) continue;
    for (let member = liveParentOf(task); member; member = liveParentOf(member)) {
      if (workingTrees.has(member.id)) {
        workingTrees.add(task.id);
        break;
      }
    }
  }
  return new Map(
    board.tasks.map((task) => {
      const group = nowGroupOf(task);
      return [
        task.id,
        workingTrees.has(task.id) && group !== null && group !== "waiting" ? "working" : group,
      ];
    }),
  );
}

/**
 * A row's state in one or two words, for the record card's meta line.
 * Delegates to the shared lifecycle reading; grouping is not a status.
 */
export function taskStatusWord(task: TaskView): string {
  return taskStatusOf(task).word;
}

/** Tasks whose last manual start failed and still shows that notice. */
export function couldNotStart(task: Pick<TaskView, "startNotice">): boolean {
  return task.startNotice != null;
}
