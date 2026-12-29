Quiet log of major crewmate events (spawned, reported back, decommissioned) shown above the CrewStrip — a chromeless "thread": 1px rail, tiny state dots, mono hh:mm timestamps, rows fading with age, newest at the bottom.

On the home shell the feed is the `Activity` panel of the left side rail: it docks to the bottom and hugs its content, with the feed body capped at 320px (plus the host header and padding), at the rail's width (`--rail-width`), inside the host's panel chrome (title and collapse are the host's; the feed styles only the body).
Rows fill the column; overflow-y auto when there are more than fit.
Every row says what happened: its words take two lines at most before an ellipsis, with no word in front that only names the kind of line, so a report's line is the report's own words, never "Reported:" and what is left of them.
The colored type dot is at the far left and the relative timestamp aligns at the right, whole in every language: the text gives way to a longer one.
The dot, the first line's x-height and the timestamp's x-height share one centre (readme, Type: one line beside a dot or an icon).
The dot shows nothing on rest and is no Tab stop: the line's own words say what its color does.
Newest stays at the bottom; pin to the bottom as events arrive unless the user has scrolled up, and re-pin when the column itself resizes.
With no events there is no panel and no rail.
While the window is focused on a project (`components/core/ProjectFocus`), lines about other projects' tasks leave the list and the collapsed header at once, with no marker: the top bar's pill is the one place that says focus is on.
Lines about no task (the captain's own turns, the first mate's, the app's) stay; letting focus go brings the hidden lines back in their places.
The list is one stop for the keyboard (Tab, or F6 to the panel): the arrows and the page keys scroll it, the focus ring draws inside its edge (`--focus-ring-inset`), since the list fills the frame that would cut it, and while it has the keyboard's focus every line wraps to read in full, as resting the pointer on one shows it.

The app's one scroll bar (readme, "Scroll bars") stands on the 1px rail at the lines' start, not at the right: the overflow container is mirrored with `scaleX(-1)`, and the inner content is mirrored back.
The strip it takes comes out of the space between the rail and the dots, so the lines keep their place.
In a panel with less room than the list, the panel's body scrolls too and shows no bar of its own beside it.
Older lines dissolve at the clip with a ~40px overlay from the surface the feed sits on (`--bg-1` inside a rail panel; `--bg-0` when it sits on the stage) → transparent.
Per-row age opacity rises quadratically from 0.1 (90% transparent) to 1.0, newest at the bottom.
The top dissolve appears only when history overflows; short feeds have no overlay.

```jsx
<ActivityFeed events={[
  {time:Date.now()-540000, kind:"spawn",  text:"crewmate spawned — refactor auth middleware"},
  {time:Date.now()-120000, kind:"report", text:"test matrix green across 3 machines"},
  {time:Date.now(),        kind:"done",   text:"crewmate decommissioned — lint sweep complete"}
]} style={{height:"33vh",maxWidth:"calc(50vw - 320px)"}}/>
```

Never a focal point: no container, no background of its own.
Pass events oldest→newest.
Optional `max` keeps only the most recent N rows; omit it so history can fill the column.
In the app this is the Activity panel's folder (`src/panels/activity/`), drawn in a page of its own, not this JSX; the look is the same.

**Putting a card away writes no closing feed line.**
The shared minus selects no choice or refusal and writes neither `You closed` nor `captain dismissed`.
The saved card remains accessible from its record, and opening it again from the Cards row (`components/cards/TaskRecord`) writes no feed line.
Choices, merges, withdrawals and host outcomes keep their own existing reporting paths, not a corner-generated closing line.

## Line hover (INF-1761, approved direction A)

Resting on every line opens a read-only line summary beside the panel, including the newest line in the collapsed header.
It reuses the Tasks row summary's panel, hairline, placement, 130ms beat, 14px lead, 360px width cap and motion, in the window-wide layer, never clipped by the rail.
The head holds the recorded task key when any, the line's kind dot and its exact local time (`9:05 AM` today, `Oct 21, 9:05 AM` otherwise).
Below it read the feed's recorded words in full, then TASK and PROJECT rows when the task is known; a task-less line has no fact rows.
The task's key stays lit while its line is rested on.
Moving between lines moves the summary at once; leaving, Esc, a press, scrolling, a window resize or loss of focus closes it as a Tasks row's summary does.
After Esc or a press it stays closed until the pointer leaves that line.
No native title appears on the line.
A key keeps its own task summary and click; moving back to the words restores the line summary.
The list keeps its keyboard model: focus wraps every line in full, the arrows scroll, and task keys remain their own Tab stops.
The collapsed header's line opens this summary on keyboard focus too.
The task record's Activity, other panels' lines and iOS are unchanged.
