# The daily phone run on main

Repo rule: once a day every phone part runs on every device its row names, on main's newest version (DOP-535, the captain's "Nearby parts, plus every part once a day on main").
A branch's request runs only the parts near its change (`docs/testing/nearby-phone-parts.md`), so this run finds a break in a part no branch ran.
It brings a phone check back to main, which INF-2492 had removed.
No merge, batch, alpha or release waits for it or reads it, and the phone release keeps its own full run before each TestFlight upload.

`phone-daily.yml` starts a few minutes past 3 AM Pacific, and by hand.
It calls `phone.yml` as the phone release does, at the ordinary priority.
The same check took 11 jobs and about 3.3 Mac-hours in the 0.35.0 phone release.
A run that is still going when the next day's starts holds it until it ends.

## A day it skips

`node scripts/phone-daily.ts choose` skips the day in two cases:

- no phone input changed since the last full pass, a run on main of this workflow or of `ios-release.yml` in which every dealt job passed;
- a phone release already ran every part at this version, whether each passed or failed, since a failure there stops that release and is its own repair.

An unreadable record skips nothing.

The run compares commits, which hold no generated phone file (`docs/testing/phone-files.md`).
So beside the phone check's own inputs it counts what those files are written from:
the files `scripts/phone-card-modules.generated.json` lists,
`src/shared/i18n/`,
`docs/contract.json` and `.claude/skills/infinitary-design/tokens/`.
The same list decides which changes a break names.

## A failure

The run's last job starts `phone-daily-result.yml`, since a run can rerun its failed jobs only after it ended.
`node scripts/phone-daily.ts result` reads each failed job's log for the parts that failed:

- a part that failed once runs once more, with GitHub's rerun of the failed jobs, which skips the parts that passed;
- a part that passes its rerun is a flake, which the run's words name, and the run ends green;
- a part that fails its rerun is a break: `phone-daily-result` fails, and its log names each part and device, and the changes merged since the last full pass that changed a phone input.

A part can fail for the first time in the second attempt, when the first ended before that part started, so a run has at most three attempts.
A job GitHub never gave a Mac is neither a pass nor a failure, and the next day's run covers it.
Every reading also says how much Mac time the run took and how long its jobs waited for a Mac.

## The task a break starts

An Automation rule on GitHub's "A workflow run fails", filtered to workflow `phone-daily-result` on branch `main`, starts the repair.
It never watches `phone-daily`, whose first failure may be a flake.
Its prompt:

> The daily phone check of main found a part that failed twice.
> Read the failed run's log: it names each broken part with its device, and the changes merged since the last full pass.
> For each part that an open task already names as broken on main, add this failure to that task and start nothing.
> For the parts no open task names, start one task whose title and goal name those parts, their devices and those changes.
> Its work is to find which change broke them and fix forward, never to weaken or skip the check.

`tests/phone-daily.test.ts` holds what follows each attempt, and `tests/phone-daily.integration.test.ts` runs both commands.
