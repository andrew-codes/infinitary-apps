Usage → Wrapped (INF-8916's approved plan: the captain chose Tiles, Year ring and Crew orbit, Deep space first, Overruled as the changed-recommendation number, and the longest run on the picture only, in days): a picture of what the crew did over a period, drawn by this computer for the person to post, with its options beside it.
It replaces the tab's contents while open; Usage's secondary small "Wrapped" button with the mark, at the right end of the header's Period and Work row from the first finished task, the top bar's December door, a first mate card's Open Wrapped and Open Wrapped in command search open it.
`docs/usage.md` ("Wrapped") holds its rules.

**The December door** (INF-9541's plan, part 1: December only, the window unchanged the other eleven months).
In local December, from the first finished task, the main view's top bar shows the door directly left of the update button, never while Settings is open.
Until Wrapped opens that December it is a 28 px pill at `--radius-pill`: a 1 px `--accent` border on `--accent-dim`, Wrapped's mark in `--accent` and "Wrapped 2026" in weight 500 `--text-sm` `--fg-1`, `--bg-3` on hover.
After that it is a 32 px `IconButton` labelled "Open Wrapped" holding the mark in `--fg-2`, quiet like the icons beside it, for the rest of the month.
The mark at 16 px is the picture's hexagon with a point on each corner and one in the middle, without the inner turned hexagon, which at that size reads as a second Settings gear.
It takes Tab in the top bar's order; Escape from the view it opened leaves Settings with the focus ring back on it.

**The view.**
At the top an `h3` "Wrapped" over `--fg-3` "A picture of what your crew did, for you to post.
It is drawn on this computer and nothing is uploaded.", with a secondary small "Back to Usage" on the right.
Below, two columns `--space-6` apart: the picture, up to 460 px wide at 1080 : 1350 with `--radius-l` corners and `--shadow-2`, and the options; under 720 px of container width the options stack under the picture, which centers.
While the read is out the picture's place reads "Reading your numbers…"; a read that failed twice reads "Couldn't read your numbers." in `--warn` over the reason in `--fg-3`, such as "Reading them took too long, so Infinitary stopped it.", with a secondary small "Try again" `--space-3` below, which puts the focus on the checked Look and reads again; a period with nothing finished reads "Nothing to draw yet.
Your picture fills in once your crew finishes a task in this period."

**The options**, `--space-5` apart, each a `--text-sm` weight-600 `--fg-1` label over its control: Look (grouped pills Tiles · Year ring · Crew orbit), Colors (Deep space · Ember · Daylight), Period (This year · Last 30 days · All time), Name on the picture (a text field like Usage's selects, placeholder "Optional, such as @yourname", 40 characters at most), Numbers (`--fg-3` "Tiles shows 5 numbers.
Press one on the picture to change it."; on Crew orbit "…and peak crew always leads.") with a secondary small "Reset numbers", then a primary small "Save picture…", which opens the system's save sheet in Downloads, beside a secondary small "Copy picture", and a polite live line for "Copied the picture.
Paste it into your post.", "Saved as Infinitary Wrapped 2026.png." or "Couldn't save the picture.
Try again." in `--warn`; a cancelled sheet says nothing.
The options are remembered: the view opens on the last look, colors, period, name and order, or on Tiles, Deep space, This year and the plan's order before any.
Beside the canvas a visually hidden list, "Every number for this period", gives screen readers each number with its value.

**Numbers on the picture.**
Each number drawn on the picture is a see-through button over its place; hover, an open menu and focus draw a 1.5 px dashed `--accent` outline at `--radius-m`, focus adding `--focus-ring`.
Enter, Space or a click opens a menu under the place (above it for a place in the picture's lower half): opaque `--settings-solid-bg-2` on `--line-2` with `--shadow-2`, a mono `--fg-3` "Show here" head, then the number shown there checked by a 6 px `--accent` dot, then each number that fits that place, by label.
Picking one swaps the two; the menu offers only numbers that land in that very place, so the lead never offers the best day, the longest run, decisions or models, and a look offers only what it has room to draw.

**The picture**, 1080 x 1350, drawn on a canvas in Space Grotesk and JetBrains Mono, every line shrinking to fit its place:
- Deep space: `#05070d` ground with a `#101c36` radial glow and 70 seeded stars, `#0f1630` tiles, `#e9eef8` words, `#98a4bd` muted, `#7fdcff` accent, `#ffa257` hot, `#b99aff` cool.
  Ember: `#0d0705`, `#2a1609`, `#22140c`, `#fbefe6`, `#c7a892`, `#ffa257` accent, `#7fdcff` hot, `#ff8a70` cool.
  Daylight: `#e4e9f3` ground and `#f7f9fc` glow with no stars, white tiles, `#151b2b` words, `#4d5a75` muted, `#0e8fd0`, `#d97a1f`, `#7254c9`.
- Every look has the Infinitary hexagon top-left, the name top-right when given, and the foot: "getinfinitary.com" and "Wrapped 2026" (or the record's dates) in mono muted.
- Tiles: the title "My 2026" at 92 px, then a wide accent lead tile with its value huge in ink and the week's finished tasks as bars, a white tile with the second number, three small tiles in cool, hot and tile with a line, a bar of models' crew time with the top four and Others, and a day grid of the period.
- Year ring: one line per drawn day around a circle, longer for more finished tasks, the months around it, the lead number centered with "ONE LINE PER DAY" under it, and three numbers below in color.
- Crew orbit: "Infinitary Wrapped · 2026" on top, orbit ellipses with up to 40 crew marks, Peak crew huge bottom-left as "crewmates working / at the same time", and three numbers below.
- A label is mono uppercase 34 px muted; a value's unit is drawn smaller beside it, so the longest run always reads "23 days".
- A record under 100 days draws only its own days in the grid and the ring.
