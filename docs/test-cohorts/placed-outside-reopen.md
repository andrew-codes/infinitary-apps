# The budget of a conversation opened again after a cleanup

`src/core/placed/placedOutside.reopen.test.ts` runs real git and the loopback transport on both sides of a placed task, at the run's own priority.
Its limit is 10 s for each test, the placed world's budget.
