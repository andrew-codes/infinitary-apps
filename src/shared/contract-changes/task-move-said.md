# A task's move carries its facts

A task's move (`computerMove`, `computerMoveViewSchema`) may carry `waitingForSaid`, the facts of `waitingFor` in the same order, and `leftBehindSaid`, the fact of `leftBehind`; the computers it can move to (`moveOptionsSchema`) may carry `leftBehindSaid`, and each of them `unavailableSaid`, the fact of `unavailable` (docs/i18n.md, "Saved facts").
A window words each line from its fact in its own language.
The English texts stay as they were, so a view from before shows those, as it did.
An older home sends no facts, and a newer view shows its English texts.
