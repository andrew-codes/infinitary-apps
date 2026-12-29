# The job order stand-ins

A change to the jobs, needs, conditions or outputs of `release.yml` or `batch-checks.yml` runs a stand-in of that workflow on GitHub before it merges.
Only GitHub says which jobs a condition starts.
A test's own copy of that rule passed while alphas 249 to 252 published nothing: a new stable-only job made GitHub skip every job behind it on an alpha.

`scripts/generate-job-order.ts` writes the stand-ins: `release-job-order.generated.yml`, `batch-job-order.generated.yml` and `job-order-called.generated.yml`.
`pnpm check` refuses a stale one, so run the script after such an edit.
`.gitattributes` leaves them unmarked,
so two changes that clash in one are combined only once one of them is rebuilt:
a batch could not write a kept stale copy again ([Stale generated files](stale-generated-files.md)).
Each job keeps its id, needs, condition and outputs.
Its steps only write the outputs the caller gives, a called workflow is one empty job, the `stop` jobs are left out, and `github.ref` is the caller's to give.

## A job told to fail

A job the caller tells to fail skips, and the conditions behind it read its result as `failure`.
A real failure would turn the change's own check red, and GitHub reports a failure it tolerates (`continue-on-error`) as `success` to the jobs behind it.
A skip makes `success()` false behind it as a failure does.
`failure()` would tell the two apart, so the generator refuses a condition that calls it.

## What runs, and when

The branch check's code checks ask for the stand-ins when the version changes what the check reads:
one of the stand-ins, a script in `SCRIPTS` of `scripts/job-order-status.ts` (the generator, the checker and what they import), or `ci.yml`'s job order parts.
Those parts are the step "Find job order changes" and its output, the `job-order-*` jobs and the `job-order` job; an edit elsewhere in `ci.yml` asks for none.
A branch built on a batch's or practice version,
as a held batch's repair is,
asks for them too,
measured from that version,
so only its own commits count;
the batch's own checks run none,
so a repair that edits a job order runs them only here before it merges.
`ci.yml` then runs a rolling alpha, a stable, an alpha whose Linux packages fail, and a batch whose hosted Mac lane needs its retry.
`Job order (Linux)` compares which jobs ran and skipped with each kind's list.
A new job joins the list of each kind that must run it, in `ci.yml`'s `job-order` job; a kind that skips it needs no edit.
The stand-ins run where the branch check's jobs do, GitHub's hosted Ubuntu in this project.
Their 55 or so jobs do about three minutes of work in all, but each waits for a machine:
on Dec 26 and 27, 2026, the last ended a median 28 minutes after the code checks did, and up to 94, over 19 pushes.

## A pass is kept

Each new job order runs once before it merges, and later versions of the branch keep that pass (INF-20199's plan, the captain's pick "Start now").
`scripts/job-order-status.ts` finds the newest passed `ci.yml` run of the branch whose `Job order (Linux)` job passed, among its last 30 runs,
and starts no stand-in when nothing the check reads differs between that version and this one, read tree to tree.
A notice, `Job order kept`, names the version and its run.
A rebase that brings in `main`'s newer job order therefore runs them again.

Every doubt runs them again, since nothing later checks a job order before a release:
a run that failed, was cancelled or has not ended, whatever its job order job said,
a passed version GitHub no longer serves, and a run list that cannot be read.
A pull request keeps no pass, since its run checks a merge commit no earlier run names.

## What they do not say

They say nothing about what a step does or about the jobs inside a called workflow.
They say nothing about how secrets behave, such as an output GitHub drops for looking like part of one.
