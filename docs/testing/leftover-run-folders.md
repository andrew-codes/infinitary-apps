# A run folder an ended run left

Repo rule: this is how this repository's test runs start and end, and no app behavior reads it.

Each run's private temp folder is `infinitary-runs/<kind>-<process number>-…` in the computer's own temp folder,
and the next run on the computer clears the ones whose run has ended (`tests/helpers/runTempRoot.ts`).

- A folder in it that a test made read-only is opened first, never through a link, so it goes too.
  A test does that on purpose to have a write refused, and one that fails or is killed before it opens the folder again leaves it so.
  On a Mac Node's `rmSync` then reports ENOTEMPTY on the whole run folder, though nothing still writes there.
- A folder that still cannot be cleared stops no run: the run prints `Could not clear <folder> (<error>); kept it for the next run.` and starts its tests.
- The run whose own test left a folder read-only names it as its leftover and clears it, as it does any other.
- Runs started together clear the same folder safely, and one whose shared `infinitary-runs` another run has just removed makes it again.
- A run renames an ended run's folder to `swept-<its own process number>-<the folder's name>` before it clears it.
  Clearing holds the folder open, which is how a run finds a program left there and ends it, so without the new name a second run ended the first with its tests unfinished.
  The first run to rename the folder clears it, and the others leave a folder with a live run's number alone.
  A folder it cannot clear gets its name back; one whose clearing run was killed carries that run's ended number, so the next run clears it.
- A program holding only the folder's `.scratch-folders.jsonl` open is another run reading that list before the rename, and is left alone.
  Every read and write of the list opens and closes it at once, so no leftover program keeps it.
- A run that cannot list the programs holding its folder keeps it too and fails no run, as on a very busy Mac.
  It prints which listing failed and why, such as `lsof timed out at its 20000 ms limit`, beside the folder it kept.
  The next run's sweep ends a program still there and fails naming it.
  So a case of `tests/run-temp-root.test.ts` that expects a leftover program reads it from the run that listed them: the fixture run, or up to three plain runs after it.

`rmSync` waits between its `maxRetries` tries only for whole seconds: with the default `retryDelay` of 100 ms it tries again at once.

`tests/run-temp-root.test.ts` drives each of these through real runs, the folder nothing can clear on a Mac alone.
