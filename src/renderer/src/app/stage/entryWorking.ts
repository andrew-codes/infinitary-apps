import { cardAnswerer } from "@shared/cards";
import type { TaskView } from "@shared/tasks";
import { crewStatusOf } from "../../character/crew/crewSignal";
import type { StackEntry } from "../stack";

/**
 * Whether a crewmate is working on a stage entry's task now, which its list
 * row shows as an orange dot (INF-9455): a card whose crewmate answers it
 * (`cardAnswerer`), or a task's held view (browser, crewmate tab or record).
 * First-mate rows never light here.
 */
export function entryCrewmateWorking(
  entry: Pick<StackEntry, "author" | "taskId" | "replies" | "answeredBy"> &
    Partial<Pick<StackEntry, "browserTaskId" | "crewmateTaskId" | "recordTaskId">>,
  crewActivity: Readonly<Record<string, TaskView["activity"]>>,
): boolean {
  const taskId =
    cardAnswerer(entry) === "crewmate"
      ? entry.taskId
      : (entry.browserTaskId ?? entry.crewmateTaskId ?? entry.recordTaskId);
  return taskId !== undefined && crewStatusOf(crewActivity[taskId] ?? null) === "working";
}

/**
 * Whether the one who answers a stage entry is working now, which its thread
 * shows as the working row: the first mate on a card it wrote or answers,
 * the app's own cards it answers included. A browser view has no author of its own: the
 * request docked beside its page is its task's crewmate's, so that
 * crewmate's work is what it shows (docs/task-browser.md, "The request
 * beside the page").
 */
export function entryWorking(
  entry: Pick<StackEntry, "author" | "taskId" | "browserTaskId" | "replies" | "answeredBy">,
  firstmateBusy: boolean,
  crewActivity: Readonly<Record<string, TaskView["activity"]>>,
): boolean {
  if (entry.author === "firstmate" || cardAnswerer(entry) === "firstmate") return firstmateBusy;
  const taskId = cardAnswerer(entry) === "crewmate" ? entry.taskId : entry.browserTaskId;
  return taskId !== undefined && crewStatusOf(crewActivity[taskId] ?? null) === "working";
}

/**
 * Where a live card shows that the one who answers it is working, in one
 * place at a time (docs/card-threads.md, "Working before a thread"): the
 * thread's own working row while its thread is open, beside the card or in
 * its place; the folded thread's latest line while it is collapsed; and,
 * on a card its crewmate answers that has no thread message yet, the
 * working row at the card's foot where that latest line would sit. A first
 * mate card with no thread shows none here: the composer's mark says the
 * first mate works (INF-9455, INF-6365). A held card takes no reply and
 * shows none.
 */
export type CardWorkingSign = "thread" | "latest-line" | "before-thread";

export function cardWorkingSign(
  card: Pick<StackEntry, "author" | "taskId" | "replies" | "answeredBy">,
  thread: {
    /** The card takes a reply now (`EntryView.replyable`): not held, not a prepared drawing. */
    replyable: boolean;
    home: "beside" | "in-place" | "below" | "none";
    collapsed: boolean;
    /** Its thread's messages; a latest line draws only with one. */
    messages: number;
  },
  working: boolean,
): CardWorkingSign | undefined {
  if (!working || !thread.replyable) return undefined;
  if (thread.home !== "none") return "thread";
  if (thread.collapsed && thread.messages > 0) return "latest-line";
  return cardAnswerer(card) === "crewmate" ? "before-thread" : undefined;
}
