# How a Claude client's tasks ended

A computer that runs work keeps with each background task's row how the client says it ended,
by the rules the home keeps too (`JobEnds`, `src/core/session/conversationRules.ts`; `docs/inbox.md`).

As this computer stops, it marks each task still running as one nobody saw end,
and replaces the mark with the client's own word as the client goes.
A stop cut short leaves the mark, which claims no more than was seen.

A task that ends while this computer's update holds the conversation is told to the home at once.

Where the output is, how the task ended and when it started (`output`, `outcome`, `unseen`, `paused`, `startedAt`) go only to a home that lists `job-real-ends`.
An older home hears the same end without them.

A foreground command that the client moved to its background after two minutes is such a task too.
This computer's own client version decides whether that happens ([Claude client](../claude-client.md),
"The crewmate on Claude").
