# A held batch's answers and a card's views are read where they are listed

The prompt-budget check on main read a crewmate's largest case (Claude, direct-pr, Careful) at 33,805 of 33,792 tokens.
A job log's `save` option and the length of a story's risk reason had added 77 tokens to every crewmate reading, and the trim before them had left 64.
After this trim the case reads 33,603, 189 under the budget.
The first mate's prompt and tools are unchanged: its core still reads 21,662 of 21,820.

Served sentences removed or altered, all a crewmate's:

1. `check_change`, `batch`, "fix true makes your own change its fix; sendBack names each change at fault by task key, with the reason its crewmate reads; passed, never beside sendBack, names the held version or the early run's version when a rerun passed its failed checks; evidence accounts for every failed test against every change. Give fix, sendBack, passed, or fix with one of them."
   Mark: moved to the `batch-repair` skill, which the description still says to read first.
   "Make the fix this task's own change and declare it with `check_change` `batch.fix`."
   "Send each such change back with `check_change` `batch.sendBack`: each change's task key, and the reason its crewmate reads, saying what its change broke."
   "Declare it with `check_change` `batch.passed`, naming the held version or the early run's version by its full commit id", and "Never beside `batch.sendBack`".
   "Check every failed test against every change", and "`batch.evidence` says how the accounting came out, in a sentence or two."
   "give `batch.sendBack` and `batch.fix` in the same declaration", and "declare it beside (`batch.fix` with `batch.passed`)".
2. `emit_card`, `sql`, the names of the seventeen views a card's script may query.
   Mark: moved to `infinitary-task-axi sql --help`, whose `--query` line names every one but `v_feed_v1`; the description names that one itself and points there for the rest.
   The refusal of an unknown view still names them all.
3. `github_write`, "Your project: /repos/{owner}/{repo}/... on GitHub, /projects/<url-encoded group/name>/... on GitLab or /repositories/{workspace}/{repo_slug}/... on Bitbucket (/rest/api/latest/projects/{KEY}/repos/{slug}/... on Bitbucket Data Center)."
   Mark: kept as "Your project's paths are github_read's."
   `github_read` gives each of the four paths, and `github_write` already said its path rules apply.
   The sentences after it, on which writes go at once and which ask, are word for word as they were.
4. `read_workflow`, "... as a text file in your evidence folder and answers its path, lines and bytes: search it there rather than paging."
   Mark: dropped "and answers its path, lines and bytes": it described what the answer shows, and the answer still shows it.
