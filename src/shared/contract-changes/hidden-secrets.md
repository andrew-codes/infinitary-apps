# Hidden secrets

A crewmate's transcript, its whole results and its live words say where each hidden secret stands (`hidden`: the mark's place, its kind and an opaque `ref`), and so does a task's record for its saved reports (`hiddenInReports`).
A new request, `inf:tasks:secret`, answers a window's press with the one value it asks for by a `ref` or by its place in a saved report, or null when the value is no longer kept.
No other answer or push holds a value.
An older window ignores the new fields and draws the marker words, such as `[redacted credential]`, as it did.
A window whose home is older gets no marks, draws the same marker words and never sends the request.
