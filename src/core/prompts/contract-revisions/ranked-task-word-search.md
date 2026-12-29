# A tasks text search ranks words across the record

INF-8383's approved plan, part 1, from the captain's Approve and build.
The first mate and crewmates looked for earlier decisions with the `tasks` query's `text`, which matched only a task's title and goal, so a decision whose words sat in a card answer, a report or the captain's message was not found.

`text` now finds a typed key first, then every task whose title or goal holds the text in the order it had, then tasks ranked by the words in their reports, cards, card answers, the captain's messages and thread replies.
A text search's list row adds `match`: where it matched (`in`), its `ref` and, outside the title, a snippet of at most 200 characters.
By-key reads, field reads, other filters and the `card` read are unchanged.
The tool surface grows by about 49 tokens (195 characters, counted as the fixed-context tests count) for the first mate and the crewmate alike, and the crewmate's `infinitary-task-axi tasks` help carries the same two sentences.

Each rule this revision adds names its one home:

- That a text search takes words, ranked across the record, is the `text` parameter.
- Where it looks, what order it lists and what its row adds is the `tasks` description.

Removed or altered served sentences (`node scripts/served-sentences.ts`), for the first mate and the crewmate alike unless a line names one:

1. tool tasks, parameter text
   - Before: Substring over title and goal
   - After: Words, ranked across tasks
   - Mark: altered, on purpose: the words are searched across the record. It fits the room a call template gives a field, so both seats' templates show it whole.
2. command infinitary-task-axi tasks, flag --text (the crewmate's)
   - Before: Substring over title and goal
   - After: the same words as the tool's `text` above
   - Mark: altered, on purpose, for the same reason.
3. call template, the `tasks` line (the first mate's)
   - Before: the line ends at the `tasks` description's last sentence, and shows `[--text "<Substring over title and goal>"]`
   - After: the same line with `[--text "<Words, ranked across tasks>"]`, then "A text search lists a typed key, title or goal substrings, then tasks ranked by words in reports, cards, answers, messages and replies; rows add match: where it matched (in), its ref and a snippet."
   - Mark: kept whole, with the `tasks` description's added sentence after it.

Added sentences, on both surfaces: "A text search lists a typed key, title or goal substrings, then tasks ranked by words in reports, cards, answers, messages and replies; rows add match: where it matched (in), its ref and a snippet." on the `tasks` tool, the first mate's call template and the crewmate's `infinitary-task-axi tasks` help.
