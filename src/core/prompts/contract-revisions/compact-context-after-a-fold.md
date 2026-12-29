# A compact context after a fold

Part 4 of INF-16813's plan, which the captain approved after asking why the first mate's conversation folded so often and for "a drastic improvement, not just a little", adding "need to make sure after compact the first mate still has at least the same instructions as a fresh new session".
On the measured day each fold brought back about 126k tokens before the first answer: the whole context, every idle task's full row included, and then the open work index beside it.

What the first mate is now told after a fold:

- `delivery` is `DELIVERY_COMPACT`, the one home of how to read lines: `crew_lines`, `open_card_lines` and `open_ask_lines` hold one line each for the rows not listed whole; words in a line are cut short, and whole rows beside lines share one set of fields, an empty one being one the row lacks; a row held as a line comes whole on its first change and takes the line's place; `removed` takes a line away too.
  A task's wait on its open card lasts only while that card is listed.
  An idle task whose heavy run waits in the heavy-run line is a line that says so, and its row comes whole when the wait ends; with another heavy run of its own running, it goes whole.
  A line says the task's review state beside any other wait.
  `project_scopes` gives each project's delivery, autonomy and rigor beside its scope, in place of its row in `repos`, with its whole settings one `app_state` read away.
- `crew_lines_note` (`CREW_LINES_NOTE`), beside the lines: before it steers, changes, settles or starts anything on a task held as a line, it reads that task whole by key; what is open or waits on the captain it answers from the context's own sections, which the note names, with no list read but the unstarted tasks `backlog` only counts.
  With the first rule said only inside `delivery`, Claude Opus 5.6 steered from the line in three runs of three and read the open work list first in three of three; with the note, in none of six.
- `recovery` (`FOLD_RECOVERY`) says to carry on from this context, not from the summary alone, and asks for no list read first but the unstarted tasks when they matter.
- `open_work` keeps `index` and its other reads, on demand.
- The fold summary's instructions (`FIRSTMATE_SUMMARY_INSTRUCTIONS`) say what the host resends: most tasks and cards as one line each, and directions whole.

What it still holds, unchanged: the system prompt, every tool description, and every section a new conversation's context carries, with every rule, field and word of the standing directions, written as one table.
A new or replacement conversation still gets every row whole, under `DELIVERY_COMPLETE`, whose words did not change.

Token cost, counted for Claude Opus 5.6 on a copied record brought to a live one's size, 268 started tasks with 75 idle ones waiting in the heavy-run line: about 24,200 tokens without directions, computers, models and schedules, and about 35,000 with them, counted from text of the live lengths.
38 running or flagged tasks' whole rows take 9,800 of that, 230 task lines 5,700, the directions 6,300 as a table against 7,400 as text, and the projects 1,700.
Each further quiet task adds about 25, and each running one about 260.
The plan's limit was 30,000 tokens; shown a count of about 34,000, before a line carried its review state, the captain raised it to 38,000 and kept running tasks' rows whole.
The open work index it no longer asks for came to up to 16,000 more.
The fixed context shrinks by the clause cut below.

Served sentences altered (`node scripts/served-sentences.ts`), first mate:

1. tool `open_work`: "index lists the same rows short; read it after a fold before going on." becomes "index lists the same rows short." Mark: dropped, "read it after a fold before going on", since the context after a fold holds those rows.
2. call template `open_work`: the same clause. Mark: dropped, as above.

Crewmate: none.
