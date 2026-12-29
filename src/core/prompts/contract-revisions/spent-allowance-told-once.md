# A spent allowance is told once

Outside issue #2037, reproduced on main: while a plan's usage limit kept a crewmate's turns failing, the honest retry's still-down wake woke the first mate fifteen minutes into the outage.
Its first wake had already named the usage limit, and nothing about the limit changed before its reset, so the turn that wake started had nothing to act on.

What the first mate is now told:

- The `outage-failed` wake for a failure that reads as the plan's allowance running out (`isSpentAllowance`, the feed line's own reading, carried as `spentAllowance` on its facts) ends: "Its plan's allowance ran out and comes back when it resets, so you will hear when it answers again, not while it waits. You can still steer or interrupt it."
  It no longer says "You will hear when it answers again, and if it is still failing in 15 minutes." for that failure.
- No `outage-still-down` wake goes out while the lane's newest failure reads that way.
- Every other failure keeps both wakes as they were.

Served sentences this alters, in that wake only (`node scripts/served-sentences.ts` reads the prompt and the tools, which this change leaves as they were, so the list is written here):

- "You will hear when it answers again, and if it is still failing in 15 minutes." becomes "Its plan's allowance ran out and comes back when it resets, so you will hear when it answers again, not while it waits." for a spent allowance: dropped, "and if it is still failing in 15 minutes", since no such wake comes for it.

Home: the `outage-failed` wake (`OUTAGE_WORDS` in `src/core/orchestrator/outageWakes.ts`), and the still-down wake's condition (`IdleLadder.checkStillDown`).
No prompt text or tool description changes, so the fixed context is unchanged.
