Settings → Community: the runbooks and panels people share, what the person added, what they made, and the project's pages, in four tabs.

**The tabs.**
A `TabStrip` heads the section (`TabStrip.prompt.md`): "Find", "Added", "Mine" and "GitHub, Discord and X", with `--space-5` to the panel under it.
It opens on Find, then on the tab last used until the window closes; a landing shows the tab that draws its row.
A tab carries no count and no mark.

**Find, its head.**
An `Input` at its default size, the section's full width, its placeholder and name "Find a runbook or panel".
It searches both lists by every word typed, over an item's name, line and author; Esc empties it.
Once either list holds more than six, `GroupedPills` "All", "Runbooks" and "Panels" stand under it, named "Which kind"; the kind chosen stays while words are typed.

**The lists.**
Under All, runbooks then panels, each a `SectionLabel` over six rows at most: "Newest runbooks" and "Newest panels", and with words "Runbooks" and "Panels", best match first.
Each row is its own `SettingRow` box, `ROW_GAP` apart.
A list with more ends in a ghost `sm` Button that says its total, "Show all 2,140 runbooks", which chooses that kind's pill and moves focus to it.
One kind is one list twenty rows at a time, headed "2,140 runbooks, newest first" or "31 runbooks, best match first"; its last button, "Show 20 more", says how many it adds and moves focus to the first new one.
With words, a list with no match goes; when nothing is left, one quiet line says "Nothing shared matches “{words}”.", or "No runbooks match “{words}”." for one kind.

**A row.**
Left to right: one button holding a 12 px Lucide chevron-right at `--fg-3`, the name at `--text-base` / 500 over "by {author} · v{version}" in mono `--text-xs`, and the item's line at `--text-sm` / `--fg-2`; then a secondary `sm` Button "Add".
"Mine", "Added" or "Blocked by your organization" stands in place of Add, as a quiet word with no control; "Mine" wins over the others.
An added item with a newer version listed offers a primary `sm` Button "Update" there instead.
Why an Add was refused shows under the row as every Settings row shows an error.
The chevron points at the item's page and never turns.

**An item's page.**
It takes the whole section's place, the tab strip included; Back and Esc return to the row, the scroll and the words typed.
Top to bottom, on the section's own ground:

1. A quiet button, a 12 px chevron-left and the tab's name, named "Back to Find"; the page opens with focus on it.
2. The name at `--text-lg` / 500 over "by {author}", with the row's Add, Update or quiet word at the other end.
3. The item's line at `--text-base`.
4. "What is in it", then "About", each a `SectionLabel` over one `SettingRow` box holding a two-column list of quiet labels and values, `--space-3` between rows; the label column is at most 168 px.
5. "More by {author}", a plain list with no box: each item's name at 500, then its line, the first six with a ghost "Show all" after.

A runbook's box holds "First mate uses it when", "Crew who get it", its skills, card parts and panels under their counts, "Turns off" and "All files", and leaves out a row with nothing to say.
A skill is one button, its name at 500 then its line, that opens its text in the window's own reader; "4 files" is an underlined `--accent` button that lists them in place.
One quiet line under the box says it runs nothing, or that its panels do.
A panel's box holds the rows and words of its consent card: Reads, Uses, Moves, Changes, Keeps.
About holds the newest four versions with their days, License, and Repository as an underlined `--accent` link; a ghost `sm` Button "Report" ends it.
When nothing can be read, one line says why in the first box's place, with a secondary `sm` Button "Try again" where asking again can help.

**States.**
Before the first answer a list says "Reading the list…"; with nothing shared, "No runbooks are shared yet."
Out of reach, one quiet line under the field says "Could not reach the list.
Last read: {ago}." with a secondary `sm` Button "Try again", and the rows last read stay.
None of these is a warning: nothing of the person's is wrong, so no `--warn` and no box.

**Added.**
"Runbooks", then "Panels", each a `SectionLabel` over the rows those items have in Settings, Runbooks and Settings, Panels: who made it, from where and which version, what the list last said, then Update or Turn back on, and Remove, which asks once in the row.
The name of one added from Community opens its page, underlined only under the pointer.
Its GitHub address is the same underlined `--accent` link as Repository on that page; a folder or a package is plain text.
An empty list is one quiet line, "You added no runbooks yet."

**Mine.**
The same two lists of what the person made, each row a `SettingRow` with its name over one quiet line of how it stands: "Not shared.", "Being shared.
A card asks you before anything is public.", "Shared as version {version}." or "You took it back.
People who added it keep their copy."
A row not shared has a secondary `sm` Button "Share"; a shared one "Share new version" and a ghost "Take back"; one under way, or withdrawn as harmful, has none.
The name of one the list holds opens its page, as in Added.
Take back starts the task whose card asks, so the row asks nothing itself and the button is never red.

**The way in from Runbooks and Panels.**
Each of those tabs ends its own rows with a "Community" label over one `SettingRow`, "Runbooks people share" or "Panels people share", whose secondary `sm` Button "Open Community" lands on that list (`SettingsTabs.prompt.md`, "A landed row").
The landing marks the whole list with the accent bar alone, `--space-2` out from its boxes and its heading, with no tint.

**Words.**
Say shared, never plugin, extension or registry.
