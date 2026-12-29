# What the workspace watch selects

`src/core/personal/workspaceWatch.ts` holds the panels service's watch on its workspace, and only the service, `personalExtensions.ts` beside it, imports it.
An edit to it selects the tests the service selects.
The tests that start the service reach what it imports only through both files, one import past what the reach counts.
So a link in `scripts/unit-reach-links.ts` gives each module it imports, such as `src/core/folderWatch.ts`, those tests, and `tests/unit-reach.test.ts` holds it.
