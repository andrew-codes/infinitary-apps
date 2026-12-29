# The freeze summary carries native stacks

A 48-second main thread stall on alpha.235 reached the `freeze-recorded` wake with one JavaScript name, read after the wait had ended, so its diagnosis could not say which native code had waited (INF-16226's finding, built as INF-16244).
On a Mac the freeze recorder now samples the main thread's native stack in a stall that goes seconds with no JavaScript frame read.

What the first mate is now told, only when the version had such a stall: each sampled stall's length, start, incident and native stack, unfinished and longest first, what a very large byte offset means, and to carry the stacks into the diagnosis brief beside the locations.
A list too long for one message spills whole to a file the wake names, as the locations do.

Home: the wake (`sampledStallWords` in `src/core/orchestrator/noticeWakes.ts`).
A summary with no sampled stall, and a wake saved before this change, keep their words.
No rule is added to the core or any tool, so the fixed context does not grow; a wake with sampled stalls grows by about 120 tokens and the stacks themselves.
No served sentence is removed or altered.
