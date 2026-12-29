# A task's move to another computer

A move carries facts beside the English agents read:
what it waits for (`waitingForSaid`),
what stays behind on a computer out of reach (`leftBehindSaid`),
why a computer cannot take the task (`unavailableSaid`),
why a move or its cancel was refused (`said` on the refused answer),
and what the last try ran into (`problemSaid`).
`computerMoveLine` in `src/shared/recordBar.ts` words where the move stands.
The record names the first mate's own computer by `useHereAs` and `useSaidAs` in a window that controls it.

A reason fills a blank of the line that says the move did not start, and a fact nests one level deep.
So a reason is always a `SaidPart` with plain fills, and one about the first mate's own computer has a message of its own, its name ending in `Here`.
`src/core/placed/moveReasons.ts` picks between the two.
A step that fails with such a reason throws `SaidError` (`src/shared/i18n/saidError.ts`), which keeps the fact beside its English message.

What a program or the system answered, such as git's own error, stays as it was written, inside a sentence that is worded.
A refusal only an agent can get, such as an unknown task or a kept path outside the working copy, stays English.
