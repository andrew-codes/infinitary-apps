# The folder watch program

`src/core/folderWatch.integration.test.ts` has the 5 s default budget and runs its cases on a Mac only.
It runs the shipped folder watch program (`docs/fseventsd.md`, "The app's own folder watches") on real folders, ends it and sees it start again, and has a stuck run hear its force stop through one.
It never restarts the file change service, which every program on the computer shares.
