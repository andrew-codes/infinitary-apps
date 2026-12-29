# The moved project folder's tests

`src/core/workspace/folderFollow.bounded.test.ts` runs real git over every working copy that follows a project's moved folder and every way the folder can lack one.
It also starts a task on a copy whose repository is gone.
It also runs under Git for Windows in the Windows check's tests job (`.github/windows-tests/folder-follow.yml`).
Its budget is 120 s per case, for a Windows git's start; the slowest case on a Mac takes 3.1 s.

`src/core/dispatcher/projectFolder.integration.test.ts` boots a whole core with its real record and runs real git for a small project per case.
Its budget is 60 s per case, with the core's boot in a 60 s `beforeAll`; the slowest case on a Mac takes 0.7 s.
