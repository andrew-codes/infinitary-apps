# A plan critique's brief carries the constraints it was started with

The same gap as outside report #564, on the plan critique path: `spawn_crewmate` with `review_of` naming a planning task started the plan's critique (`IntakeReviews.commissionCritique`) with only how it started and any named model.
The constraints and delivery note the first mate passed beside `review_of` were dropped without a word, so a first mate reasonably thought the critic had them.

- The critic's brief serves them after the plan's goal: "Constraints this critique was started with:", one line per constraint in the words a builder's brief gives it (`constraintText`, `briefLines.ts`), and "Delivery note this critique was started with: <note>".
  A bare read-only constraint adds nothing, since the critique is read-only already; a critique started from the Critique press, or with neither, serves no such lines, so its brief is unchanged.
- The critique's record keeps them beside its own read-only constraint.
- The host's answer to `spawn_crewmate` refuses an operation constraint on a critique before anything starts, since a critique makes no effect, and says the same call without it starts the critique, with any ask passed as a free constraint.

No tool, parameter or card action is added, and the first mate's fixed context does not grow; a critic's brief grows only by the constraints and note its critique was started with, plus about ten words of labels.
