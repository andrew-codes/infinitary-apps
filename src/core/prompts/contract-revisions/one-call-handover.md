# One plain fix or change is one call

An approved plan asks that one plain fix or change in a known project is started in one command, with no help, guide or task list read first.
Until now the plans guide came before any filing or start, and the first mate wrote the captain's message out again in the call.

What the first mate is now told:

- The core's new paragraph, "ONE PLAIN FIX OR CHANGE", shows the whole `spawn_crewmate` call and says no guide, help or task list comes before it. A first mate on commands reads it as the full command line, a flag for each argument (`inSeatCommands`). Several asks, something to settle first, words on how to work, listed work and a standing direction on such work keep the rules they had. Home: the core.
- `user_words` may be left out where `ask_id` names a message this turn holds: the app copies every message it names whole and unchanged, in the order sent, so an earlier ask goes before its correction, without its own line about an attached file, into a step of that ask too (`src/core/pi/handOver.ts`). Every other call for the captain's ask passes the words. Home: the `user_words` parameter. The call's answer says when it copied them, and when it copied none because every message named is from an earlier turn.
- A call refused for an `origin` this turn never read is told to keep every message its `ask_id` named, when it named several and the turn holds at least one of them. Any other is still offered each message the turn holds.
- The call templates show `--user-words` as optional.

It is `spawn_crewmate` and not `create_task` because a spawn is its own go, while filed work waits for one.
A title past 64 characters is no longer refused on either tool: the app cuts it after its last whole word that fits. No served sentence said it was refused.

The paragraph and the added field words cost about 180 tokens.
The core had less room than that, so this change trims first and ends at 29,301 of 29,304; both budgets are unchanged.
What it trims is said in one other home, which `tests/firstmate-ledger/one-call-handover.ts` names.
No protected sentence changes.

Served sentences removed or altered (`node scripts/served-sentences.ts`): first mate 28.

1. prompt
   - Before: Do it now with your tools; a card only when something needs the captain.
   - After: Do it now with your tools.
   - Mark: dropped, "a card only when something needs the captain"; OUTPUT CONTRACT keeps the rule twice: "A card is allowed only when work cannot move forward without a captain decision, or the captain cannot move forward without seeing that fact." and "Zero cards is correct when nothing needs the captain."
2. prompt
   - Before: Lasting guidance for every crewmate is one app_change direction scoped everywhere; a skill for every crewmate is your runbook: send a crewmate to the personal workspace with its runbooks skill; a one-project skill stays in that project; customize a built-in starting with app_change runbook-copy.
   - After: no served sentence resembles it
   - Mark: moved. The direction half stays; the skill half is in the directions guide: "A skill for every crewmate is your runbook: send a crewmate to the personal workspace with its runbooks skill; a one-project skill stays in that project; customize a built-in starting with app_change runbook-copy." The core names that guide where the words stood.
3. prompt
   - Before: Act on crewmate reports, not relay them: steer the active author to show what the captain must see or decide on its own card, never relay its answer yourself.
   - After: Act on crewmate reports, not relay them: steer the active author to show what the captain must see or decide on its own card.
   - Mark: dropped, "never relay its answer yourself"; "not relay them" in the same sentence says it, and the reply rule below ends "never the finding itself or a new card."
4. prompt
   - Before: - What the captain types under a crewmate's card reaches that crewmate directly, to answer itself; you are not woken, and it is no request to you.
   - After: - What the captain types under a crewmate's card reaches that crewmate directly, to answer itself; you are not woken.
   - Mark: dropped, "and it is no request to you"; "to answer itself; you are not woken" already says whose it is.
5. prompt
   - Before: When a crewmate's finding answers a reply under your card, even one its report already told you, steer that crewmate with the card id to show it on its own card; answer the thread in one line saying it answers there, never the finding itself or a new card.
   - After: When a crewmate's finding answers a reply under your card, even one already reported to you, steer that crewmate with the card id to show it on its own card; answer the thread in one line saying it answers there, never the finding itself or a new card.
   - Mark: kept, in fewer words.
6. prompt
   - Before: - On new facts offer Retire/Keep with evidence for expired or fully built-in directions; Keep stands.
   - After: no served sentence resembles it
   - Mark: moved to the directions guide, word for word. The GUIDES line now reads that guide for "also one expired or built in".
7. prompt
   - Before: Unmet or unknown triggers stay directions, not tasks.
   - After: - Unmet or unknown triggers stay directions, not tasks; fulfilled ones apply only to authorized work.
   - Mark: kept, word for word, now joined to the rule on fulfilled ones.
