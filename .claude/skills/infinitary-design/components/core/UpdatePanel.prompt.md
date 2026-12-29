"The update panel": the popover under the top bar's update button, where a person reads the offered version and installs it, and, while an update saves the crew's work, sees whose running work it waits for and can let the update go.
```jsx
<UpdatePanel status={{channel:"stable",currentVersion:"0.1.30",latestVersion:"0.1.31",phase:"available",install:{restarts:true}}}/>                                                            // offered
<UpdatePanel status={{channel:"stable",currentVersion:"0.1.30",latestVersion:"0.1.31",phase:"installing",install:{restarts:true},work:{state:"saving",tasks:["Release notes"]}}} onLater={…}/> // saving work
<UpdatePanel status={{channel:"stable",currentVersion:"0.1.30",latestVersion:"0.1.31",phase:"installing",install:{restarts:true}}}/>                                                           // updating
```
A 340 px popover in `--bg-2` with a `--line-1` border, `--radius-m` and `--shadow-2`, right-aligned under its button, 14 by 16 px inside with 10 px between its parts; it grows from its button as every popover does (readme, "Motion").
From the top: the channel as a micro label, "Version 0.1.31 is available" at `--text-base` weight 500 in `--fg-1`, and "You have 0.1.30" at `--text-sm --fg-2` beneath it.
Where the app installs its own updates, one `--text-sm --fg-3` line says what Install does, then any status line, then the buttons at the panel's foot: Check for updates as a ghost button and Install (or Update and restart) as the primary, both small.
Where a language's two labels are wider together than the panel, as in French or German, they stand on two lines, each at the panel's end edge.
The offered version in the line is a link, `--accent` and underlined, that opens that version's release page; it takes the place of a View release button, so Check for updates fits beside the next step, since a newer version may be out.
While that check reads, the line and the primary hold still and only the ghost button says "Checking…"; a failed check keeps the line's version and says "Updates could not be checked.
Version 0.1.31 is still available."
- **Downloading:** "Downloading 42%" at `--text-sm --fg-2`, the percent in mono, over a full-width bar in `--accent`.
- **Saving work:** a `--text-sm --fg-2` status line saying the update saves work first and running work finishes, so nothing is lost; then one `--fg-3` line per task whose running work it waits for: Waiting for “Release notes” to finish what it is running.
  The primary button shows its pending state with "Saving work…", and Update later stands left of it as a small secondary button, reached by Tab from the update button and in command search as Update later.
- **Updating:** once the work is saved, the status line says Infinitary checks the new copy and restarts, and the primary button's pending label is "Updating…"; Update later is gone, because the copy is being replaced.
- **Asked from afar:** when a paired phone or Mac started the update, the panel opens by itself and a `--text-sm --fg-2` line under the status says who asked: "iPhone asked for this update."
  (`viewHomeUpdateAskedFrom`).
  Update later stands beside it only while the update saves work, as in the state above.
- **After Update later:** a `--text-sm --fg-3` line says the update waits and the work carries on, and Install is offered again.

The words come from `UPDATE_WORK_WORDS` and `UPDATE_LATER` (`src/shared/updateWords.ts`).
Never a countdown, a progress bar or a deadline for the saved work: the panel names whose work it waits for and nothing more.

## On a window that controls another computer

Every computer runs the first mate's computer's version, so that computer's update leads, and this computer only follows it (`HomeUpdateIndicator`, `src/renderer/src/app/HomeUpdateNotice.tsx`).
The panel's micro label is that computer's name and channel, "Mac mini · Alpha"; its line and buttons are the ones its row in Settings → General shows (`homeUpdateView`): Check for updates as a ghost button beside the primary Update Mac mini, which opens that row and asks there first, or Update later while work saves there.
Under them, only when this computer needs the person, a `--line-1` rule and this computer's own step: Restart once it has the version, or Try again after it could not get it.

## The first mate's computer's row in Settings → General

On a window that controls another computer it is the first row of the update area (`HomeUpdateRow`, `src/renderer/src/settings/HomeUpdateRow.tsx`): its name as the title with an accent `Badge` "First mate" beside it, "Running 0.8.20-alpha.211" as the description, and on the title line Check for updates (ghost beside a filled Update Mac mini, secondary alone).
The state line under it says where its update stands and when it last checked; a download adds a full-width `--accent` bar.
Under a `--line-1` rule, "Computers that follow Mac mini" as a micro label, then one row per computer: a 6 px dot (`--ok` same or catching up, `--warn` needs a person or newer, `--danger` failed, `--idle` away), its name at `--text-sm --fg-1`, an outline "This computer" badge on the window's own, its version in mono `--fg-3`, the line at `--text-sm --fg-2`, and at most one small button: Restart or Try again (secondary) on this computer, Open Devices (ghost) on a computer that needs a person there.
Phones are never listed.
The first mate's own window lists the same rows under its Version row, headed "Computers that follow this computer".
