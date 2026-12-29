Settings → Keyboard: every command the keyboard runs, its keys, and the way to change them.
It is its own tab, after Appearance; a computer that controls another keeps it, because the keys are that computer's own.
Open Keyboard settings in command search, and Keyboard Settings… in the app menu, open it with the caret in its search.

**The head.**
No heading: the tab says its name.
The Preset row comes first, a `SettingRow` "Preset" with "A whole set of keys to start from.
Each keeps the keys you change in it." and `GroupedPills` at its end: Vim, Emacs, VS Code and Tmux, then Legacy only for a profile updated from a version before presets.
The pills take Tab once and the arrows between them, and are disabled while a row records or saves.
Picking one installs its keys at once; the keys a person changed in each preset come back when it is picked again.
While Tmux is chosen, the Prefix row follows: a `SettingRow` "Prefix" with "The key every Tmux key starts with, such as ⌃B then N for the next card.
It works anywhere, while typing too.
Changing it here moves every key that starts with it." and at its end the prefix as one `KeyCap`, a secondary `Button` sm "Record" and a ghost `Button` sm "Reset" (disabled while the prefix is ⌃B), named "Record a key for the prefix" and "Reset the prefix to its own key" for assistive technology.
Record opens a recorder under the row's words, drawn as a row's recorder is: the key pressed so far, then "Press the key you want to start every Tmux key.", "Every Tmux key will start with it." at `--fg-2`, or why it cannot be the prefix at `--warn` ("A prefix holds ⌘ or ⌃, so typing never presses it"); "Enter saves · Esc cancels"; a primary "Save" and a ghost "Cancel".
Under "Show an action’s key after I click it", a `SettingRow` with a `Switch` reads "Show key hint when input is out of focus".
It controls the [Continue writing hint](./TypingMark.prompt.md) on this computer and turns on after the first single-letter shortcut unless the person already chose a setting.
Under it one line: an `Input` "Search keys" taking the room, and at its end a ghost `Button` sm "Reset all keys", disabled while nothing is changed in the chosen preset, which puts every key back to that preset's.
A first click arms it as a danger `Button` reading "Confirm reset"; the second resets, and leaving it disarms it.
When saved keys could not be read, one line at `--text-sm` / `--warn` says so above the list.

**The list.**
One `--bg-1` panel with a `--line-1` hairline and `--radius-m`, its rows parted by `--line-1` hairlines, each one line.
A row reads left to right: the command's words at `--text-base` / `--fg-1` / 500, a neutral `Badge` "Changed" beside them when a person changed its keys, and where it works at `--text-sm` / `--fg-3` only when that is not the whole window ("In the main message and a card's reply", "In the main message").
Then its keys, one `KeyCap` each, a two-key shortcut's two caps side by side with `--space-1` between, or "No key" at `--text-sm` / `--fg-3`.
Then a secondary `Button` sm "Record" and a `RowMenu` with the row's rarer controls: where its key works (below), Remove while it has a key and Reset while it is changed; the menu is absent when it would be empty.
Both name their command for assistive technology ("Record a key for Show the next card", "More for Show the next card").
A command with no key and no change waits behind one ghost `Button` under the list, "Show 87 commands with no key", which opens them in place below it and then reads "Hide commands with no key".
A search looks through every command, and a row a person is working on keeps its place while they stay on the tab.
A panel's own commands follow the app's in the same list, each saying its panel's title ("Reading list · anywhere in the window"); the search finds them by the panel's title too.
The key a panel suggests is theirs only where no other command already uses it, and a key of a person's own is recorded on the row like any other.
A search that matches nothing leaves "No command matches" in the panel.
Commands a newer version saved keys for follow in a second panel: the id in mono, "Not in this version of Infinitary.
Its keys stay saved for the version that has it, and run nothing here.", and the keys, with no buttons.

**Recording.**
Record opens the recorder across the row's full width: `--bg-2`, a 1 px `--accent` border, `--radius-m`, `--space-3` of padding; it is the section's only accent.
In it, the keys pressed so far as key caps, or "Recording…" at `--fg-3`; then one line saying what saving would do, at `--text-sm`: "No other command uses it.", "That is already its key.", or the clash in full ("⌘L already runs “Go to the main message” anywhere in the window.
Saving moves it here, and “Go to the main message” will have no key.") at `--fg-2`, or the reason a key is refused at `--warn` ("⌘Q quits Infinitary").
Then the keys' hint at `--text-xs` / `--fg-3`: "Enter saves · ⇧Enter adds it beside the other keys · Esc cancels", with "Another key now makes it two keys" when it would.
Last, a primary `Button` sm "Save", a secondary "Add beside the others" and a ghost "Cancel", each disabled when it would do nothing.
While it records, every key goes to it and runs nothing else, the window's own keys and the menu's included; a click on Cancel, Escape, or the window losing focus stops it.
A refusal from saving stays under the row's words as a `SettingError`.

**Where a key works.**
A window command's saved key that holds Command, Control or Option, or is a function key, has "Only when not typing" in its row's menu, an on or off item; with several keys each names its own ("⌘K only when not typing").
It is off while that row records or saves, since the recorder takes every key.
A bare recorded key automatically works only when not typing and says "When not typing" in quiet text beside its caps, including while recording.
A plain or function key without Command or Control may answer or end a card.
When recording one for an answer, Done or Decline command, show a separate `--text-sm` / `--warn` line: "One press of this key can answer or close a card.
This can also happen while typing inside a card if Infinitary does not recognize its text field."
Keep the normal saving verdict and the existing availability rules for Save and Add beside the others; this warning adds no confirmation and never refuses the key.
A key held with Option alone works anywhere and stops typing its character in text fields, so recording one shows the same kind of `--warn` line, naming the character when the press typed one other than its own letter: "⌥X types “≈”, which no text field will take from this key once it is a shortcut.", otherwise "⌥X will no longer type in any text field once it is a shortcut."
Previously saved keys like these keep working and do not prevent other changes; the default answer keys stay Command+1 through Command+4.
