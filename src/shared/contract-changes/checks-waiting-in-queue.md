A check in a task's checks reading, and in a crewmate's check facts, may carry `queued: true` with `queuedAt`, when the host it ran on had created it at that time: its CI has not started it, so it reads as waiting in its CI's queue rather than running.
A batch's checks reading may carry `queued`, how many of its unfinished checks have not started, and `queuedSince`, the earliest time one of them was created.
An older side reads such a check as pending and running, as before, and ignores both batch fields.
