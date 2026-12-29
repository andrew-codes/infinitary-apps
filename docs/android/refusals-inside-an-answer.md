# Refusals inside an answer

A change shown at the tap (`docs/android.md`) goes back to its place when the computer refuses it, with the computer's words in the change notice.
The computer can refuse in two ways:

- The request itself fails, as a Got it, Done or Put aside does.
- The answer carries the refusal and the request succeeds: `{ refusal }` for a card's choice, and `{ ok: false, text }` for a task's Start, Continue, Done, Stop or steer.

`PhoneSessionTapChanges.shown` reads every answer for the second kind before it counts a change as taken,
and throws either kind to its caller as one error,
so a caller that clears typed words or photos after a change keeps them on a refusal.
The iPhone's `session.change` reads the same two shapes.

A press that waits for its answer instead, such as Drop task, reads it as `PhoneAnswer` and says the words itself.
A task's row that asks the computer to show its card opens the task's record when the computer refuses.
