# Words told twice, or told before they are needed

The crewmate's fixed context was 19 tokens over its budget on the largest case (Claude, direct-pr, Careful) after the mechanical-step sentences joined it.

Later words, for task markers among them, put both seats over: the crewmate's largest case read 34,006 of 33,792 tokens and the first mate 21,986 of 21,820.
After the last of these they read 33,725 and 21,751 on a newer main, which leaves room for a change waiting to merge that adds up to 54 tokens to each.

Served sentences removed or altered:

1. `capture_panel`, "It photographs your version drawn out of sight until place_panel puts it on the captain's rail, then the panel docked."
   Mark: moved: the sentence was said again in the homes a panel task reads.
   The personal-panel skill's "Before you report", which the task opens first, says "While you work it photographs your draft, drawn out of sight; the captain's rail keeps the version he had." and "Then `capture_panel` again photographs it docked, as he sees it."
   The capture's own answer says it each time: "This is your version of the panel, drawn out of sight: the captain's rail does not show it yet. place_panel puts it there; capture again then to see it docked."
2. `emit_card`, `required_actions`, "The first mate may declare immediately required actions on a non-merge card."
   Mark: dropped for a crewmate: it says what another seat may do.
   The first mate is still served it, and a crewmate's own rule stays: "a crewmate's step with now: true on a card without a merge goes up on its own card at once instead".
3. `emit_card`, `parts`, "The first mate's one start_plan files them all."
   Mark: kept: the same description already says "Only on an answer task's plan card: the tasks its approval files".
4. `check_change`, `diagnosis`, "Read the failed step and logs."
   Mark: kept: `read_workflow` says "Read failed logs before diagnosing check_change".
5. `place_panel`, "Run it before every report, then capture_panel to photograph the panel docked; ..."
   Mark: shortened: "Run it before every report" stays, and the skill section the sentence names says "Then `capture_panel` again photographs it docked, as he sees it."
6. `lint_panel`, `place_panel` and `capture_panel`, "Pass id ... omit it to ... every one you changed."
   Mark: moved: each tool's `id` parameter says it: "omit to lint everything you changed this turn", "omit to place everything you changed", "The extension's directory name".
7. `check_change`, "repair records your fix."
   Mark: kept: the `repair` parameter says "Declare your repair before reading its new head".
8. `check_change`, "Facts list absent repair checks without guessing replacements."
   Mark: dropped: it described what the answer shows, and the answer still shows it.
9. `check_change`, `rebuild`, "... and declare it here, on its own: ... so readings, the merge card, the batch and reviews follow it. ... evidence says why the work moved."
   Mark: shortened: "declare it here alone ... which readings, merge card, batch and reviews follow"; "evidence says why."
10. `github_write`, "if the answer says nothing is watched, find the run with github_read and call read_workflow."
    Mark: moved: the answer that says nothing is watched says "Find the run with github_read and call read_workflow."
11. `emit_card`, `files`, "app keeps copies and Save moves them to Downloads."
    Mark: dropped: it described what the app does.
12. `emit_card`, `reads`, "a closed card keeps what it last drew."
    Mark: dropped: it described what the app does.
13. `emit_card`, `risk`, "drawn as a radar on the card and kept on the task."
    Mark: dropped: it described what the app does.
14. Temporary folder note, "Once you rest two hours, the app may clear caches tools mark as rebuildable ... (..., Xcode's build folders, ...): keep nothing of your own in one."
    Mark: shortened: "After two hours' rest, the app may clear rebuildable caches (..., Xcode builds, ...) ...: keep nothing of yours in one."
15. Load note, "Reserve capacity for work that is heavy or could be heavy, even in one process (...)."
    Mark: shortened: "Otherwise reserve capacity, even for one process (...)", after the sentence that says when to run directly.
16. `tasks`, `marker`, `marker_prefix`, `field` and `offset`; the `markers` list on `create_task` and `file_followup`.
    Mark: shortened: the same bounds and behavior in fewer words; "requires field" is left to the `field` it offsets.
17. `schedule_prompt`, "one of every_minutes (min 15), daily_at (...), at_time (ISO 8601), on_event (...). Put all context in prompt. Draft if details open." and `event_waits_for`, "act only on matching events."
    Mark: moved: the schedules guide, which the first mate reads before calling it, says all of them; the description keeps "exactly one of every_minutes, daily_at, at_time or on_event."
18. `create_task`, `side_effect`, "such as closing a work item", and `waits_for`, "{integration, event, filter?, why}".
    Mark: moved: the outside-actions guide says both.
19. `update_task`, `captain_part`, "The app counts the wakes before that card closes as answered and raises no card of its own while it is up."
    Mark: dropped: it described the app; the answer that records the part says "the app raises no card of its own about it while that card is up."
20. `update_task`, `unstick`, "Provider-stuck or crash-held tasks, move for one a spent allowance holds, or restart for one whose conversation is full: the way its wake names."
    Mark: shortened: "For a provider-stuck, crash-held, spent-allowance or full-conversation task: the way its wake names."
21. `flag_duplicate`, "It tells a crewmate card's author."; `install_plugin`, "(a full path)".
    Mark: dropped: they described what the app does; `spec` still says "full folder path".
22. `app_state`, "a runbook's crew part among them, which your runbook text leaves out"; the emote note, "so the captain never reads it".
    Mark: shortened.

23. `move_task`, `stay_from`, "the move card already leaves out a computer outside its device-hours."
    Mark: shortened: "the move card already skips it"; "Never keep for a computer's hours" stays.
24. `update_task`, `correct_required_action`, "reopen its durable operation, keeping history."
    Mark: shortened: "reopen its operation."
25. `spawn_crewmate`, `from_card`, "the app writes a line there naming the task"; `repairs_batch`, "as its wake says"; `supervision_log`, ": task, verdict and summary, newest first"; `install_plugin`, "A declared replacement turns the named built-in off."
    Mark: dropped: they describe what the app does or answers.

26. `prepare_change`, "(host keeps immutable copies in the task card folder)" and "(PR shows its After picture)"; `open_change`, "Other hosts publish text; plain Git keeps the story on its card." and "Held writes are read first; a closed story PR stops publication."
    Mark: dropped: they describe what the app does.
27. `github_write`, "An accepted dispatch, rerun or Bitbucket pipeline start starts the run watch, finding a dispatch's new run when no run number came back."
    Mark: dropped: the write's answer says whether a run is watched and what to do when none is.

28. Every tool schema, a `title` label on a field.
    Mark: kept: a session given the schema still reads the field's description; the label is for a command's call template, which is built from the tool itself and still shows it.

`src/core/prompts/contract-revisions/trim-first-mate-unusable-fields.md` is the same rule in the other direction: a seat is not served words it can never use.
