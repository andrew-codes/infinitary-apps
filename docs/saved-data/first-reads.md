# When a pull request version was first read

`userData/forges/first-reads.json` keeps when the app first read each GitHub pull request version (`FirstReads`, `src/core/forge/firstReads.ts`; `docs/forge.md`, "A test run not created yet"):
one JSON object from `<host>/repos/<owner>/<name>#<number> <version>` to the time in milliseconds,
the 1,000 latest versions, 0600.
It may be deleted at any time:
a missing file, one that does not parse and an entry that is not a time each make a version wait at most ten minutes once more.
An older build never reads it.
The database holds nothing of it,
so no migration or saved-data format revision is needed.
