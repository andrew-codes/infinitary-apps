# A theme's look

An own color theme's look (`docs/themes.md`, "A theme's look") is saved apart from the theme, by its id, so the themes' own row and files keep the shape an older build reads strictly.
The first mate's computer keeps the looks in the settings row `own-theme-looks`;
a computer controlling another keeps them in `own-theme-looks.json` beside `own-color-themes.json`,
and in `own-list-looks.json` beside `own-list.json`.
An older build ignores all three and draws the themes' colors; the looks are there again for the next build that reads them, and a look whose theme is gone is read as nothing.
No migration runs, and undoing the change needs none.
