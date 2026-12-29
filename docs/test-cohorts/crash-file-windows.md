# The crash folder's Windows test

`src/main/crashFile.windows.integration.test.ts` bundles the app's crash files and its delete with esbuild, runs them in a real Electron, and has Windows delete their folder.
It runs only on Windows, in the Windows check's tests job (`.github/workflows/windows.yml`).
Its budget is 120 s, 60 s of it for the run; on hosted Windows it takes about 0.3 s.
