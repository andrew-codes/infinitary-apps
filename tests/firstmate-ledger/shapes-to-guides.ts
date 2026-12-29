import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // The trim that serves two fields as open objects and two bare, whose shapes the guide read before
  // each one's work spells.
  {
    rule: "placement_requirements takes systems, chips, exact programs and a profile, each from a closed list where it has one",
    home: { guide: "task-settings" },
    says: "{systems?: a list of macos or linux, chips?: a list of arm64 or x64, tools?: a list of exact program names, profile?: conversation, standard, heavy}, and no other field.",
  },
  {
    rule: "placement_requirements names the guide that spells its fields",
    home: { tool: "create_task", parameter: "placement_requirements" },
    says: "as the task-settings guide spells them.",
  },
  {
    rule: "a move carries ignored files only as the captain or its crewmate named them",
    home: { guide: "task-settings" },
    says: "keep: ignored files or folders to move too, by working-copy path, as the captain or its crewmate named them.",
  },
  {
    rule: "a move the captain chose on a card names that card",
    home: { guide: "task-settings" },
    says: "from_card: card id whose captain choice asked this move.",
  },
  {
    rule: "correcting a required action's words names its filing, the generation read and only the words that change",
    home: { guide: "required-actions" },
    says: "takes {source, action_id and expected_generation: the filing's source, its action id and the generation, as a tasks card read of its card lists them; patch: only the words that change, {title?, consequence?, instructions? (the whole new list), criterion?}; reason: why the old words were wrong;",
  },
  {
    rule: "revise_required_action names the guide that spells it",
    home: { tool: "update_task", parameter: "revise_required_action" },
    says: "as the required-actions guide spells it;",
  },
] satisfies LedgerEntry[];
