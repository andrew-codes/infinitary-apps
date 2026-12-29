# Long tests close their databases as they go

The app compiles a statement each time it runs one.
SQLite holds that memory outside the JavaScript heap until the statement's database closes, and nothing prompts V8 to collect it sooner.
So a test file that checks thousands of cases closes its database as it goes and opens a fresh one, 500 cases at a time in `src/core/tasks/taskStays.bounded.test.ts`.

Four files that kept theirs open to their end held 5.4 to 9.1 GB each on GitHub's hosted 4-core, 16 GB Ubuntu runner.
A worker is replaced only between files, at the 2 GiB share `docs/test-cohorts.md` describes, so nothing stops one file from growing past it.
Once the measured times put the four in one unit group, a merge batch's check lost its runner twice with no failed test.
