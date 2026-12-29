# Rarely used field shapes move to the guides read before their work

The prompt-budget check on main failed with the first mate's text 207 real tokens over its budget (29,511 against 29,304) and 104 over its window budget (21,924 against 21,820, characters / 4).
This trim leaves it at 29,085 and 21,679.
The crewmates' text was within its budget and is not touched.

What changed for the first mate:

- `create_task`'s `placement_requirements` is served as an open object that names the task-settings guide, which now spells its fields: systems, chips, exact programs and a profile. `spawn_crewmate` and `update_task` already pointed at `create_task`'s.
- `update_task`'s `revise_required_action` is served as an open object that names the required-actions guide, which now spells what a correction takes and says where a card read lists it.
- `move_task`'s `from_card` and `keep` are served bare. The task-settings guide, read before any move, says what each takes.

The host checks each opened field itself through `openedField` (`src/core/session/toolArgs.ts`) and refuses a wrong shape by name with nothing written: `placementAsk` for the three tools that take `placement_requirements` and `revisionAskSchema` for a correction.
Pi converts loosely typed values only in fields its served schema lists, so `openedField` applies the same conversions (`coerceLikePi`) on every seat: one system outside a list, an empty optional field or a number written as text still passes.
Three readings Pi made in a correction are now refused by name, since each guessed at what the call left out: `null` in a required field, 1 for `same_action` and a generation with a fraction.
`spawn_crewmate` already served `placement_requirements` open with no check behind it, so a misspelled need was saved as asked and ignored; it is now refused as `create_task`'s is.
`update_task` refused one only at the task record, in the parser's own JSON; it now refuses in the same words as the other two.
A correction's patch naming a field no correction changes, such as its target, is now refused by name rather than ignored.

Homes: the task-settings and required-actions guides.
`tests/firstmate-ledger/shapes-to-guides.ts` holds each one.

## Marked list (`node scripts/served-sentences.ts`)

1. `move_task` · `from_card`, "Card id whose captain choice asked this move": moved to the task-settings guide, "from_card: card id whose captain choice asked this move."
2. `move_task` · `keep`, "Ignored files or folders to move too, by working-copy path, as the captain or its crewmate named them": moved to the task-settings guide, "keep: ignored files or folders to move too, by working-copy path, as the captain or its crewmate named them."
3. `create_task` · `placement_requirements`, "Declare systems, chips, exact programs and admission profile.": kept, with "as the task-settings guide spells them" added.
4. `update_task` · `revise_required_action`, "Correct a required action's verified-wrong words; it reopens nothing.": kept, with "as the required-actions guide spells it" added.

Shapes the script does not list, since a field's names and allowed values are no sentences:

- `placement_requirements`'s `systems`, `chips`, `tools` and `profile` with their values: moved to the task-settings guide. The sizes of its lists and the characters a program name may hold are no longer served; a refusal names them, and a list from the guide's own values cannot pass them.
- `revise_required_action`'s `source`, `action_id`, `expected_generation`, `patch`, `reason`, `operation_id` and `same_action`: moved to the required-actions guide.

Dropped: none.
