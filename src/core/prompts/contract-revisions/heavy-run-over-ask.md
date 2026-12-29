# A run past its ask wakes its crewmate

INF-17878, the captain: "if a crewmate asked for A, but used much more than A, we should automatically nudge the crewmate to do something about it", with the answers "Twice its ask: small overruns too, eight times the nudges" and "Memory, graphics and processors, like asking for 2 and using 8".
A voice run that asked for 9,000 MiB filled a 48 GB Mac with 36 GB, most of it graphics memory that resident memory leaves out, and nobody told its crewmate.

What a crewmate is now told:

- A new crewmate wake, `heavy-run-over-ask`: when its running heavy run has held at least twice its declared memory for a minute, or averaged at least twice its processors, and 2 more, over five minutes, the crewmate hears once, and again at 2, 4 and 8 times that.
  It names the computer, the run's hold, what it uses and declared, both ways on (cancel it and start again with a limit, or leave it and declare more next time), asks for which in the next report, and says the app stopped nothing.
  When the app moved the command the crewmate waited on to the background to deliver it, one more sentence says so.
- The line a run ends with says `summed memory, graphics and compressed memory included,` in place of `summed resident memory` where the computer reads it, which is a Mac.

What the first mate is now told:

- The memory warning's facts carry `heldBytes` for a share or machine on a Mac, and one sentence, served only then, says to name that figure and not `residentBytes`.
- Before: "Name the measured fseventsd footprint separately from task and unattributed resident memory; these figures are not additive."
- After: "Name the measured fseventsd footprint separately from task and unattributed memory; these figures are not additive."

Homes: the crewmate's words, `JOB_WORDS` in `src/core/orchestrator/jobWakes.ts` and `peakLine` in `src/core/axi/loadCommands.ts`; the first mate's, `NOTICE_WORDS` in `src/core/orchestrator/noticeWakes.ts`.
The first mate's prompt and tools are unchanged, so its fixed context does not grow.
