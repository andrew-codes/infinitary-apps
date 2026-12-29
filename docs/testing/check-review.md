# Reading runs for a checks review

Start with [the weekly audit of the pull request check](../testing.md#the-weekly-audit-of-the-pull-request-check) for the workflow order, attribution and selector commands.

Read recent audit decisions and their build tasks first to see what shipped and whether it caught anything.
Search the task record by the failing batch's full `head_sha`, run or test name; the repair often identifies the culprit and shows whether it fails alone.
Development reviews can supply the owner and links, but a batch failure by itself does not prove a composition fault.

Run, job and log reads draw from [one GitHub hourly allowance](../forge.md#sharing-the-calls-that-are-left) shared by the whole crew, `gh` and the job placement service.
`gh` and the job placement service stop at 5,000 calls on that count.
Spread large reviews over several hours.

List runs once from `/repos/infinitary-labs/infinitary-apps/actions/workflows/<file>/runs` with a `created` date range and pages of 20 or fewer.
Save the filtered lists in temporary storage and share them with helpers instead of listing them again.
Keep the run ID, attempt, event, head repository, branch, SHA, timestamps and conclusion.
Read job lists with `infinitary-forge-axi workflow --run-id <run>` only for runs the review judges.
Download logs with `--job-id <job>` only for jobs that failed or whose time the review needs to measure.
A green latest attempt can hide a failed first attempt, especially on a release; look at the earlier attempt and at failed jobs in cancelled runs.
Exclude skipped non-batches in `batch-pull-request.yml` even when an outside fork uses an `inf/` branch name.
For the iOS release path, TestFlight precedes submission: `ios-release.yml` is `Infinitary to TestFlight`, with `Infinitary <version> — TestFlight` or `Infinitary <version> — check build <build>`.

Separate the branch check with and without its parallel journey call, and separate versions that say `Checked in the batch` from ordinary checks.
Check the hand-dispatched `journeys.yml` run against the same version's branch check before counting separate proof or a new catch.
Measure wall time from push to last completed check and runner time from each job's start and finish; read step times from timestamps in the job detail or log.
Compare passing first attempts like for like and report the sample; if the journey share changes, check the chooser on changes from each period before attributing the difference to CI.
When assessing a trim, distinguish unique coverage from earlier feedback: size headroom is not repeated by the swept batch.
When pricing an addition, count how often its paths change on `main` in the window with `git log origin/main --since=<start> --until=<end> -- <paths>`.
Say whether a journey row adds a file to an existing job or starts a run that would not otherwise exist, and distinguish runner minutes from time on the last-finishing path.

For one isolated culprit commit, its parent is the base for a selector replay; for the original branch check, take the base from `Find the change's base` instead.
If the versions differ, use a disposable checkout for the historical selectors, and use the current worktree's selectors on the same commit pair for the comparison.
If a test is missing from the selection, check path gates and platform eligibility before proposing a reach or request row.
A failed version followed by a later version that passes or fails the same way is evidence to inspect,
not proof of a catch:
compare the changed code and the base,
including what happens in separate journey requests.
Name what you could not prove rather than attributing a fault to a change based on a run conclusion alone.

INF-13327 sets aside broad branch probes, running Mac-only coverage on Linux, counting test helpers as zero import hops, and trimming idle parts or browser groups without a meaningful wait saving.
It also sets aside the flaky `run-work-command.spec.ts` and `core.wiring.test.ts` catches,
and the low-yield `task-move.spec.ts` and `secrets-always-follows-elsewhere.spec.ts` requests for turn-authority changes.
A repeat of the same symptom is not stronger evidence on its own; show what changed in the fault, expected coverage or cost.
