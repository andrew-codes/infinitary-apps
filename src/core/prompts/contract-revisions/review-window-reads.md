# The tasks read takes a review window

INF-16693, part review-window-reads of INF-16678's approved plan: a review of a person's own setup reads a past window of the task record without a copy of the database.
The `tasks` tool, which the first mate shares with the crew, gains two top-level parameters, `since` and `until`, each days ago or a time.
With `since`, a list holds the tasks updated inside the window, each with its decisions there, how it closed, its change, its automation rule and its token use by model, and the first page adds a summary of the window's token use by project, rule, model and the first mate's own turns.
The rule's one home is the `since` parameter's description; the core, the wakes and the briefs are unchanged.
The first mate's fixed context grows by the two descriptions, about 60 tokens (`tests/firstmate-fixed-context.test.ts`).
