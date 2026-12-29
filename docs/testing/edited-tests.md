# Where edited tests repeat

Repo rule: this is how this repository's changes are checked, and no app behavior reads it.

Every edited Vitest file runs three fresh rounds with no retries in the branch check on hosted Linux,
whichever cohort it is in,
a probe or a browser test included,
and the check ends its rounds at the first failed one (INF-17739,
the captain's pick "Repeat on GitHub,
start now",
which replaces his INF-2273 override for these files),
except on a conflict repair (`docs/testing.md`,
"A conflict repair's gate").
Why: on Dec 24 those rounds were 36 of the 156 runs waiting in the Mac mini's heavy-run line, a median 93 minutes each, and 17 finished changes waited on nothing else.
The trade: a portable test unstable only on a Mac shows later or not at all.
An edited file hosted Linux cannot prove keeps its three local rounds too,
and the output of both names it with why (`linuxCannotProve` in `scripts/unit-repeats.ts`):
one on the Mac list,
a Windows-only one (`.github/windows-tests/`) and one of `LINUX_SKIPS`,
whose every case skips there.
The hosted rounds fail an edited file that passes no case on Linux and is in none of those lists, so no file goes unproved without a word.
Before its tests start,
each machine ends its checkout's history at the version under test,
as the swept batch's checkout does (`endHistoryAtHead`),
so a test that copies the project from its checkout finds every file it needs.
Three passing rounds still fail an edited test whose slowest one came too near its time limit (`docs/testing/near-limit-tests.md`).
A local round also runs each unedited Mac-listed file that reads a changed file, once.
`pnpm test:repeats --base origin/main --workers <declared workers>` runs only those local rounds,
names the files it leaves to the branch check,
and asks the load line for nothing when none is left;
it uses the existing changed-path reader and stops at the first failed or interrupted round without retries.

## Edited tests of a version already pushed

A branch pushed before its branch check repeated edited tests needs no rebase and no new push.
Request `ci.yml` on `main` with `{"ref":"main","inputs":{"edited_rounds":"<full commit>"},"return_run_details":true}`:
it checks out that commit,
runs three rounds of each test file it edits since it left `main`,
and one of each unedited probe that reads its changes,
with the requested run's own scripts,
on as many machines as they fill (`node scripts/unit-repeats.ts --owed`).
Its checkout downloads,
with the run's token,
the files that differ at the commit's base,
so reading the older lockfile and listing the changed files download nothing unsigned (`docs/testing/older-files.md`).
It marks that commit with the status `Edited tests, three rounds`: pending while it runs, then passed or failed, so every check the commit already passed stands beside it.
It reads the Windows-only tests from the commit's own `.github/windows-tests/` beside main's,
so a test file the commit adds there is named as left to the Windows job,
whose cases skip on Linux,
and the other files still run their three rounds.
The rounds of a file hosted Linux cannot prove, and an unedited Mac-listed reader's round, are still owed on a Mac.
A change that needs its rounds before its own branch is pushed,
as when a careful review reads that proof first,
pushes the exact commit to a short-lived `tmp/` branch (`docs/testing.md`,
"A diagnostic branch"),
whose push starts no branch check,
makes the same request for that commit,
and deletes the branch once the run ends;
the status stays with the commit,
so the later push of the same commit to its own branch carries it.
A branch that holds this rule needs no request: each push's branch check runs the rounds.
A branch built on another change's version, or on a batch's, repeats the test files of everything it adds to `main`.
`tests/unit-repeats-workflow.test.ts` holds the request to its own jobs and the status to every way they can end.
