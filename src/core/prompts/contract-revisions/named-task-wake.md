# A task an open card names changed

INF-16227, part card-facts-wake, the captain's "Yes: the app wakes the writer; the writer fixes the card".
A card said one task would start only after another merged; the task started a day later, nothing told the card's writer, and the captain chose on what was no longer true.

What the first mate and a crewmate are now told:

- A new wake, `named-task-changed`: while a decision card of theirs is open, a task its title or the body its author wrote names by exact key starts, goes back to the backlog, starts again from it, is queued to start by itself or moved to wait for the captain's Start, merges, closes as done or is dropped after the card's latest revision.
  The author hears once per change the card, the task's key and title, the change and its time, and the card's last revision time, with the words to re-read the card and revise it under the same id if what it says about that task no longer holds, and to leave it as it is otherwise.

Home: the wake's words, `NAMED_TASK_WORDS` in `src/core/orchestrator/namedTaskWakes.ts`.
The prompts and tool descriptions are unchanged, so neither fixed context grows.
The host reads only typed facts: the exact keys in the card's title and the body its author wrote (past the regions the host draws), the task record's start and close times, the typed start moves on the task's timeline and the card's emitted offers. It draws nothing on the card, judges nothing the card says and refuses nothing.
