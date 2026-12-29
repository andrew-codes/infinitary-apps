# Work hours are read only from a computer's setting

INF-16603's plan, part 2, which the captain approved: each computer's own setting holds its hours, so the decision model that picks a computer is given no time, whichever one answers; the question about keeping a computer awake still reads it.
The captain's words: "when that setting is on, either Jev or chat models can make decisions. In fact, I don't think that setting should even affect the decision models in any way."
The captain also kept "not while I am using it" in directions, followed only when a chat model answers.

What the first mate is now told:

- The context line under the directions that said Automatic reads no hours is gone, whichever model answers.
- The captain-start, captain-queue and ready-start wakes no longer say a direction about hours needs no `runs_on`; they read as they did while Automatic read no hours.
- `update_task`'s `runs_on` says a direction about where work runs keeps `automatic`, which follows it while the computer decision use is on.
- The `direction` action's line says the app never follows a direction's hours, which are `device-hours`, and follows one about someone using a computer only when a chat model answers.
- The `device-hours` action's line says nothing reads work hours in a direction, so the first mate sets those a kept direction gives and offers it reworded without them. Its home is that line.
- A steer held on a task paused for its computer's hours, and the `computer-move-unfinished` wake for a move the hours asked, name the computer's hours rather than the standing directions.

The served sentences it alters, from `node scripts/served-sentences.ts` (one altered, none removed):

- tool update_task · runs_on
  - Before: Name a computer only when the captain names one for this task or crew reports a need; a direction about where or when work runs keeps automatic, which follows it unless the directions served say it reads no hours now.
  - After: Name a computer only when the captain names one for this task or crew reports a need; a direction about where work runs keeps automatic, which follows it while the computer decision use is on.
  - Mark: moved for the hours, whose home is now that parameter's last sentence, "Never pin for a computer's hours: set its device-hours.", and the `device-hours` action line; kept for the rest.

The script reads the fixed text, so it does not list the action lines, the wakes or the context line above.
