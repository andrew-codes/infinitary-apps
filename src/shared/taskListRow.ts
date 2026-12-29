/**
 * The fields a `tasks` list row carries (`taskListRow`, src/core/tasks/taskQuery.ts),
 * held where the command process's answer shaper reads them too, so a row
 * with any other field reads as a by-key overview and the two never disagree.
 */
export const TASK_LIST_ROW_KEYS = [
  "key",
  "status",
  "title",
  "waiting",
  "hold",
  "closed_reason",
  "matching_markers",
  "match",
] as const;

export type TaskListRowKey = (typeof TASK_LIST_ROW_KEYS)[number];
