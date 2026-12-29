# A change made in an app panel names its title as a fact

The `personalized`, `repo_configured` and `repo_runs_on` events may carry `panelSaid` beside `panel`: the title of the app's own panel the captain changed it in, as a saved fact (docs/i18n.md, "Saved facts"), so the line names that panel in its reader's language.
`panel` still holds the title in English, so a side from before reads the event as it did.
