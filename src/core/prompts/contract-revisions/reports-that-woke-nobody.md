# Reports that woke nobody, and a wait nobody had asked about

Issue #2004: a report made while a check watch ran was sorted as routine and never reached the first mate afterwards, a crewmate told that its wait on the captain wakes the first mate was sorted quiet under the same watch, and a turn ended the first mate's hold without a word.

What the first mate is now told, all in the report wake and only when it applies:

- The report calls the task made before this one that woke nobody: the newest three in a line each with time and headline, a count of the rest, and that `tasks` reads them whole by key.
  They ride the task's next report wake; a quiet report still wakes nobody.
- That a turn of the task ended its hold, with the hold's time and reason, and to hold the task again if that still applies.

A wait on the captain with no card up now wakes the first mate even while a job, a check watch or a timer of the crewmate's runs.

What the crewmate is told: `report`'s receipt for such a wait says what its turn's end will do.

Homes:

- Both sentences for the first mate live in the report wake (`src/core/orchestrator/reportWakes.ts`).
- The crewmate's receipt lives in `unseenWaitReceipt` (`src/core/orchestrator/reportIntake.ts`).

## Served sentence ledger

- Altered, in the report's receipt: "No card of yours is up, so the first mate is woken to ask them unless one is up when this turn ends."
  Now it says that a running job or check watch does not keep the wake back, and names the two things that do: guidance, or a settle, that starts the crewmate's next turn first.
  Kept.
- Added: the receipts for a wait sent with a `needs_firstmate` request, for one that wakes nobody as the task stands, and for a report its review, plan check or repair assessment settles.

No prompt or tool description changes, so the fixed context of both seats stays the size it was.
A report wake grows by about 110 tokens when it names three calls and by about 35 when it names an ended hold.
