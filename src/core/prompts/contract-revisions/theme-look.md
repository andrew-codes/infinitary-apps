# The first mate sets an own theme's look

The approved plan for styling (INF-18568, part 2; the captain's "allow styling customization generally") gives a person's own theme an optional look of five checked values, and this is its INF-18606 build.
`app_change`'s `own-theme` line now tells the first mate, in its one home, the line itself:

- `look.corners`, `look.lines`, `look.glow`, `look.quietText` and `look.scrollBar`, each with its range and what is usual, and to set only what the person's words ask;
- for words about the look alone, such as square corners or whiter card text, to change the own theme the window wears, or save one like the theme it wears, and wear it, all without asking;
- that `like` also takes `dark` and `light`, so a person who wears neither a built-in theme nor their own keeps their colors;
- that status dots stay round, that spacing, pictures and style sheets are not part of a theme, and that field outlines, the focus ring and the bar are kept readable too, each move named in `moved`;
- that saving replaces the look with the colors, so a changed theme is read whole first.

The `theme` line loses its sentence "A theme changes colors only.", which is no longer so; nothing else is removed.

The core, in its line on personalization, now says that a look asked for with no project or screen named or under way is the app's own, and names the own-theme line.
"Under way" leaves a follow-up to a crewmate's work on a screen with that crewmate, as the workspace rule says.
Without it, a first mate with a web app among its listed projects read "square corners, no glow, whiter card text" as one plain change to that project and started a crewmate in 8 of 10 asks; with it, all 10 saved the look, and 10 of 10 asks that named the project or its page still started one there.
Home: the core.

That sentence costs about 45 tokens of the fixed context.
`app_change`'s own lines are served through `app_state` when an area is read, not in the fixed part; a read that lists the theme lines costs about 400 tokens more, by characters over four.
