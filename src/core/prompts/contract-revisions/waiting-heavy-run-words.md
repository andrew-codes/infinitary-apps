# A job whose heavy run still waits in its line is not called running

Outside issue #516, reproduced in INF-11765: a heavy install waiting in its computer's line for memory was called running in its crewmate's check-back reminders and in the first mate's crew line, though the line held it waiting for over an hour.
The words now read the task's heavy-run line beside its oldest shell or client job (`crewJob`, `jobWakes.ts`).
While the run that job declared waits in its line, the first mate's crew line says `job: waiting in line since <time>: <command>` and `crew_status` says `job: waiting in line <duration>: <command>`, in place of `running`; a job whose run was admitted, or that declared none, reads `running` as before.
The crewmate's `timed-wait-over` steer and `check-back-ask` say the job has not started yet, how long its heavy run has waited in which computer's line, how many runs wait ahead and what it starts once, and the steer asks the crewmate to stop it if it no longer needs it in place of judging its progress; their facts carry `waiting` for it.
The two-hour job bound's wake is unchanged: it already does not come while a run of the task waits in its line (`quiet-line-wakes.md`).
Its homes are the crew line, `crew_status`, and the `timed-wait-over` and `check-back-ask` wakes. The fixed context is unchanged, since the words appear only while a run waits.
