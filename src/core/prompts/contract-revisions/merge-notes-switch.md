# Merge notes: a project may show none for work that merges on its own

A request from outside the project asked for no note when work merges on its own, and the captain chose one switch per project, under Ask before merging in Settings → Projects.
It stays on for every project until a person turns it off.

What the first mate is now told:

- `app_change` project-settings' line names `mergeNotes`: false shows no note when work there merges with no click of the captain's, true, the default, shows one, and this is how to stop those notes, since the app shows them itself and no standing direction can.
- When a merge left no note, `settle_task`'s answer and the merge's `settled` wake say so (`QUIET_MERGE_WORDS`), so the first mate shows no card of its own about it.

Home: the setting's rule lives in the project-settings line alone, which is read through `app_state`, and the merge's words in the answer and wake alone.
The fixed context does not grow.
