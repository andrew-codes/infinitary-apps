# A port reopened while programs start

`src/core/connection/listenPastStarts.integration.test.ts` is in the integration cohort,
since four loops start one real `git --version` after another on the programs' thread for as long as each case runs.
Two cases close a port and listen there again, over and over, until 100 of those programs have ended,
once for paired devices and once for the browser door;
without the wait, about one in twenty of those rounds on hosted Linux finds the port refused.
