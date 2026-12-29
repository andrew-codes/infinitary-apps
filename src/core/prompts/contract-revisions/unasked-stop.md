# A stop signal nobody asked for is told

An outside request: a crewmate stopped a dev server by stopping every process tied to its port, which stopped Infinitary too, and the app stayed down until its window was opened again.
The first mate's run now starts again after a stop signal the app did not ask for, and the start after it says so.

What the first mate is now told:

- A new wake, `unasked-stop`, goes once per stop: the signal, when it came, how many came within the hour, whether the run stayed stopped, the turns it cut (whose guidance runs again by itself) and the background jobs it cut. It says only that Infinitary has no record of anyone asking, since a log out reads the same, and that a shutdown most likely sent it when the computer has started again since. It asks the first mate to steer the crewmate whose command sent it, and to show no card unless it keeps happening.
- The `job-exit` wake of a job such a stop cut says the command may have sent the signal, and to check that it stops only its own processes before running it again. It replaces "run it again if you still need its result" for those jobs alone.

Homes: the `unasked-stop` wake (`unaskedStopWords`) and the `job-exit` wake (`renderJobExit`).
The fixed context does not grow; the wake costs about 130 tokens, and about 20 more for each turn or job it names.
