# How a kept job ended

A job's kept exit (`keptExitSchema`, `src/core/session/conversationRules.ts`) can name its output file, how a client's task came out, that nobody saw its end, and that an update's pause stopped it.
All four are optional, so a row an earlier version kept reads as before.
An earlier version drops them and tells the end without them.

A row can also hold both the stop's mark and an exit, which is then what the job had written when it was stopped.
An earlier version reads such a row as an exit by signal, or as a task that ended with its client.
