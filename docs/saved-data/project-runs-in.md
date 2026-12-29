# Where crew commands run

The migration `src/core/storage/migration-steps/project-runs-in.ts` adds one nullable column to two tables (`docs/worker-environments.md`, "In the app"):

- `repos.runs_in`: the project's Runs in, `docker`, `podman` or `container`, and null for a working copy.
- `task_execution.runs_in`: the same for one task, written once as it starts, so a later change of the project's setting moves no started task.

Only `RepoRegistry.configure` writes the first and a task's start the second (`TaskStarts.claimForDispatch`, `TaskPlacement.settleRunsIn`), and no published view reads them.
A task in a container also has a clone at its working copy's place with a note beside it,
`<folder>.clone.json` (`src/core/workspace/taskCloneFile.ts`),
the git settings the app reads that clone by in `.clone-settings/<task>` beside it (`src/core/workspace/cloneSettings.ts`),
and `environment.json` in its own folder,
which its close removes.
No older task has any of them, and a copy without the note is read as a worktree.
Every row already there stays null, so each project and each started task keeps its working copy.
A name a build does not know is refused as it is read, and never runs as a working copy.
An older build refuses the profile, because its migration history names a migration it does not know (`docs/saved-data-compatibility.md`, "Before services start").
Dropping both columns and the migration's history row undoes it.
The format revision therefore stays at 1.
