# Kept jobs and stops in a first mate's move

A first mate's move carries `kept/jobs.json` as part of the record (`RECORD_ROOTS`,
`src/core/homeMove/record.ts`),
and leaves each task's `crewmates/<task>/stops.json` and every kept folder where they are (docs/leftover-programs.md,
"A first mate's move").
The destination sets its own earlier `kept/jobs.json` aside in `moved-away/<move>/` with the rest of its earlier record, and the old home sets its file aside there too once it moved.
On the old home,
each task's `stops.json` goes from `moved-away/<move>/crewmates/<task>/` to `work/tasks/<task>/` in its work folder,
a task folder like any other there;
an older build reads it as one,
and its home closes it as a leftover.
A job's `computer` field keeps its shape: the old home's own jobs name the device entry it made for itself, and the destination's name null.
A move needs both computers on the same version, so neither side reads the other's record on an older build.
A record an earlier version set aside on the old home keeps its copy of each task's stops, which that move also carried to the destination, and nothing takes them from there.
The format revision stays at 1.
