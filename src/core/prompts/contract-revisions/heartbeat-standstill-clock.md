# One standstill clock for the heartbeat, with the facts beside each row

The captain asked, after another stall no row kind named, for one general way to treat a task as not progressing and let the first mate work out the way forward, instead of adding a rule for each edge case.
They approved the plan that replaces the heartbeat's row kinds with one clock.

What the first mate is now served:

- The heartbeat's `standing_work` block lists begun, unfinished work that took no real step for 2 hours, again each time that standing time doubles.
  It has no kinds, no `new` mark and no list of exceptions: a hold, a link, a label, a date or a turn that left nothing new never sets the clock back.
- Each wait is followed to its end, and that end is one row with the tasks waiting `behind` it.
  A line several tasks share, such as the captain's cards, a batch line, a plan that ran out or a computer's line, is one row (`waits_for`).
  A review counts with the task it reviews.
- A row carries `standing_for`, its `last_step`, the newest `reason` with who gave it and when, where it stands now, its newest report, the last answer to its cards and the open asks it serves.
  It names no cause and proposes nothing.
- `can_run_now`, beside the rows, is one table of what work can run on: plans with their share left, reset and credits, computers and their lines, batches, queued checks and operations finished lately.
- Work the captain parked is a row once, when the last thing it waited for closes, unless a card has already asked since.
- The separate handoff audit, its causes and its `shared_blocker` groups are gone.
- The Heartbeat runbook's guide, its one home, asks one question about each row, what would get this moving now and who can do that, and gives three answers: do it, ask once, or leave it.

When a beat goes out, how often, and what it permits are unchanged.
The core and every tool description are unchanged, so the fixed context does not grow.
The guide goes from 888 words to 236, and both the guide and the block cost only while the runbook is on.

Served sentences altered (`node scripts/served-sentences.ts` lists none, since the guide and the wake are served only while the runbook is on):

1. runbook heartbeat · guide, the opening three paragraphs
   - Before: how the audit groups causes, how to read `open_work` for each, and how to verify the next transition.
   - After: Each row of `standing_work` is begun work that stopped moving, or what it waits for, with the tasks behind it. `can_run_now` is what the app holds this minute about plans, computers, batches, checks and releases. A row's reason is what someone said then: hold it against those facts.
   - Mark: dropped with the audit they described; "never repeat a write whose outcome is unknown" is kept.
2. runbook heartbeat · guide, Act
   - Before: a move for each row kind (`idle`, `passed-over`, `out_of_line`, `waits_behind`, `firstmate-task`, a held or linked row).
   - After: You or the crew can: do it now, or file a step nobody owns. Close a row `assigned_to_you` once done, with evidence.
   - Mark: dropped with the kinds; each fact they explained is a field on the row, and how to steer, rerun or settle stays in the core and those tools.
3. runbook heartbeat · guide, what a beat does not permit
   - Before: A beat gives you no permission you did not have. Never start work the captain parked or filed for later, never reverse a choice they made, never merge.
   - After: A beat gives no new permission. Never start work the captain parked or filed for later, reverse their choice, spend credits or merge.
   - Mark: kept, and names credits.
4. runbook heartbeat · guide, Ask once
   - Before: on one heartbeat card, a row for each item with its own choice, revised in place, never repeated without a new fact, and never for what the app's own card already asks.
   - After: Only the captain can, such as spending credits or work they stopped: ask once, on one heartbeat card with a choice per row, revised in place. If any card, open or answered, already asked it, ask again only on a new fact.
   - Mark: kept (the app's own cards are "any card").
5. runbook heartbeat · guide, after a summary
   - Before: If your conversation was summarized since your last turn, read open work before you act on any row.
   - After: none.
   - Mark: dropped; each row now carries the live state that read was for.
6. runbook heartbeat · guide, the last line
   - Before: End with one Found: line referencing the accepted task or steer, reachable question, outside wait with its owner and ending event, or intentional stop.
   - After: End with one line that starts "Found:", naming each row's step, question, or what it waits for and what ends that.
   - Mark: kept.
7. wake heartbeat · standing_work note
   - Before: Waiting work, listed by kind, with rows marked new first and again at 1, 3 and 7 days.
   - After: Begun work that took no real step for 2 hours, listed again each time that standing time doubles, each wait at its end with what waits behind it. can_run_now is what the app holds this minute. Listing grants no permission.
   - Mark: altered with the rows.
