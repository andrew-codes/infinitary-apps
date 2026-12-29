# Trim first mate tool text a wake, a guide or the core already says

The first mate core read 110 tokens over its budget (21,930 against 21,820) after the start-direction text added 185 tokens and later changes 11 more.
The trim of the start-direction text brought it back to 21,817, 3 tokens under; this trim takes 210 more, so the core reads 21,607 and keeps 213 tokens of room for the next growth.
The crewmate prompt and both budgets are unchanged; one sentence moves into the delivery guide.
The words cost nothing: about 210 tokens leave the first mate core and about 15 join the delivery guide, which is read only when its moment comes.

Each rule taken out of a tool text is still said in one home, which `tests/firstmate-fixed-context.test.ts`'s ledger names: the core, the delivery, start-plan and outside-actions guides, the provider-stuck, line-wait and flagged correction-review wakes.
No rule's home is a refusal.
It stops at 213 tokens of room rather than the 90% target (19,638 tokens): the captain left how far to trim to the trimmer's judgment.

Served sentences removed or altered (`node scripts/served-sentences.ts`):

1. tool update_task
   - Before: A rejected result is the escalation guide's.
   - Mark: dropped as a repeat; the core still says "Escalation is the user's move: read the escalation guide when the user rejects a result in their own words".
2. tool update_task · unstick
   - Before: Provider-stuck or crash-held tasks, or restart for one whose conversation is full: restart continues in a fresh conversation; move takes the app's pick on another provider.
   - After: Provider-stuck or crash-held tasks, or restart for one whose conversation is full: the way its wake names.
   - Mark: moved; the provider-stuck and crash-held wakes say "update_task task <key> unstick restart, to continue in a fresh conversation from its brief and record; or update_task task <key> unstick move, to move it to <model> off <provider>", and the failed-turn wake for a full conversation says "update_task task <key> unstick restart starts one now".
3. tool update_task · start_plan
   - Before: On an approved plan's key: files every part and step its card declared, as the start-plan guide says.
   - After: On an approved plan's key, as the start-plan guide says.
   - Mark: moved; the start-plan guide says "update_task start_plan, on an approved plan's key, files every part and step its card declared, with each link, in one write".
4. tool update_task · hold
   - Before: Hold started idle work for time, an outside event or an app update no message can speed. Fields, wake rules and when a wait is a link instead: the delivery guide. null lifts it.
   - After: Hold started idle work for time, an outside event or an app update no message can speed. Fields, wake rules and when a wait is a link instead: the delivery guide.
   - Mark: moved; the delivery guide says "Any turn, on_event or on_update ends it sooner, telling the task what arrived. null lifts it".
5. tool create_task · doer
   - Before: ... its start (start_now, the captain's Start, or blocked_by closing for when-ready) hands it to you and no crewmate starts on it. Omit for crew work.
   - After: ... its start hands it to you and no crewmate starts on it. Omit for crew work.
   - Mark: kept; the cut list of ways a task starts is what start_policy already says ("when-ready starts when blocks/holds clear. on-request (the default): no crewmate starts on it until update_task start_now") and the captain-start wake brings the captain's Start.
6. tool create_task · waits_for
   - Before: A side_effect task's outside event instead of a moment, such as a deploy run: {integration, event, filter?, why}, as a plan part's waits_for.
   - After: A side_effect task's outside event instead of a moment: {integration, event, filter?, why}.
   - Mark: moved; the outside-actions guide says "waits_for {integration, event, filter?, why} keeps it unstarted until that outside event, such as a deploy run", and the shape it shares with a plan part stays written out.
7. tool spawn_crewmate · shape (review_of)
   - Before: Task whose committed work an independent reviewer checks read-only; its fields: the delivery guide. On a planning task it critiques the ready plan card instead.
   - After: Task whose committed work an independent reviewer checks read-only; its fields: the delivery guide.
   - Mark: moved; the delivery guide, which this text names for review_of's fields, now says "On a planning task the review critiques the ready plan card instead."
8. tool spawn_crewmate · start_after (when_quota_resets)
   - Before: quota returns for a scope: a provider name from the quota line, or bucket:premium / bucket:high / bucket:medium / bucket:low
   - After: quota returns for a scope: a provider name from the quota line, or bucket:<premium|high|medium|low>
   - Mark: kept; the same four buckets in fewer characters.
9. tool steer_crewmate
   - Before: The result says when it queued for the next turn.
   - Mark: dropped; a steer's result says it was queued itself, so the sentence describes the answer the call already shows.
10. tool correction_case · secondReach
    - Before: On offer, a second Keep button's reach, same wording.
    - Mark: moved; the flagged correction-review wake says "Give secondReach as the other reach the captain would plausibly want instead, such as everywhere beside a project, so the card offers both Keeps."
11. tool correction_case · directionId
    - Before: On offer, the kept direction from inspect's keptDirections this rewords.
    - Mark: moved; the flagged correction-review wake says "When the correction changes what a kept direction in inspect's keptDirections says, offer its whole new wording with that directionId and expectedRevision".
12. tool correction_case · untilTask
    - Before: On offer, the key of the open task whose finish retires the rule.
    - Mark: moved; the flagged correction-review wake says "offer it with untilTask: the app retires it once that task is done."
13. tool locate_project
    - Before: return up to 8 candidates with git repo status, origin remote and repo_id when managed. With the captain's sign-in, also search up to 1,000 hosted projects, by owner/name or pasted address; matches first, else newest, each with the origin app_change project-setup kind clone takes.
    - After: Up to 8 candidates, with repo_id when managed. With the captain's sign-in, also search up to 1,000 hosted projects, by owner/name or pasted address, each with the origin app_change project-setup kind clone takes.
    - Mark: dropped "git repo status, origin remote" and "matches first, else newest"; both describe the answer's own fields and order, which the answer shows.
14. tool move_task · stay_from
    - Before: Instead of a move, alone: the captain keeps this task where its run waits, by the card or d: id its wake names. The app records it in the feed, and later line waits leave the task off the move card until it closes; a move the captain asks for still goes.
    - After: Instead of a move, alone: the captain keeps this task where its run waits, by the card or d: id its wake names; a move the captain asks for still goes.
    - Mark: moved "later line waits leave the task off the move card", which the line-wait wake says for each task the captain kept: "Tasks under kept were already kept on this computer by the captain and stay off the card."; dropped "The app records it in the feed" and "until it closes", which describe what the app does and ask nothing of the first mate.
