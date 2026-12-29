import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // The trim after the task-settings move moved what only declaring a required action needs out of
  // emit_card's required_actions into the required-actions guide.
  {
    rule: "a terminal step shows its command whole, and I ran it myself or exit status 0 completes it",
    home: { guide: "required-actions" },
    says: "which the card shows whole with Copy, Run in Terminal and I ran it myself, which completes the step on the captain's word, as exit status 0 also does for completion terminal",
  },
  {
    rule: "a step names the website it is done on so the captain can hand it to a task's browser",
    home: { guide: "required-actions" },
    says: "optional site (the host of the website a step is done on, such as example.com, so the captain can hand it to a task's browser)",
  },
  {
    rule: "a step that waits on work says when it can be done, by a standing direction or how the project ships",
    home: { guide: "required-actions" },
    says: "A step that waits on work, its card's merge or a prerequisite that ships, says when it can be done: at_merge true once that work merges;",
  },
  {
    rule: "a step's instructions carry every value verbatim and never point at another card",
    home: { guide: "required-actions" },
    says: "so its instructions carry every value, command and file name verbatim (a terminal command in terminal) and never point at this or another card.",
  },
  {
    rule: "a required action is never performed by the merge",
    home: { tool: "emit_card", parameter: "required_actions" },
    says: "Merge never performs them; only the captain can.",
  },
] satisfies LedgerEntry[];
