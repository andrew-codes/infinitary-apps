/** The files git keeps in a checkout's own git directory while an operation waits to be finished there. */
export const OPERATION_UNDER_WAY = [
  "rebase-merge",
  "rebase-apply",
  "MERGE_HEAD",
  "CHERRY_PICK_HEAD",
  "REVERT_HEAD",
  "BISECT_LOG",
  "sequencer",
] as const;
