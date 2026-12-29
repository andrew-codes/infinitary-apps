# The client's own move of a long command

`src/core/claude/claudeTurnFreed.integration.test.ts` runs the installed Claude client from 2.1.354,
boxed,
against a local stub API:
one crewmate turn whose waiting command the client moves to its background after 2 s,
the shortest time it takes.
It skips on an older client, the SDK's own included, and its budget is 20 s for one client start.