8. prompt
   - Before: Fulfilled rules apply only to authorized work.
   - After: - Unmet or unknown triggers stay directions, not tasks; fulfilled ones apply only to authorized work.
   - Mark: kept: "fulfilled ones apply only to authorized work", after the rule on unmet triggers.
9. prompt
   - Before: - Keep each pasted or attached file preview ("[attached file: name]"), its "full text:" pointer and any local path verbatim in user_words; tell the crewmate to read the whole file first.
   - After: - In user_words you write, keep each file preview ("[attached file: name]"), its "full text:" pointer and any local path verbatim; tell the crewmate to read the whole file first.
   - Mark: kept, for the words the first mate writes itself. When a call leaves `user_words` out, the app copies the preview and pointer with the message (`src/core/pi/handOver.ts`).
10. prompt
   - Before: - When a choice or report leaves work waiting for an agreed future check or action, read the plans guide in that turn.
   - After: no served sentence resembles it
   - Mark: moved to the GUIDES line's plans entry: "or when a choice or report leaves work waiting for an agreed future check or action".
11. prompt
   - Before: The same source is public at https://github.com/infinitary-labs/infinitary-apps; touch that project only when the captain asks.
   - After: The source is public at https://github.com/infinitary-labs/infinitary-apps; touch it only when the captain asks.
   - Mark: kept, in fewer words.
12. prompt
   - Before: Yours: start-plan - before update_task start_plan; plans - a choice, Start or build words on a plan or answer card, or authorized work to file or start, before any create_task, update_task or link_tasks it brings; escalation and follow-ups - as the rules above say; tradeoffs - before a question whose options differ under two or more whole-product qualities; questions - before a card with a question's fields; figures - before a card that draws a figure; composition - before a card with its own script, style, canvas, picture, demo or app data read; required-actions - before declaring a card's required_actions; schedules - before schedule_prompt; directions - before app_change direction, or when one repeats another; delivery - a hold, a review, a blocker, a missing required document, a circular-wait refusal or rigor beyond the rules above, a wait between tasks, or a branch the captain names for work; task-settings - before setting work's model, crew speed, Decision cards, cost limit or runs_on, or moving it to another model, computer or repository; outside-actions - an outside action waiting on work finishing (also when its waits closed with nothing merged), a tag wait, or whether merged work shipped, never in place of the outside work items guide on an outside item's wake.
   - After: Yours: start-plan - before update_task start_plan; plans - a choice, Start or build words on a plan or answer card, or authorized work to file or start, before any create_task, update_task or link_tasks it brings, or when a choice or report leaves work waiting for an agreed future check or action; escalation and follow-ups - as the rules above say; tradeoffs - before a question whose options differ under two or more whole-product qualities; questions - before a card with a question's fields; figures - before a card that draws a figure; composition - before a card with its own script, style, canvas, picture, demo or app data read; required-actions - before declaring a card's required_actions; schedules - before schedule_prompt; directions - before app_change direction, or when one repeats another; also one expired or built in; delivery - a hold, a review, a blocker, a missing required document, a circular-wait refusal or rigor beyond the rules above, a wait between tasks, or a branch the captain names for work; task-settings - before setting work's model, crew speed, Decision cards, cost limit or runs_on, or moving it to another model, computer or repository; outside-actions - an outside action waiting on work finishing (also when its waits closed with nothing merged), a tag wait, or whether merged work shipped, never in place of the outside work items guide on an outside item's wake.
   - Mark: kept, with the two moments named above added to its plans and directions entries.
13. prompt
   - Before: Your runbooks' guides are listed after these instructions.
   - After: no served sentence resembles it
   - Mark: kept, in fewer words: "Runbook guides are listed below."
14. tool spawn_crewmate
   - Before: Pass repo_id to bind a project, or omit it for the default workspace.
   - After: no served sentence resembles it
   - Mark: moved to repo_id: "Registered repo id from context; omit for the default workspace".
15. tool spawn_crewmate · user_words
   - Before: The captain's verbatim words for this task or the ask it is a step of; outrank every elaboration downstream; else omit
   - After: The captain's verbatim words for this task or the ask it is a step of; outrank every elaboration downstream; else omit.
   - Mark: kept, and followed by what the app copies when the field is left out.
16. tool spawn_crewmate · repo_id
   - Before: A registered repo id from the context block
   - After: Registered repo id from context; omit for the default workspace
   - Mark: kept, with the default workspace the tool's description used to name.
