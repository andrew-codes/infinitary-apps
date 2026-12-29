# The scale check's quiet looks

Repo rule: this is how this repository's changes are checked, and no app behavior reads it.

The minute pass that sends quiet looks (`src/core/orchestrator/quietLook.ts`) reads the usage ledger,
so `tests/scale-check.test.ts` gives its supervisor a real ledger (`tests/helpers/scaleLooks.ts`).
Among the started tasks,
Claude crewmates held until a time and reviewers waiting on their builders each keep a conversation's worth of ledger rows,
more than a look reads,
and every closed task keeps a few.
The small record has 4 such crewmates and 2 reviewers with their builders,
and the large one 16 and 8.

Each waiting task ends its decision on a different branch:
a last request too recent for a look,
a run of looks that rests,
a five-minute cache,
another provider,
and a reviewer whose due look already went for its last request.
So the pass reads every one's ledger rows and sends no look.
Its own count, "quiet looks", is held to the same growth limits as every other trigger,
per waiting task,
and asserts the ledger reads and the already-sent check it made.
