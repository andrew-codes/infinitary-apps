# Pre-push checks for batch and practice conflict repairs

Repo rule:
a conflict repair on a batch or practice version runs no local `pnpm check:quick`,
`pnpm check`,
typecheck or build before its push ([A conflict repair's gate](../testing.md#a-conflict-repairs-gate)).
The GitHub branch check runs `pnpm check` but not the typecheck or build; the batch and any verification the gate requires still run their checks.

1. Run `pnpm install` only if `pnpm-lock.yaml` differs between the old and rebuilt versions of the change, or if a required generator cannot start without an install.
2. Run `pnpm test --focused <test files>` for the clashing files that have focused tests, without `infinitary-load-axi run`.
   The wrapper puts the command in the line that the focused run bypasses.
3. Run `node scripts/file-sizes.ts --headroom --base <commit>` against the batch or practice base.
   It takes seconds, and that branch check skips it.

Among 117 measured rebuilds, 20 changed the lockfile.
Waits attributed to local checks took about four hours, and waits attributed to installs and regeneration took about ten more.
A mistake that the quick check would have caught locally and the branch check catches after the push costs another branch check, about 11 minutes at the measured median.
