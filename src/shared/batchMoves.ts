import type { BatchesView } from "./batches.ts";
import type { FmEvent } from "./events.ts";

/** The tasks each view reads a next step from, gathered once per view: a busy computer asks at every task change. */
const steppedByView = new WeakMap<BatchesView, ReadonlySet<string>>();

function tasksStepped(view: BatchesView): ReadonlySet<string> {
  let stepped = steppedByView.get(view);
  if (!stepped) {
    const found = new Set<string>();
    for (const { leftOut, open } of view.repos) {
      for (const entry of [...leftOut, ...(open?.repair ? [open.repair] : [])]) {
        found.add(entry.taskId);
        if (entry.review) found.add(entry.review.taskId);
      }
    }
    stepped = found;
    steppedByView.set(view, stepped);
  }
  return stepped;
}

/**
 * Whether an event of a task may move what a held `batches.list` shows. A
 * change left out, and the repair of an open batch, read their title, their
 * open review and their approval from the task record, so any change to that
 * task, to its open review, or to a review of it that opens, may. Every other
 * task the view names is a change the project's own record titles
 * (`repo_batch` tells of it), of which the task record gives only the key, and
 * a key moves only as its task moves to another project. With nothing held,
 * every change may.
 */
export function taskMovesBatches(event: FmEvent, held: BatchesView | undefined): boolean {
  if (event.type === "task_event") return event.kind === "moved";
  if (event.type !== "task_changed") return false;
  if (!held) return true;
  const stepped = tasksStepped(held);
  return stepped.has(event.taskId) || (event.reviewOf != null && stepped.has(event.reviewOf));
}
