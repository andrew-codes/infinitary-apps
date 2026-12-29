# A queued task's wait line says when it starts

The captain picked, from an audit of the app's screens, that a task queued for a set time says when it starts instead of when its wait began.
The first mate's reads share that line, so an unstarted task's `crew_status` gate and `tasks` waiting line now read "Starts <month, day and time>" where they read "Waiting for its start time · since <when it was set>".
`hold` beside it still gives the same time with its zone and its reason.
A task whose start failed keeps its Could not start line.

No prompt, tool name, description or parameter changes, and the fixed context costs nothing more; a waiting row is a few tokens shorter.
