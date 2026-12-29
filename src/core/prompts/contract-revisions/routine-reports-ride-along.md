# Routine reports ride with the first mate's next turn

Issue #1748: the first mate took a full turn for many routine crew reports, each reading a large conversation again.
Part 1 of the plan the captain approved holds a report that asks nothing of the first mate while it is busy, and serves it whole with its next turn (`docs/inbox.md`, "Routine reports ride along").
The captain kept answers the first mate asked for going at once.

What the first mate is now told, in the report wake and only when started work waits on the reporting task: the app itself tells work built on the task's approved version when a newer version is approved, so pass no version move on to that work.
Work that waits on the task any other way hears nothing from the app, so the sentence leaves it out.
In the measured record, 16 of its 36 messages about a moved version repeated the app's own.

Home: the waiting-work sentence of the report wake (`waitingText`, `src/core/orchestrator/reportWakes.ts`).

No served sentence is altered or removed.
No prompt or tool description changes, so the fixed context stays the size it was.
A report wake on a waited-on task grows by about 30 tokens.
