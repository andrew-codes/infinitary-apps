import type { Scenario } from "../mockProvider";

/** The captain's ask to rename a task: this marker, the task, a colon and its new title. */
export const RENAME_TASK_MARKER = "rename the task";

export const renameTask: Scenario = () => {
  let renamed = false;
  return ({ isFirstmate, latestUserTail }) => {
    if (renamed || !isFirstmate) return undefined;
    const asked = latestUserTail.match(new RegExp(`${RENAME_TASK_MARKER} (\\w+): ([\\w ]+)`));
    const [, task, title] = asked ?? [];
    if (!task || !title) return undefined;
    renamed = true;
    return { calls: [{ name: "update_task", args: { task, title } }] };
  };
};
