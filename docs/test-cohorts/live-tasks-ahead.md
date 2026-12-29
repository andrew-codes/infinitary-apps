# The start's read of its live tasks

`src/core/core.liveTasksAhead.integration.test.ts` is in the integration cohort, since it starts the whole core over a record written first.
It puts in order the start's read of its open tasks on the database thread and its first list of them.
It does the same for the closed tasks its idle sweep and its first board read.
Its budget is 60 s, including the boot.
