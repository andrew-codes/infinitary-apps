# Tests near their time limit

Repo rule: this is how this repository's changes are checked, and no app behavior reads it.

A test that passes just under its time limit fails later,
in a batch or a release that holds other changes.
So a change's own check fails when the slowest passing run of a test used more than 85% of its limit (`nearLimitLines` in `scripts/near-limit.ts`),
and names the test,
what it used and its limit.
Split the test or make it do less work.
A test `docs/test-cohorts.md` covers takes the limit that page's "Budgets" rule gives.

- **An edited unit test**,
  over the three rounds the branch check runs of its file on Linux (`docs/testing/edited-tests.md`),
  once all three passed.
  Its use is read on the clock its limit reads,
  the load clock,
  which our patch to `@vitest/runner` keeps in each passing test's report;
  a report's own duration is wall time and counts the test's hooks.
  A file that keeps its rounds on a Mac is not read.
- **An iPhone, iPad or Duo part** a branch's own `phone.yml` request ran,
  edited or not,
  in each of its passes.
  Its use is the time `xcodebuild` prints for each test,
  and its limit is the part's deadline rounded up to a whole minute,
  as XCTest rounds it (`phoneLimitUses` in `scripts/phone-test-plan.ts`).
  The phone release's call,
  `main`'s runs,
  a starved request and a local run print the same lines and fail nothing,
  since they hold other changes or are slow on purpose;
  a run that grades budgets reads none,
  because its tests keep Xcode's own allowances.
  A part on the Mac has a deadline for its whole command and no limit for each test,
  so it is not read,
  and neither is an Android part,
  which has no limit of its own.

The line is at 85% because the check should stop at most 1 change in 20:
counted from passing runs,
80% would have stopped about 6 changes in 100 and 85% about 2.