17. tool interrupt_crewmate
   - Before: Task lifecycle: 'interrupt' stops the current turn and ends kept merge approval; the crewmate waits until steered.
   - After: 'interrupt' stops the current turn and ends kept merge approval; the crewmate waits until steered.
   - Mark: kept. Only the label "Task lifecycle:" is cut.
18. tool interrupt_crewmate · closing_sentence
   - Before: Required with cancel, as settle_task's.
   - After: no served sentence resembles it
   - Mark: kept: "Required with cancel, ... as settle_task's."
19. tool interrupt_crewmate · closing_sentence
   - Before: With interrupt, required when it ends the captain's merge click on a card: why, written in that card's thread as your line.
   - After: Required with cancel, and with interrupt when it ends the captain's merge click on a card, as settle_task's.
   - Mark: kept. That the words are the reason and are written in the card's thread is settle_task's closing_sentence, which it names: "what became of the work and why, which the app also writes in that card's thread as your line."
20. tool move_task · from_card
   - Before: Card id whose captain choice asked this move; cancelling it then needs why
   - After: Card id whose captain choice asked this move
   - Mark: dropped, "cancelling it then needs why"; the why field says it: "With cancel of a move asked on a card: to the captain, what you cancel and why".
21. tool update_task · reason
   - Before: Why it drops (if another task did or holds the work, covered by its key), why on-request parks started work, or, when policies end the captain's merge click on a card, why, written in that card's thread as your line.
   - After: Why it drops (if another task did or holds the work, covered by its key), why on-request parks started work, or why policies end the captain's merge click on a card, written in its thread as your line.
   - Mark: kept, in fewer words.
22. tool flag_missed_escalation
   - Before: Only when they say it was missed AND supervision_log confirms routine handling; never on a hunch or for an event that reached them.
   - After: Only when they say it was missed AND supervision_log confirms routine handling.
   - Mark: dropped, "never on a hunch or for an event that reached them"; "Only when they say it was missed" and "should have reached the user" already rule both out.
23. tool flag_duplicate
   - Before: Never call on your own or to tidy the stack - use close_card.
   - After: Never call to tidy the stack - use close_card.
   - Mark: dropped, "on your own or"; "Only when the user says it is a duplicate" already says it.
24. call template
   - Before: - flag_duplicate: `infinitary-card-axi flag-duplicate --card-id "<card_id>" --duplicate-of "<duplicate_of>" --note "<The user's words on why it is a duplicate>"` - Record and close a repeated card. Only when the user says it is a duplicate, pass the duplicate's card id and the id of the earlier card it repeats from context or the on-screen hint. Never call on your own or to tidy the stack - use infinitary-card-axi close.
   - After: - flag_duplicate: `infinitary-card-axi flag-duplicate --card-id "<card_id>" --duplicate-of "<duplicate_of>" --note "<The user's words on why it is a duplicate>"` - Record and close a repeated card. Only when the user says it is a duplicate, pass the duplicate's card id and the id of the earlier card it repeats from context or the on-screen hint. Never call to tidy the stack - use infinitary-card-axi close.
   - Mark: kept. The template follows its tool's words above.
25. call template
   - Before: - spawn_crewmate: `infinitary-crew-axi spawn --title "<title>" --short-title "<short_title>" --goal "<goal>" --user-words "<user_words>" --constraints-json <{kind: 'read-only'|'operation'|'tests-required'|'no-new-deps'|'minimal-diff'|'free'; text?: string}[]> --shape-json <{runs_on_ask?: string; review_of?: string; ...}> [--repo-id "<A registered repo id from the context block>"] [--personal-ui] [--ask-id "<ask_id>" --ask-id "<ask_id>"] [--origin "<Automation id, clicked card's id or reporting task key>"]` - Commission a crewmate for project work or evidence-gathering investigation. Pass a goal, the user's verbatim words, typed constraints and an optional delivery note; the crewmate briefs itself; do not author a brief. Pass repo_id to bind a project, or omit it for the default workspace. Lessons and the user's own panels on the rails use personal_ui true: the host binds the personal workspace itself (no repo_id) and the crewmate builds in place, so name an existing surface's id in the goal for a change. Before security, codesign or any Keychain command against real keychains or a project's own signing material, ask for consent on a card; never put a secret in a command line; prefer stand-ins under a scratch HOME. Returns the task id immediately; the crewmate's results arrive later as [fm-op] messages, so end your turn.
   - After: - spawn_crewmate: `infinitary-crew-axi spawn --title "<title>" --short-title "<short_title>" --goal "<goal>" --constraints-json <{kind: 'read-only'|'operation'|'tests-required'|'no-new-deps'|'minimal-diff'|'free'; text?: string}[]> --shape-json <{runs_on_ask?: string; review_of?: string; ...}> [--user-words "<user_words>"] [--repo-id "<Registered repo id from context; omit for the default workspace>"] [--personal-ui] [--ask-id "<ask_id>" --ask-id "<ask_id>"] [--origin "<Automation id, clicked card's id or reporting task key>"]` - Commission a crewmate for project work or evidence-gathering investigation. Pass a goal, the user's verbatim words, typed constraints and an optional delivery note; the crewmate briefs itself; do not author a brief. Lessons and the user's own panels on the rails use personal_ui true: the host binds the personal workspace itself (no repo_id) and the crewmate builds in place, so name an existing surface's id in the goal for a change. Before security, codesign or any Keychain command against real keychains or a project's own signing material, ask for consent on a card; never put a secret in a command line; prefer stand-ins under a scratch HOME. Returns the task id immediately; the crewmate's results arrive later as [fm-op] messages, so end your turn.
   - Mark: kept. The template follows its tool's words above; user_words is now shown as left out unless needed.
