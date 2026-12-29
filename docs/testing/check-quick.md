# The quick check before a push

`pnpm check:quick` (`scripts/check-quick.ts`) runs before each push except a conflict repair on a batch or practice version (`docs/testing.md`, "A conflict repair's gate").
It settles the rules that take seconds and that pushes have failed their code checks on, so a second push is not spent on them.
It is not the push's proof: that stays the branch check's code checks on GitHub (`docs/testing.md`, "A push's proof").
It runs no typecheck and no test, takes no place in the heavy-run line, and a CI-mode computer runs it too.

It measures from the change's base, as `pnpm check:changed` does (`changeBase`).
First it fixes what a tool can,
one step at a time:
the catalog layout and the message files (`generate-messages.ts`),
long docs lines (`reflow-docs.ts --write`) and Biome's safe fixes on the changed files.
Then it runs groups of checks side by side:

- The phone generators that read a changed file (see below).
- The release note check (`release-notes-change.sh`,
  once the branch has a commit),
  size headroom,
  pages that grow by files,
  words outside the desktop and phone catalogs,
  and phone files with no owning part.
- Synchronous waits in the main process (`main-thread-waits.ts`), the limits ledger (`limits.ts`), and witnesses for phone ownership (`phone-owner-witnesses.ts`).
- Review records (`generate-review-fingerprints.ts --write --check`), then docs site languages (`docs-site-languages.ts --check`) in the same group.
  The generator can repair stale fingerprints for changes with a record; it never adds a record.
- `second-copies.ts` and `lint-e2e-frames.ts` only when the change touches their inputs (see below).

It exits 1 when a rule is still broken, naming it, or when it changed a file, naming each one: commit them and push.

## Which phone generators run

Each of the seven phone generators has the paths it reads in `scripts/check-quick.ts`.
The card generator is the slowest,
so it runs on the files its hosts are built from,
as it records them in `scripts/phone-card-modules.generated.json`,
with the catalog,
the card runtime,
the fonts and the frame styles.
A file its bundler reads and then drops whole, which that record leaves out, does not run it.
A generator that starts reading a new folder needs that folder added, or the branch check is the first to see it fail.

## Which changes run the two slower checks

- `second-copies.ts` reads non-test, non-declaration TypeScript under `src/`, its ledger, and its check helpers.
- `lint-e2e-frames.ts` reads journeys, fixture owners, product TypeScript and the English catalog.
  The check runs on changes to these inputs or its lint and selection helpers.
- Both run when the package manifest, lockfile or dependency patches change.
  The selection also counts new files, deleted files and both sides of a rename.

## How long it takes

The December 25–26 development review observed runs from 11 to 108 seconds before these checks were added, not a fixed time range for all changes.
The two conditional checks took about 16 and 18 seconds on their own in that review, and the quick check can run them side by side.
Machine load and the generators and checks a change selects affect the total.
