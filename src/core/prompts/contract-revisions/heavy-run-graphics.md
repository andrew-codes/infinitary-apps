# A run that fills the graphics chip wakes its crewmate

INF-17878's approved plan, with the captain's answer "Memory, graphics and processors, like asking for 2 and using 8".
A Mac lagged for the person at it while a heavy run kept its graphics chip 95 to 99% busy; its processors were 72% idle, and nothing told the run's crewmate.

What a crewmate is now told:

- A new crewmate wake, `heavy-run-graphics`, once for a run: for a whole minute the graphics chip was at least 90% busy, someone used that computer, and the run's programs made up at least half of that use.
  It names the computer, the run's hold, how busy the chip was and how much of that was the run, and both ways on: stop it where little is lost and set a check-back for a time the person is likely away, or keep going if they asked for it now.
  It asks for which in the next report and says the app stopped nothing.
  When the app moved the command the crewmate waited on to the background to deliver it, the over-ask wake's own sentence says so.

What the first mate is now told: nothing new.
Its memory warning leaves a task's share of the graphics chip out.

Home: the crewmate's words, `JOB_WORDS` in `src/core/orchestrator/jobWakes.ts`.
The first mate's prompt and tools are unchanged, so its fixed context does not grow.
