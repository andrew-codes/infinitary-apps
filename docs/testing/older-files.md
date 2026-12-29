# The older files a branch check reads

A pushed branch's checkout holds every commit but only the pushed commit's file contents (`docs/testing.md`, "A pushed branch").
Git downloads a missing older file when a step reads it,
with no sign-in,
since the checkout saves no token,
and GitHub refuses some unsigned downloads with a 403.
A refused read fails some steps and misleads others:
the second-copies check then compares with nothing,
and the Release notes and Languages on main steps take it for a merge conflict and read the branch without `main`.

So the `Find the change's base` step (`.github/actions/change-base`) downloads those files with the run's token before any other step reads one.
Every job gets the files that differ at the change's base, `CHANGE_BASE`.
The code checks, which set the step's `main-files` input, also get the ones that differ where the branch left `main` and at `main`'s current version,
and the ones at `SIZE_BASE`.
A download refused three times fails the step with an `Older files unread` error, so the check is run again.

A request for a version's edited tests (`edited_rounds`) uses no base step: its own checkout downloads the files that differ at the version's base the same way, before it drops the token.

A new step that reads a file at another commit names that commit to the base step's list, or it downloads the file unsigned.
`tests/release-workflows-change-base.test.ts` holds each commit on the list, and `tests/edited-rounds-checkout.test.ts` the request's checkout.
