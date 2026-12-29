import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  {
    rule: "the change command points to the existing state catalog for its action names",
    home: { tool: "app_change", parameter: "action" },
    says: "Catalog action name; list them with app_state, or read one with its --action.",
  },
  {
    rule: "choose or keep special computer and reader placements through task-settings",
    home: "core",
    says: "Task-settings also covers choosing an unsafe data reader or keeping work on its computer.",
  },
  {
    rule: "passing soft holds or applying a merge direction at start reads delivery",
    home: "core",
    says: "Delivery also covers passing soft holds or applying a merge direction at start.",
  },
  {
    rule: "an unsafe data reader cannot open attachments or other saved files",
    home: { guide: "task-settings" },
    says: "It has no folder for files, so it can never open an email's attachment or any other file an integration saves: a brief that needs one is not a reader's.",
  },
  {
    rule: "a captain-requested move still overrides keeping a task on its computer",
    home: { guide: "task-settings" },
    says: "a move the captain asks for still goes. Never for a computer's hours: the move card skips it.",
  },
  {
    rule: "only the captain's words pass soft holds, and an empty hold list takes it back",
    home: { guide: "delivery" },
    says: "ending when it is revised or retired) pass soft holds you judge, until as they mean, even unrefused; empty holds takes it back.",
  },
  {
    rule: "without a direction for this change, merging stays with the project and merge offer",
    home: { guide: "delivery" },
    says: "True when no heard direction lets this change's kind merge on its own, so its merging stays with its project and the merge offer.",
  },
  {
    rule: "a start direction takes only the kind it can know at start, subject to later exceptions",
    home: { guide: "delivery" },
    says: "A kind only the finished change shows, such as tests only, is the merge offer's. Its merge card still asks the captain when that direction's risk rule or the merge offer finds an exception it names.",
  },
] satisfies LedgerEntry[];
