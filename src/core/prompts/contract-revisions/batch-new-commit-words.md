# Say when new commit words restart a batch's checks

From the approved plan on INF-19800, for the outside request #1080: a batch starts its checks again for new words only when a commit in it would read differently.

- `prepare_change`'s answer says, before anything is confirmed, that a story's new commit message would start its batch's checks again for every change in it, and that the earlier squash subject and body avoid this (`BATCH_OPEN_WORDS.willRestartChecks`).
- `open_change`'s and `show_merge_card`'s answers say it once a confirmed story did so (`BATCH_OPEN_WORDS.restartsChecks`), and the note about a passed early run names the squash subject and body, no longer the title (`BATCH_OPEN_WORDS.replacesPassedTrial`).
- The Batched pull requests runbook's Careful section and its `batch-repair` skill say to keep the squash subject and body once a held batch's early run started, and that a new title beside them restarts nothing.

Homes: `BATCH_OPEN_WORDS` owns the tool answers, which are served only where they apply, and the runbook owns the repair procedure. The fixed context does not grow.
