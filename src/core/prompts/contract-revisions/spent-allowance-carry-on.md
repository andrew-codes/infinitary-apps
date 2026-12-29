# Started work a spent allowance holds can carry on

Outside issue #657: two started crewmates stopped when their account ran out of allowance, its reset seven days away, and waited about nine hours until the first mate was told to move them by hand, though other models at the same level had room.
The approved plan leaves the choice to the first mate, which weighs the reset against the work, and gives it a move that keeps the task and its level.

What the first mate is now told:

- The `provider-cut-off` wake for a spent allowance names, for each task it pauses, the task's key and level, the model `unstick` move carries it on with now or that none was found, and the captain's own choices there: Wait on the card for that allowance, or a model they named for the task.
  It says how far off the reset is, gives the goal, that the work goes on, and what weighs on it.
  A standing direction to wait, or that Wait, is already the captain's answer, so the task waits and no card asks it again; a direction to ask, or a long wait for a model they named, is asked first.
  Real-model trials of an earlier wording, which said to ask when a choice stood in the way of a long wait, asked a settled wait again every time.
  A refused or lost sign-in keeps its words.
- `update_task`'s `unstick` takes `move` on a started task a spent allowance holds.
  Its answers name what passes when it refuses, and `restart` on such a task is refused naming the move.
- The task-settings guide says what that move does.

No length of wait is a rule: how long is too long depends on the work.

Served sentences this alters:

- Tool `update_task`, `unstick` (`node scripts/served-sentences.ts`): "Provider-stuck or crash-held tasks, or restart for one whose conversation is full: the way its wake names." becomes "Provider-stuck or crash-held tasks, move for one a spent allowance holds, or restart for one whose conversation is full: the way its wake names.": kept, says all it did.
- The spent-allowance wake (the script reads no wakes, so it is listed here): "Nothing moves a crewmate to another model on its own: to go on sooner, spawn a follow-up on another model." becomes "Nothing moves a crewmate to another model on its own; that is yours to weigh, task by task, and the goal is that its work goes on." with the sentences after it: dropped, "to go on sooner, spawn a follow-up on another model", since a follow-up starts the work over in another task and the move keeps it.

Homes: what to weigh and the captain's choices coming first, the wake (`pausedWays` in `src/core/orchestrator/outageWakes.ts`); which tasks the move takes, the `unstick` description; what the move does, the task-settings guide.
The fixed context grows by about 10 tokens, the words added to the `unstick` description.
