# A late turn's cut

INF-18587's plan, which the captain approved with the wider cut, after asking that a first mate turn starting after a long quiet "first prune all long tool call responses from the session to make the request much smaller".
On outside issue #2073 a first mate left idle for over an hour read its whole conversation again at full price.

A turn that starts an hour or more after the last request goes on in a cut copy of its conversation (`docs/orchestrator-contract.md`, "A late turn's cut").
What the first mate is now told there, all of it in the conversation or the turn's context and none of it in the fixed context:

- `recovery` (`CUT_RECOVERY`, `src/core/orchestrator/contextRecovery.ts`), once: the older part was shortened, the first mate read all of it in full when it came, what it said and did stands, and a detail a note no longer holds is one command or one task read away.
  It says too that the first mate has seen the tasks and saved knowledge a note names, and that a note leaves out every other fact, so finding no trace of something is no sign it was never read.
  When the command and the task lack a detail, it sends the first mate to the captain's original message, as needed.
- A note in a long answer's place (`answerNote`, `src/core/session/lateTurnCut.ts`), with the command, when it ran, the answer's length and the tasks and saved knowledge it named.
- One line in the place of each earlier context (`stateNote`), with the tasks and saved knowledge it named.

In two of the plan's four trial runs the first reply after a cut said the model had never read the file, so each note and the recovery lead with the reading.
The first live check cut crew reports too: they were 6% of what went and most of what the first mate then missed, so the captain picked to keep them whole and to have the notes name tasks.
In the second, half or more of the misses on clear questions came from reading only the task when the captain's own message held the answer, so the captain picked to name that message as the next place to look.
In the third, ten misses came from notes that named too little: six from one that stopped at 64 tasks, four from one that named no saved knowledge entry, so the captain asked for notes that cover them, and a note now names every task and every entry with its title.

The state sent with the turn is the compact one a fold already gets (`DELIVERY_COMPACT`), whose words did not change.
Served sentences removed or altered: none.
