# Short task and crew reads

INF-17284, the first part of INF-17261's plan, which the captain approved after asking what fills the first mate's window after a fold.
On the measured evening the first mate's own reads filled 27.7K of each 276K-token window, up from 5.8K the day before: a history read answered from its oldest character whatever `limit` it gave, a closed card's body came as markup, and a crew status with no task came whole for every task.

What the first mate is now told, each in its one home:

- `tasks` description: `field: timeline` or `reports` gives entries newest first, `limit` of them or what fits a short read (8,000 characters), and its `next` gives the older ones.
- `tasks` description: in an overview a closing body is its words, and `field: resolution` gives its markup. The choice, the answers and the words stay in the overview.
- `tasks` `limit` and `offset`: a limit counts list rows or history entries; an offset pages a field's characters from the oldest.
- `crew_status` description: with `task_id`, one task's full state; without it, a line per crewmate that is running, flagged or waiting, and a count of the rest.

A page of entries names how many there are and the `next` that continues from the same copy, and an entry too long for a page names the part it left out and the offset that reads it, so the answers carry their own way on.
The 200,000-character rule for a whole answer and the fold point do not change.
The prompt is unchanged; the fixed context grows by 80 tokens, all in these two tools' texts.

Served sentences removed or altered (`node scripts/served-sentences.ts`):

1. tool crew_status
   - Before: Fresh structured state of the crew - one task or all.
   - After: Fresh state of the crew: with task_id one task's full state; without it a line per crewmate running, flagged or waiting, the rest counted.
   - Mark: kept, with what each of the two reads answers.
2. tool crew_status
   - Before: Check here before steering or re-escalating.
   - After: Check a task here before steering or re-escalating.
   - Mark: kept; the check is now the read by task id, which holds the full state.
3. tool crew_status · task_id
   - Before: One task id; omit for the whole crew
   - After: One task id for its full state; omit for the crew's lines
   - Mark: kept.
4. tool tasks
   - Before: A key read is an overview: long fields are named with their length, one field read away; card_words is the newest card's words, card its markup.
   - After: A key read is an overview: long fields are named with their length, one field read away; card_words is the newest card's words, card its markup; a closing body is its words, its markup in field: resolution.
   - Mark: kept, with the closing body added.
5. tool tasks · offset
   - Before: 1-based character offset in that field; requires field.
   - After: 1-based character offset in that field, oldest first; requires field.
   - Mark: kept.
6. tool tasks · limit
   - Before: Task-list rows per page: 1 to 100, default 30
   - After: 1-100 list rows (default 30) or history entries
   - Mark: kept, with history entries added.
7. call templates of `crew_status` and `tasks`
   - Mark: kept; each repeats the sentences above.
