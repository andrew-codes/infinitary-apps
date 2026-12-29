# The heavy-run wrapper's own tests

`src/core/placed/loadWrapper.integration.test.ts` runs the real wrapper and native supervisor behind a stand-in launcher, with no task channel, in a budget of 35 s a case.
Its cases are 400 quick runs,
a stopped wrapper,
a wrapper paused just after a signal interrupts its wait,
and on Linux up to 40 runs for each of three signals sent by a real `pkill` while busy programs hold the wrapper's processor.
It is on the Mac lane's list too, since the race its 400 runs look for is in macOS's side of the fork.
