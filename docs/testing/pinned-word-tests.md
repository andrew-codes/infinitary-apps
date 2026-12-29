# Tests that pin words a distant file decides

Two links in `scripts/unit-reach-links.ts` select a test that pins a file's words but sits more than two imports from it:

- `src/core/axi/servedAppCommands.ts` selects `src/core/core.lineWait.test.ts`, which pins a command name the started core serves the first mate.
- `src/shared/showActions.ts` selects `src/core/pi/cardTool.test.ts`, which pins the refusal that lists its Settings section names.

`tests/unit-reach.test.ts` holds both.
