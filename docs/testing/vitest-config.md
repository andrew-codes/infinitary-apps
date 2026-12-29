# The Vitest config and its projects

`vitest.config.ts` merges `shared`, the settings every project takes, into each project it lists.
A project never names `extends: true`:
Vitest then runs the whole config file again for it,
which compiles every language's catalog once more.
`tests/heavy-run-place.test.ts` counts one run of the config for each start of Vitest.
