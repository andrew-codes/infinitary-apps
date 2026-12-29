The `inf:computer:load` order gains an optional `rebuilds` list: the ids of that computer's tasks whose approved change waits for a rebuild its project's batch line asked for.
A computer that runs work with this change starts those tasks' waiting heavy runs after urgent (0) ones and before high (1) ones, whatever each task's own priority.
Each run in the order's answer, and in every load snapshot, gains an optional `rebuild`, present only as `true` on a run ranked that way.
An older computer reads past the list and ranks those runs by their task's priority alone.
An older home sends no list, so a newer computer's line ranks every run by its task's priority.
