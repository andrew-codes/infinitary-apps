# An added panel with no maker

`plugins.name` and `plugins.version` are null for a panel added from a person's own folder whose manifest leaves them out (`docs/personal-panels.md`,
"A folder's panel with no maker").
Both columns took null before, so no migration comes with it, and `PluginRecords` stays their only writer.
Null means the panel names no maker, never that a value is missing: `servedPanels` serves such a row only when its `source` is `path`.
An older build does not serve that row, so the panel is off its rail there while its files and saved data stay, and it shows again on a build that reads it.
Every row saved before keeps its maker.
