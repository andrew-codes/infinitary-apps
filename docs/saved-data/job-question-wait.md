# When a turn left a job running

A task's execution record keeps `jobLeftAt` in `turn_json` from a turn that ended with a background job running and no word of when its crewmate looks again until the next turn starts (`docs/report-sort.md`,
"A check-back on a running job").
A record written before has none: it reads as a task with no question to ask, since an older build asked as the turn ended.
An older build ignores the field and drops it the next time it writes that column,
so the question about that job is asked only after another turn ends with it running;
the job's own bound still wakes the first mate.
