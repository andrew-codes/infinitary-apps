# A replayed report keeps the verdict its builder knew

After this Mac restarts, a report a turn on another computer gave before the restart is given to that turn again from the kept answers ("This Mac restarts" in `docs/helper.md`).
A report answers only the review findings its builder had read when it wrote it (`Reviews.verdictHeard`, `docs/delivery-rigor.md`), so the replay must not read that verdict anew.

- **Kept with the answer.**
  A report's line in `calls.jsonl` holds the verdict its crewmate knew as the report was taken (`heard`, read from `TaskRuntime.explicitHeard` through `PlacedHost.reportHeard`), or null for none.
- **Kept through the replay.**
  The replay takes the report again and then puts that verdict back (`replayReport`,
  `PlacedHost.reportReplayed`),
  so a report made before a findings verdict never returns to the reviewer as the answer to it,
  even once the builder read those findings before the restart.
- **An older line.**
  A line kept before `heard` was kept counts as knowing no verdict: it returns to no reviewer as an answer, and its report reaches the first mate, whose wake says it answers none of the findings.
- **The test.**
  `src/core/placed/placedRestartRecovery.test.ts`,
  "a report replayed after this Mac restarts":
  a report,
  a findings verdict,
  the builder reading it,
  a home restart,
  the replay and the turn's end,
  with nothing handed to the reviewer.
