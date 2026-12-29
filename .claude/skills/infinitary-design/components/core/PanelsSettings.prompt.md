Settings → Panels: where each panel sits on the rails, in order, and whether it shows.
It is its own tab after Appearance; Arrange panels in command search opens it.

**The head.**
No heading: the tab says its name.
One intro line at `--text-sm` / `--fg-3`: "Where each panel sits on your rails, in order."

**The rails.**
Two blocks, "Left rail" then "Right rail", each a `MicroLabel` over its two groups, "Top" and "Bottom", each group a quiet `--text-xs` / `--fg-3` label over one list box: a `--bg-1` panel with a `--line-1` hairline and `--radius-m`, rows parted by `--line-1` hairlines.
The blocks sit side by side when the section has room for two 300 px columns, and stack otherwise.
A group with no panel shows "No panels" at `--text-sm` / `--fg-3` inside its box.

**A row.**
Left to right: a 14 px grip (Lucide grip-vertical) at `--fg-3`; the panel's title at `--text-base` / `--fg-1` / 500, ellipsized, with an added panel's maker's name after it in dim mono as its header shows, and nothing when it names none; then its state at `--text-sm` / `--fg-3`, right-aligned: "Shown", "Collapsed" or "Hidden".
A panel that would not be on the rail for a reason outside the arrangement says that reason instead, in the same place: "Off in {project}" while the window's project focus is on a project it is not set to, "Nothing to show right now", "In the More row", "Shows when a rule is saved", "Shows once there is knowledge".
A panel on Selected projects carries the projects picker's quiet tag after its state ("2 projects", naming them on rest; `ProjectsPicker.prompt.md`), and nothing else stands between the state and the switch.
Its trailing control is a `Switch` named for it ("Show Tasks"), off while it is hidden; it takes the pointer, and the row answers Space for it, so it is no Tab stop of its own.
After the switch, every row ends with one 24 px `RowMenu` kebab named "{title} actions", which holds everything else the row offers: Projects, Share on a panel of the captain's own, then, behind a separator, Remove in `--danger` on a panel that can be removed.
Each item draws the key the focused row answers for it; the kebab is no Tab stop of its own, and focus goes back to the row as the menu closes.
A hidden row's title drops to `--fg-3`, so the list reads as the rail does.
The row's height is 40 px, `--space-2` by `--space-3` of padding.

**Moving a row.**
Rows drag by the whole row as the rail's headers do (`components/panel/Panel.prompt.md`, "Moving a panel"), between rows, to the end of a group, or into an empty group of either rail; the landing line is the same 2 px `--accent`.
From the keyboard the rows are one roving Tab stop: ↑ and ↓ move focus between rows, crossing groups and rails in reading order, and Home and End go to the first and last; ⌥↑ and ⌥↓ move the focused panel one place, crossing between its rail's top and bottom; ⌥← and ⌥→ move it to the other rail's same group, at the end nearest the middle; Space shows or hides it, Enter opens or collapses it, P opens or closes its projects picker, and S shares a panel of the captain's own.
Focus follows the panel it moved.
Under the rails, one line at `--text-xs` / `--fg-3` in `KeyCap`s: "⌥↑ ⌥↓ move · ⌥← ⌥→ other rail · Space show or hide · Enter open or collapse · P projects · S share · ⌫ remove"; S is there only while a row of the captain's own is.

**A row's projects.**
Projects in the row's menu or P opens the projects picker (`ProjectsPicker.prompt.md`) in a block right under the row, inside the same list box: `--bg-2`, a 2 px `--accent` edge on its inline start that stops a corner's radius short of each end (`readme.md`, "Accent edges"), and its content indented 40 px to line up with the title, its legend "Show {title} in".
Save writes the panel's projects and closes the block; Esc or Cancel closes it unsaved; either puts focus back on the row.
Reset to defaults keeps every panel's projects.

**Sharing a row.**
A row of a panel the captain's crew built has Share in its menu.
A panel added from elsewhere, a runbook's panel and the app's own have none, nor has any row in a window whose first mate's computer runs a version that cannot share.
Share or S starts the task that prepares the share; every Share waits, dim, while one starts.
The answer is a line of its own under the row, starting at the title, at `--text-sm`, whole and wrapping, until the tab closes: "Getting it ready.
A card asks you before anything is public." or "A task is already getting this ready." in `--fg-3`, and why it could not start in `--danger`.
Settings → Runbooks gives each runbook under Yours a `secondary` `sm` Button "Share", named "Share {name}", after View, with its answer on the row's detail line.

