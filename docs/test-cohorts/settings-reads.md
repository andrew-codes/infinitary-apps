# What the first mate and panels read of Settings

`src/core/core.settings.reads.test.ts` is in the integration cohort, since it starts the whole core, with git at the run's own priority and the login shell.
It reads Settings as the first mate's `app_state` and a panel's `settings.current` answer them, including a kept job recorded with a shell command as its check.
Its budget is 60 s on each boot: the file's own and the second core of its device reads.
