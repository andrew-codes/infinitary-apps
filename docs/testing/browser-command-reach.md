# Browser commands a test calls

A browser test calls a browser command by name,
`commands.<name>` from `vitest/browser`,
and Vitest runs that command's function from `tests/helpers/browserCommands.ts` in its own process,
so the helper behind the command is never one of the test's imports.
The unit test chooser counts the modules behind each command the test calls as its direct imports (`scripts/browser-command-reach.ts`):
the module the command is imported from,
or every module a command written in that file calls into.
A change to `tests/helpers/pageGuardMedia.ts` alone therefore selects the page guard's media and capture tests on a branch check, although the browser step skips.
A module that calls a command, such as `tests/browser/loadClock.ts`, counts as a middle module that imports those modules, under the same importer cap as any other.
A change to `tests/helpers/browserCommands.ts` itself is a browser test helper, so the browser step runs every browser test (`docs/testing.md`, "What a pull request runs").
