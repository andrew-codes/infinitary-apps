# The turn after an interrupt says so

INF-19934, piece 1 of INF-19806's plan, which the captain approved, asked for in their words of 2026-12-27: after an interrupt, tell the first mate that the user manually interrupted the last turn, likely because it was stuck on a tool or something else, and that it should avoid getting stuck again.

The turn after the captain interrupts the first mate opens with a `turn-resumed` line: they interrupted by hand, likely because it was stuck, what that turn was on and for how long, to avoid getting stuck again, that the message it was on waits for their Try again, and to check what already took effect before repeating a step.
A call the stopped turn's session still makes is refused with nothing run.
A new conversation's digest of recent turns says which ones the captain interrupted.

Homes: the wake (`interruptedWords`, `src/core/orchestrator/turnWakes.ts`), the refusal (`INTERRUPTED_CALL_REFUSAL`) and the digest's line (`src/core/orchestrator/noticeWakes.ts`).
The fixed context does not grow, and no served sentence is removed or altered.