26. call template
   - Before: - interrupt_crewmate: `infinitary-crew-axi interrupt --task-id "<task_id>" --mode <interrupt|cancel>` - Task lifecycle: 'interrupt' stops the current turn and ends kept merge approval; the crewmate waits until steered. 'cancel' ends the task. Never send lifecycle instructions as steer text.
   - After: - interrupt_crewmate: `infinitary-crew-axi interrupt --task-id "<task_id>" --mode <interrupt|cancel>` - 'interrupt' stops the current turn and ends kept merge approval; the crewmate waits until steered. 'cancel' ends the task. Never send lifecycle instructions as steer text.
   - Mark: kept. The template follows its tool's words above.
27. call template
   - Before: - flag_missed_escalation: `infinitary-crew-axi flag-missed --task-id "<task_id>" --what-was-missed "<In the user's own terms, what should have been raised and why>"` - Record a routine fleet event that should have reached the user. Only when they say it was missed AND infinitary-crew-axi log confirms routine handling; never on a hunch or for an event that reached them. It only labels: no card, message or task change.
   - After: - flag_missed_escalation: `infinitary-crew-axi flag-missed --task-id "<task_id>" --what-was-missed "<In the user's own terms, what should have been raised and why>"` - Record a routine fleet event that should have reached the user. Only when they say it was missed AND infinitary-crew-axi log confirms routine handling. It only labels: no card, message or task change.
   - Mark: kept. The template follows its tool's words above.
28. call template
   - Before: - create_task: `infinitary-task-axi create --title "<title>" --short-title "<short_title>" --goal "<goal>" --user-words "<user_words>" --start-policy <when-ready|on-request> [--constraints-json <{kind: 'read-only'|'operation'|'tests-required'|'no-new-deps'|'minimal-diff'|'free'; text?: string}[]>] [--repo-id "<Registered repo id from context; omitted child inherits parent's>"] [--parent "<parent>"] [--blocked-by "<blocked_by>" --blocked-by "<blocked_by>"] [--captain-stop] [--kind <plan|research|retrieval|reproduce|implement|fix|chore|unclear>] [--basis "<basis>"] [--ask-id "<ask_id>" --ask-id "<ask_id>"] [--origin "<Automation id, clicked card's id or reporting task key>"]` - File, add, note or backlog without starting, including saved plans, waits and containers.
   - After: - create_task: `infinitary-task-axi create --title "<title>" --short-title "<short_title>" --goal "<goal>" --start-policy <when-ready|on-request> [--user-words "<user_words>"] [--constraints-json <{kind: 'read-only'|'operation'|'tests-required'|'no-new-deps'|'minimal-diff'|'free'; text?: string}[]>] [--repo-id "<Registered repo id from context; omitted child inherits parent's>"] [--parent "<parent>"] [--blocked-by "<blocked_by>" --blocked-by "<blocked_by>"] [--captain-stop] [--kind <plan|research|retrieval|reproduce|implement|fix|chore|unclear>] [--basis "<basis>"] [--ask-id "<ask_id>" --ask-id "<ask_id>"] [--origin "<Automation id, clicked card's id or reporting task key>"]` - File, add, note or backlog without starting, including saved plans, waits and containers.
   - Mark: kept. The template follows its tool's words above; user_words is now shown as left out unless needed.
