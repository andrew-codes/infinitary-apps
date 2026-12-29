# Each heartbeat row takes one of three answers

The captain asked how a task that is not progressing can be treated as such, so the first mate works out the way forward by itself during a heartbeat.
Their approved plan's second part: showing a row is not handling it.
In 188 past heartbeats, 79% of the rows got no word back, and nothing showed them again before their next look.

What the first mate is now told:

- A row it leaves without an answer is back on the next heartbeat, marked `no_answer_since_that_look`.
- An answer is a steer or a real step after the look, an open card that asks about the row's work, or the new `let_wait`.
  `let_wait` records the other way it weighed, why waiting wins and, when it wants one, a sooner time to look again.
  An answered row returns when its standing time doubles, or at that sooner time, and never later.
- The row shows its last answer: `you_let_it_wait`, `you_steered` or `asked_on_cards`.
- A row that is a shared line or a request names itself in `row`, so `let_wait` can name it.

The host keeps what was declared and never judges it.
A beat permits nothing new, and nothing new shows on screen.

Homes: when a row returns and what counts as an answer are in the Heartbeat runbook's guide and the `standing_work` note, served only while the runbook is on; how to declare a wait is in the `let_wait` description.
The fixed context grows by about 197 tokens, the `let_wait` tool, while a Heartbeat runbook is on, and by none while it is off.

Served sentences altered (`node scripts/served-sentences.ts` lists none, since the guide and the wake are served only while the runbook is on):

1. runbook heartbeat · guide, a row's reason
   - Before: A row's reason is what someone said then: hold it against those facts.
   - After: A row's reason is what someone said then: hold it, and your own last answer on the row, against those facts.
   - Mark: kept, and covers the last answer the row now shows.
2. runbook heartbeat · guide, the question
   - Before: For each row, ask one question: what would get this moving now, and who can do that?
   - After: the same, then: Give the row its answer this turn.
   - Mark: kept.
3. runbook heartbeat · guide, the first answer
   - Before: do it now, or file a step nobody owns.
   - After: do it now, or file a step nobody owns and link it.
   - Mark: kept; a step no link ties to the row leaves the row unanswered.
4. runbook heartbeat · guide, the second answer
   - Before: ask once, on one heartbeat card with a choice per row, revised in place.
   - After: ask once, on one heartbeat card with a choice per row, its tasks in `related`, revised in place.
   - Mark: kept; `related` is how the app knows which rows the card asks about.
5. runbook heartbeat · guide, the third answer
   - Before: Nobody can yet, or nothing changed since the captain chose: leave it.
   - After: Nobody can yet, or nothing changed since the captain chose: `let_wait`, all such rows in one call, each with the other way you weighed and why waiting wins. Give `look_again` when something could change sooner than the row returns.
   - Mark: altered; leaving a row is now said, not silent.
6. runbook heartbeat · guide, after the answers
   - Before: none.
   - After: Letting a row wait is as good an answer as moving it. A row with no answer is back on the next heartbeat; an answered one returns when its standing time doubles.
   - Mark: new.
7. wake heartbeat · standing_work note
   - Before: listed again each time that standing time doubles, each wait at its end with what waits behind it.
   - After: listed again each time that standing time doubles, and on the next heartbeat until it has an answer; each wait at its end with what waits behind it.
   - Mark: altered with the rule.
