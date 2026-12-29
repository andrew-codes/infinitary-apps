# Tasks carry markers that later work finds them by

INF-16593's approved plan, part task-markers, from the captain's "Approve and build" with cure markers.
Work that must find the task already doing something outside the app, such as an intake round looking for the task that holds an outside issue, read task titles and goal text for words it then parsed.
The captain asked that outside work items not be a concept the app understands, so a task now carries markers: short strings its filer chooses, which the app stores and matches whole and never reads.
What a marker means lives in the instructions that set it, such as a repository's own docs.

What the first mate and crewmates are now told, each rule in its one home:

- `file_followup`, `create_task` and `update_task` take `markers`: what a marker is and its bounds are the `markers` parameter, shared by all three; `update_task`'s says the list given is exactly the task's markers.
- `tasks` takes `marker` and `marker_prefix`: what each lists, and that a closed task's markers are carried on into the task that replaced it and each row names the markers that found it, are those two parameters.
- A by-key read's `markers` field and a list row's `matching_markers` field are the answer's own fields, with no served sentence about them.

No served sentence is removed or altered: `node scripts/served-sentences.ts` lists only the added parameter descriptions.
The tool surface grows by about 90 tokens on the first mate's and on every crewmate's surface.
