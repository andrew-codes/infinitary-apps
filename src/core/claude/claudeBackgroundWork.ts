import type { ClientBackgroundTask, ClientTaskEnd } from "../session/session";
import type { ClaudeNormalizeResult } from "./claudeEvents";

/**
 * The background tasks one Claude client runs, and those that ended before
 * the client told its model, as `background_work_changed` names them.
 *
 * Measured on 2.1.234: the client lists its tasks without one that ended,
 * then says how it ended (`task_notification`), and hands its model the end
 * with the next request it makes; it says it is idle only once every end it
 * will tell is told. A task an interrupt or a stop ends is never told. So an
 * ended task stays named until the client goes idle after a request it began
 * later than that end.
 */
export class ClaudeBackgroundWork {
  private readonly tasks = new Map<string, ClientBackgroundTask>();
  private readonly subagents = new Set<string>();
  /** Ended tasks a later request of the client's own model took in. */
  private readonly heard = new Set<string>();
  /** How many the client last listed, a remote one included. */
  private count = 0;

  /** The tasks to name now, and how many the client runs. */
  get named(): { count: number; tasks: ClientBackgroundTask[] } {
    return { count: this.count, tasks: [...this.tasks.values()] };
  }

  /** The ids of those still running in the client. */
  get running(): string[] {
    return [...this.tasks.values()].flatMap((task) => (task.ended ? [] : [task.id]));
  }

  /** Reads what a message says of the client's tasks; `by` is what of ours could have stopped one now. Answers whether it changed. */
  read(result: ClaudeNormalizeResult, by: ClientTaskEnd["by"]): boolean {
    if (result.backgroundJobs !== undefined) {
      this.count = result.backgroundJobs;
      const listed = result.backgroundTasks ?? [];
      const ids = new Set(listed.map((task) => task.id));
      for (const task of this.tasks.values())
        if (!ids.has(task.id) && !task.ended)
          this.tasks.set(task.id, { ...task, ended: { status: "unseen" } });
      for (const task of listed) {
        this.tasks.set(task.id, task);
        this.heard.delete(task.id);
      }
      for (const id of result.backgroundSubagents ?? []) this.subagents.add(id);
      return true;
    }
    if (!result.taskEnded) return false;
    const { id, end } = result.taskEnded;
    const task = this.tasks.get(id);
    // One never listed is the client's own step, or a subagent's.
    if (!task || (task.ended && task.ended.status !== "unseen")) return false;
    const output = end.output && {
      ...end.output,
      ...(this.subagents.has(id) ? { transcript: true as const } : {}),
    };
    this.heard.delete(id);
    this.tasks.set(id, {
      ...task,
      ended: {
        ...end,
        ...(output ? { output } : {}),
        ...(end.status === "stopped" && by ? { by } : {}),
      },
    });
    return true;
  }

  /** The client began a request of its own model's, which hands it every end so far. */
  requestStarted(): void {
    for (const task of this.tasks.values()) if (task.ended) this.heard.add(task.id);
  }

  /** The client went idle: what its model heard is no longer named. Answers whether any was. */
  idle(): boolean {
    const told = [...this.heard];
    this.heard.clear();
    for (const id of told) {
      this.tasks.delete(id);
      this.subagents.delete(id);
    }
    return told.length > 0;
  }

  /** The client is gone, and what it ran with it. */
  clear(): void {
    this.tasks.clear();
    this.subagents.clear();
    this.heard.clear();
    this.count = 0;
  }
}
