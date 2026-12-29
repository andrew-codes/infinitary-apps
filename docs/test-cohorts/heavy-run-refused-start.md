# A heavy run refused a process

`src/core/placed/loadRefusedStart.integration.test.ts` runs the real wrapper, launcher and native supervisor behind a stand-in launcher, with no task channel, in a budget of 150 s a case.
A process limit that one shell sets for its own children has the system itself refuse their starts,
so nothing outside a run is refused;
it needs an ordinary account,
since Linux never holds root to that limit.
Its cases are the bounded orders of answers and refused starts,
24 runs each sent a termination signal at its own moment,
a hangup and a termination while a claim is held,
and a run whose program itself is refused, which only Linux can then let start.
A Mac's bash 3.2 ends at once at a refused start and Linux's bash first tries again for 15 seconds, so the file is on the Mac lane's list too, which runs more orders than Linux.
