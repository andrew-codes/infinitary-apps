# Runbooks reach by file names, and Clean UI ships

INF-17678's approved plan: the captain asked for a built-in Clean UI runbook that adds nothing for people whose crew does no UI work, and for the careful review to catch the same faults.

- A runbook's manifest may name `files`, and its crew part then reaches only tasks whose project holds a match (`docs/runbooks.md`, "Reach by file names").
  The first mate's `runbooks.crew` read shows the patterns beside the projects list.
- A review's brief carries, after the changed-file checklist, the crew sections whose `when.changes` match the change, under "Also check this, for the files the change touches:"; a later handoff serves them when they first apply or change, and otherwise names them as left out.
- Clean UI is on by default with no first-mate part, so the first mate's fixed context and guide index do not grow.
  A crewmate in a project with screens is offered one more skill; a review of a change to a screen reads its section of about 220 words.

No tool, parameter or card action is added.
