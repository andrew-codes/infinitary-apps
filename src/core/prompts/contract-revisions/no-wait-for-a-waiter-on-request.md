# No wait of the first mate's own for a waiter left on request

The delivery guide's wait rule told the first mate to record every wait between tasks that turn as a `link_tasks` blocks link.
In the answer-ownership evaluation's not-reproduced case, a follow-up fix already waits on request with the investigation as its basis, and the first mate is to steer the investigation's owner and change no other work.
A Pi first mate that read the delivery guide linked the investigation as blocking the fix in 24 of 25 such runs, and the case counts that link as changing other work.
INF-16308 measured this, and the captain approved its plan's part link-wait-words, "Build part 1 with a careful review", to scope the rule to a waiter that would otherwise start.

The guide's wait paragraph now ends: "A task already left on request, such as a fix whose basis is that task, starts only on a word, so it needs no link of yours; a hold the captain stated and the links the plans and follow-ups guides name stay."
Its home is the delivery guide's wait paragraph, beside the rule it scopes; the link, merge-wait and split-or-fold sentences before it are unchanged.
Only a link nobody asked for goes: a waiter that would start, a waiter that needs the other task merged (whose wait is `update_task` `blocked_by` with `needs_merge`, not a link), a hold the captain stated (`captain_stop` behind another task, the plans guide's hold), a plan's later steps filed on request behind the existing ones, and the unstarted tasks the follow-ups guide links to a covering report keep their waits as before.

The plans guide's hold sentence read "An explicit hold remains a hold: resolve its concrete prerequisite, record link_tasks blocks from it to the successor in this turn, and keep the successor on request."
It now opens "A hold the captain stated remains a hold", so words such as a report's "the fix waits" no longer read as a hold to record.
With only the delivery sentence, a Pi first mate still linked in 3 of 6 commands runs of the not-reproduced case after reading the plans guide; the captain chose this second wording round, which narrows that sentence as well.
An earlier wording, "so give it no wait of your own unless it needs that task merged; a hold the captain stated and the waits the plans and follow-ups guides name stay", cut Pi's unasked link to one run in six, but in two full rounds Pi on typed tools finished fewer release-wait turns and Claude on commands more often dropped a rerun's merge condition.
Four wordings were then tried on those cases alone, beside the base and the earlier wording in the same setup: this one, then without its last clause, kept Pi's not-reproduced case at 6 of 6 in both arms, and no wording, the base included, finished the release-wait cases reliably when each ran alone, so that setup could not rank them on that path.
Both guides are read on demand, so the fixed context does not grow.

## Served sentences altered

Both sentences are served only in guides read on demand, the delivery guide and the plans guide, which `node scripts/served-sentences.ts` does not measure, since it reads the fixed prompt and tools; so the list is written here.

1. Plans guide, altered.
   - Before: "An explicit hold remains a hold: resolve its concrete prerequisite, record link_tasks blocks from it to the successor in this turn, and keep the successor on request."
   - After: "A hold the captain stated remains a hold: resolve its concrete prerequisite, record link_tasks blocks from it to the successor in this turn, and keep the successor on request."
   - Marked: dropped, quoting the cut words "An explicit hold", replaced by "A hold the captain stated": a hold that only a report or another task states, such as "the fix waits", is no longer a hold the first mate records.
2. Delivery guide, added after "If only part would, split it or fold the waiter into it."; no sentence removed.