**Removing a row.**
A row of a panel the captain's crew built, or one added from elsewhere, has Remove last in its menu, in `--danger`.
The app's own rows and a runbook's rows have none; the row tells which kind a panel is from the core's panel list, never from its title. ⌫ or Delete on a focused row does what Remove does.
On one of the app's own rows it removes nothing and says in the row's state place, at `--text-sm` / `--fg-3`, "The app's own panels can only be hidden"; on a runbook's row, "Comes with a runbook: turn the runbook off to remove it", with a ghost `sm` Button "Runbooks" that opens Settings → Runbooks.
Leaving the row puts its state back.
Remove or the key turns the row into one question in place, as Remove project does: the row keeps its 40 px and its padding, the grip and title give way to the sentence at `--text-sm` / `--fg-1`, ellipsized, with the whole sentence on rest, and its end holds a `secondary` `sm` Cancel, focused so Enter never removes, beside a `danger` `sm` Remove.
The sentence is the zone's ("Remove {title}?
Its saved data goes too.", or for a panel that names its maker "Remove {title} by {maker}?
Its saved data goes, and adding it again asks you again."); `components/panel/Panel.prompt.md`, "Removing a panel".
Esc or Cancel puts the row back with focus on it.
Remove reads "Removing..." while it runs; the row then leaves the list, the feed says what was removed, and focus goes to the row now in its place, else the list's stop.
A panel a crewmate is building right now is not removed: the row says "{title} is being built by {task}.
Remove it once that task's turn ends." in `--fg-2`, the task's key a link to it, with an OK in place of the two buttons.
While a row asks, it does not drag.

**Added.**
Between the key line and From your projects, the panels a person added sit under the micro label "Added", one settings row each.
Under the name, a quiet line names the author, the source and the version, leaving out an author or version a folder's panel does not name, and a second line says what Community last said: a newer version in `--fg-1`, a listing taken back in the quiet color, a stopped copy in `--warn`.
Its controls are Update (primary) or Turn back on (secondary) when one applies, then Remove (secondary), which asks once in their place.
An added runbook's row in Settings, Runbooks carries the same two lines and controls beside its switch; a stopped one shows no switch.

**From your projects.**
Between the key line and Reset, the panels a repository's own `.infinitary` folder brings sit under the micro label "From your projects", grouped by project, each project's name at `--text-sm` weight 500 `--fg-1` over its rows (docs/project-files.md, "Panels").
Each is a Settings row (`settingRows.tsx`'s `SettingRow`), not a rail row: its title, "From {repository} at {commit}" in its detail and a `Switch` at its end, as Settings → Runbooks lays out a project's runbooks.
The switch puts up the add card the first time and brings it forward; a folder the app refuses shows its reason in the row's error line and no switch.
A change waiting on the captain sits in the row's detail in a `--warn-dim` box: the sentence, each changed file Before and After, and a primary Apply, or Allow when the newer version asks to read or do more.
These rows do not drag; their place on the rails is set as any panel's is, once added.

**Reset.**
A ghost `Button` sm "Reset to defaults" at the section's end, disabled while a reset would change nothing saved: every panel already sits where it asks to be and no More pick or older saved place is left.
A first click arms it as a danger `Button` "Confirm reset", and leaving it disarms it; the second puts every panel back in the slot and order it asks for, and leaves each shown, hidden, open or collapsed as it was.

## Removing a panel while Your panels is off

Settings → General shows the titles of your own and added panels immediately below the off switch's explanation, including in safe mode.
Each title has a trailing Remove button: a 24 px `IconButton`, a 14 px Lucide trash-2 at `--fg-3`, named "Remove {title}" and saying it on rest.
The row becomes the same question as in Settings → Panels, with Cancel focused and Escape closing only the question.
After Cancel, focus returns to that row's Remove button; after removal it moves to the next Remove button, the preceding one, or the switch if the list is empty.
The question says when saved data stays with another panel, and closes if the listed panel disappears or its identifying details change.
There are no switches or drag handles in this list: none of these panels is running.
A panel from a project's folder has no Remove: its row says "From {project}" at `--fg-3` in its place, since removing its repository or its folder takes it away.
