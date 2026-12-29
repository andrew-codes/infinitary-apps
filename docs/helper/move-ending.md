# A move's one ending

The step that ends a move writes its one ending (`task_execution.move_ending_json`;
`MoveEnding`,
`src/shared/workStay.ts`):
landed in the commit's own write,
stayed with its reason in the same write that gives the stay back,
or called off right after the cancel's own record write,
once the cancel counts.
A landed move with no ending of its own, as one an older build committed or one a first mate arriving here took over, writes it from the move on record when it is told.
It also keeps who asked and why, such as the hours or a heavy run's wait (`hours`, `waited`), so the first mate's fact names a move the app asked itself.
An ending already written for the same move is never written again, so a second telling, as a restart's reopen gives, tells nobody.
The crewmate's wake,
the first mate's `computer-move-unfinished` fact and the heavy runs' places all read that ending (`ComputerMoves.tellEnding`,
`MovedPlaces.moveEnded`);
the timeline's lines are written beside it.
