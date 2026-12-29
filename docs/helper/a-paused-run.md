# A run the system pauses

A guard outside the run wakes it when the system pauses it,
and ends a run the background started, once, when nothing in it runs (`docs/run.md`, "When the system pauses it").
It keeps two files in the run's data folder:

- `silence-guard.json` holds when the guard last ended the run and what the home has not heard of yet.
- `guard.log` holds the guard's own notes.
