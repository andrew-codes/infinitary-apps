# A Mac lane's and a Linux journey group's own confirm in a batch

A failed Mac lane (the unit tests,
the parallel and desktop journeys,
and the replay and package job's journeys) and a failed Linux journey group of the swept batch run their failed files again as soon as their tests fail,
while the other checks run on.
The batch's sweep and its hosted Mac retry pass `confirm` (`verify.yml`, `source-journeys.yml`); a request's calls do not, and an alpha's pass `confirm_in_group` and `confirm_lanes_in_group` instead.
The job reads its own test log (`scripts/group-confirm.mjs`) and runs the files it names three rounds with no retries on the same machine and version (`scripts/batch-confirm.ts`),
so the thirteenth desktop group confirms on the project's Mac.
The job stays failed whatever those rounds answer,
unlike an outside pull request's (`../testing.md`,
"An outside contributor's pull request") and an alpha cut's (`../alpha.md`,
"Failed alpha checks"),
whose jobs pass when every round does.
The watch and the `failures` job read the answer from the confirm step,
by its name (`scripts/batch-stop.mjs`,
`JOB_CONFIRM_STEPS`),
and a job whose step ran is not run again later,
whether it passed or not.
A job whose own log gives it nothing to run again, such as a run its time limit stopped, is left to the later confirm.
A failed round's evidence is kept for 7 days as `confirm-failures-mac-<lane>` or `confirm-failures-linux-journeys-<lane>-<group>`.
The last job's verdict over every way these jobs, the test groups and the other checks can fail together is held by `tests/batch-job-confirm.test.ts`.
