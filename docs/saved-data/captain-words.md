# The captain's words the merge question last read

A task whose record folder holds a session may keep `crewmates/<task>/captain-words.json`, a private file of the captain's words the merge question last read from its sessions and record, with the revision they were read at and a format number (`CrewTranscripts.captainSent`, its one writer, `src/core/tasks/crewTranscript.ts`; `docs/task-card-tabs.md`).
No migration adds it: a profile without it reads each task's sessions once and keeps the file.
A file whose format, revision or shape this build does not read reads as none, and the next read writes it again.
An older build never reads it, and a build that changes the words it keeps raises the format number, so neither build takes the other's words.
It is written to `captain-words.json.next` and renamed into place, and both go with the task's other derived files a week after the task closes (`NEVER_KEPT_PARTS`, `docs/task-retention.md`).
The profile's format revision stays at 1.
