`inf:work:followup` carries a follow-up's `priority`, `high` or `normal`, as its crewmate judged it.
A home with this change saves the follow-up at the priority its own rule gives (`docs/task-graph.md`, "A filing's priority") and answers with whether the first mate reads it.
A home without this change drops the field, files the follow-up at normal and wakes the first mate for it as for any filing.
A computer without this change sends none, so its follow-ups are normal unless they hold their task up.
A task view's `crewFiling` may now read `yours` with no `verdict`, for a filing the first mate owes no reading: an older side words it as waiting for the person's Start.
