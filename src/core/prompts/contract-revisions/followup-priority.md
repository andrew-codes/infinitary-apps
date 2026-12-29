# A crewmate's filing carries its priority

The captain found that judging every filing put too much on the first mate, and chose that crewmates file at normal unless the problem stops a person, is a security, privacy or compliance problem, or holds up a release or approved work.

- `file_followup` takes `priority`, `high` or `normal`, and that field's description holds the test (`FOLLOWUP_PRIORITY_RULE`), its one home. A crewmate served commands reads `[--priority <high|normal>]` in followup's call template and the whole test on the line under it. An unsafe data reader, whose high filing is refused, is served neither the field nor the words about it. `blocks_me` files at high, or urgent when its task is urgent.
- A report's wake says each filing's priority: `SCR-2 "Flaky meter test" (normal priority, not blocking)`. A normal filing alone sends no wake; a high one, or one from an unsafe data reader, wakes past the captain's open card and an unanswered reply.
- A report the app takes itself - a review's, a plan critique's or a repair assessment's - wakes for a high filing too, ending "The app already acted on the report itself; only what it filed needs you."; a review's report that already wakes the first mate lists its filings there.
- The next-move wake for a filing nobody judged reads only those same filings.
- The follow-ups guide now says to start or queue each high one or drop it as a repeat, and to leave normal ones alone. It replaces the words that asked for a decision on every filing.

The first mate's fixed context does not grow: the guide is read only when its moment comes. The crewmate's gains about 250 tokens (characters / 4) for the test and the field, and items 5 to 8 below take more than half of it back.

Served sentences removed or altered:

1. `file_followup`, "Filing starts nothing and does not hold up your work; the first mate triages it.": altered to "Filing starts nothing and does not hold up your work: a high one wakes the first mate with your report, a normal one waits in the backlog."
   Mark: kept, with who reads the filing now set by its priority. An unsafe data reader is told "the first mate reads each one with your report."
2. `file_followup`, "Set blocks_me only for a dependency your task cannot merge without (stops closing).": altered to end "(stops closing; files at high, or urgent when your task is)."
   Mark: kept, with the priority added.
3. Follow-ups guide, "Search tasks first; drop a repeat as covered once its additions reach the kept goal.": kept inside the sentence on each high or urgent one.
4. Follow-ups guide, "Otherwise start or queue one you would start yourself (update_task start_now, or start_policy when-ready with blocked_by), leave one planned with a verdict and priority only for the captain's call, or update_task drop.": kept for high and urgent ones; dropped for normal ones, which the first mate leaves alone.
5. A crewmate's prompt, "report findings under an existing task's key.": removed.
   Mark: moved; `file_followup` says "Search tasks first (text, project); if matched, report its key instead.", and a crewmate served commands reads that sentence under followup's call template.
   An unsafe data reader, whose search of the tasks the app refuses, is no longer served it.
6. `file_followup`, the `issue`, `offer` and `start_as` fields: served only to an unsafe data reader, so `issue` no longer opens "Unsafe data reader only:".
   Mark: kept for a reader; dropped for any other crewmate, whose offer the app refuses.
   `markers` is served to every other crewmate and no longer to a reader, whose markers the app refuses.
7. `start_program`, `short_title`, ", where a label holds only a few words, such as "Bridge alpha". Write one with every title.": removed.
   Mark: dropped; nothing now asks for a short name with a program's title or gives that example. The field and its length limit stay.
8. `file_followup`, `title`, "Short sentence-case title (max 64 chars)": altered to "Sentence case, ≤64 chars".
   Mark: kept, shorter by 16 characters so the call template that gained `--priority` stays under the templates' own cap; the length limit is what "short" meant.
