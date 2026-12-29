# The sign-in app probe's budget

The case of the pages that close takes 9 s on a Mac on top of the budget below, since a Mac takes over a second to show and close each of its five windows.

| File | Depends on | Budget |
| --- | --- | --- |
| `src/main/host/chrome/chromeReach.integration.test.ts` | the installed Google Chrome against a local site, a program listening on another port of this computer and the real connection guard; skipped where Chrome is not installed (a probe; the full check runs it in its Mac lane, `scripts/mac-unit-tests.ts`) | 15 s (about 0.5 s a case on Linux) |
