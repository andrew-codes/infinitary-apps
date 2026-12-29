# A stale generated file on a batch's or practice version

A batch's or practice version can hold a stale copy of a file a generator writes.
Two of its changes each wrote the file from their own base, and a clash only in generated files keeps one copy (`docs/forge.md`, "A clash only in generated files").
The batch's first job writes such files again (`docs/testing.md`, "The swept batch"),
but a practice version never runs that job,
and a change can be told to rebuild on a batch's version before the job has run on it.
Such a version fails `pnpm check` by itself, and so does every branch built on it.

So on a branch the branch check measures from such a version,
a failed step makes `pnpm check` (`scripts/check.ts`) run the batch's generators in the check's own checkout,
then run the failed steps once more (INF-16989).
Nothing is committed, and a `Generated files written again` notice names the files.

- A step that fails for another reason fails again.
- When the generators change nothing, no step runs again, so a step that fails now and then is not hidden.
- A branch measured from where it left `main` still fails on a stale file.
- A plain `ci.yml` request names no version, so its `pnpm check` still fails on one: read its typecheck, and the branch check for the rest.
- An error the first try annotated stays on the run's page, though the job passed.

A change rebuilt on such a version leaves a file `.gitattributes` marks `linguist-generated` as the version holds it, in a clash too, even when its own sources change what it holds.
Running its script there would put the other changes' output in its commit, and reverting that commit alone would then leave `main` out of step.

Any other generated file is regenerated with its script, as on `main`.

A file carries that mark only when the batch can write it again, since the mark is what lets a combine keep a stale copy.
The workflow stand-ins are not marked: the batch's push signs in with its run's token, which GitHub lets change no workflow file ([The job order stand-ins](job-order.md)).

Why only after a failure: the generators take about 40 seconds, and of 90 branch checks read on Dec 27, 2026, 28 ran on such a version and none of those failed.
