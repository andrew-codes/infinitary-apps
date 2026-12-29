# A requested check whose change ended

Repo rule: this is how this repository's requested checks end, and no app behavior reads it.

A request can wait in line for a machine for up to a day, after which GitHub cancels it.
A newer request of the same selection replaces it (`docs/testing.md`,
"What a task branch requests"),
but a merged branch never asks again,
so nothing replaced a request it left waiting (the captain's "do we have jobs in the queue that are no longer needed?").
`scripts/ended-requests.mjs` holds the rule for ending such a run, for `phone.yml`, `android.yml`, `journeys.yml` and `verify.yml` alike, and two things call it.

## Its change merged

`ended-requests.yml` runs on every push to `main`.
It cancels each request that still waits on a task branch whose change `main` now holds, whatever version of the branch it checks.

- A batch writes each change again as one commit, so the change is found by its content (`landing`).
  One commit of `main` leaves every file the branch changed as the branch has it or, where another change edited the same file, gains and loses the same lines there.
- The change is what the branch adds over `main`, or over the batch or practice version it was rebuilt on.
  Files marked generated are left out, since a batch writes them again.
- A branch it cannot match keeps its place in line: one built on another change's branch, one a batch's repair changed on the way in, and one that shares its version with another task branch.
- It leaves a run with a job at work, which the next push to `main` reads again, and a request made after the change merged.
- It leaves every run on a `tmp/` branch, whose name says no task, on `main` and on a batch's branch.
- It never reads a run of a release, an alpha, a batch or a push.

Started by hand on `main`, it is a dry run whose summary says what it would cancel.

## Its task closed any other way

A crewmate registers a stop with each request of those four workflows, on a `tmp/` branch too, once GitHub answers with the run's address:

```sh
infinitary-stops-axi add --label "the requested phone check, if it still waits" 'node scripts/ended-requests.mjs https://github.com/<owner>/<project>/actions/runs/<id>'
```

The app runs the stop when the task closes for any reason (`docs/leftover-programs.md`), through the computer's own `gh`, and it cancels the run only while its jobs all still wait.
A stop GitHub refuses, as while the sign-in's hourly allowance is spent, fails and stays with the task's leftovers, and the run then waits until GitHub ends it.
Drop the stop once the run ends.

`tests/ended-requests.test.ts` reads every kind of branch after a batch the app's own combine made, and runs the workflow's own step over every kind of run.
