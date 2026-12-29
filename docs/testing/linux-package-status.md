# The Linux package status

A change that edits how the Linux packages are made or checked cannot merge until `linux-packages.yml` passed at its version (INF-17854's answer).
It exists because INF-16590 changed how the package checks install, asked for no run, and its first real run was an alpha, which stopped on five package checks.

The files that ask for the run are `PACKAGE_FILES` in `scripts/linux-package-status.ts`.
An edit of `electron-builder.yml` inside its `mac` or `dmg` section alone asks for nothing.

## How it holds

The branch check's `journeys-list` job runs `scripts/linux-package-status.ts`.
When the change edits a listed file, the last job `hold-for-packages` posts the commit status "Linux packages the change requests" failed once the other branch check jobs passed.
The status names the request to make and a file that asks for it.
It is failed for the reasons the journey request's is (`docs/testing.md`, "What a task branch requests"), and is never a code fault.

## The request

Request `linux-packages.yml` on the task's branch, with no `ref` input:
`POST /repos/{owner}/{repo}/actions/workflows/linux-packages.yml/dispatches` with `{"ref":"<branch>"}`.
Once every build and install check passed, its last job posts the status success on the version it ran on.
A run that packaged another version than its own posts nothing.

A later version keeps the newest pass when no listed file differs from the passed version, read tree to tree.
A rebase that brings in main's newer packaging therefore asks again.
Unlike the journeys, a held batch's fix asks too, since the batch's own run builds no Linux package.

The status does not catch a filled image that goes stale later (`docs/linux-packages.md`, "The images").

## Permissions

`journeys-list`, `hold-for-packages` and `linux-packages.yml`'s last job write the status, and `tests/linux-package-status.test.ts` holds their conditions.
`release.yml`'s `linux` call grants `statuses: write` only because GitHub refuses a run whose call grants a called job less than it asks, a skipped job included.
