# A waiting move off a refused model

A started task's switch that waits for its crewmate's turn (`model_switch`, `docs/task-record.md`, "Switch to another model") may carry `offRefused: true`:
the first mate asked to move the task off a model its account kept refusing (`docs/inbox.md`, "Stuck at its provider").
It is an optional key inside JSON the record already keeps, so it needs no migration and the format revision stays 1.
A switch saved before the key existed has none and runs as it did.
An older build strips only the key, so it runs that switch as a move to another provider, and refuses it when none can take the task.
