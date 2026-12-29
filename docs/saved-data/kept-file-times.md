# When a panel kept each file

`kept-at.json` stands beside `kept.json` in each panel's folder under `panel-files/` and holds,
by a kept file's id,
when it was last kept,
in milliseconds (`PanelKeptFiles`,
`src/core/personal/panelKeptFiles.ts`).
It decides when a file from a panel that read words kept only for a while goes (`docs/personal-panels.md`, "Files a panel shows").
It is a file of its own because the index's schema is strict:
an older build reads an index entry with a field it does not know as an index that does not parse,
and its next keep would then let every copy go.
A file with no time here, such as one an older build kept, is judged by its own time on disk, and the first clean-up that leaves it writes that time down, before a move gives the copy a new one.
An older build's keep removes `kept-at.json` with everything its index does not name, so the files are then judged by their times on disk again.
A `kept-at.json` that does not parse reads as empty.
The format revision stays at 1.
