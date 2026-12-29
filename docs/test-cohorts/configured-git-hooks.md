# Hooks set in the Git configuration

`src/core/workspace/gitHooksOff.integration.test.ts` keeps vitest's 5 s default (Mac slowest case 1.2 s).
It runs real git at the run's own priority: throwaway projects with a refusing hook in the person's settings, driven by a crewmate's shell and by the app's own git.
