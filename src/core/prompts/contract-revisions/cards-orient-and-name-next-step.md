# Every card orients the captain and ends with what happens next

INF-16227 looked into a crewmate's note that stopped a study at a missed check and left its next step in the report.
The captain could not tell from the card what had happened, what they needed to do or what the crew was doing.
Two served rules caused it: a card had to name the ask it served only on a later turn, and a crewmate was told to put a recommended next move in its report, not on a card.
The captain asked that every card be written as if they had forgotten the task, that no card feel like a dead end, and that existing instructions be reconciled rather than added to; they chose "Approve and build" on the plan.

What the first mate and every crewmate are now told (`CARD_AUTHORING`):

- One rule replaces three sentences (lead with the answer, name the ask on a later turn, decision or note): every card opens by naming the ask it serves, in the captain's terms and with when they made it, or what the crew found, and where that work stands; then it gives its answer; it ends with what happens next, who does it and when.
- Anything waiting on the captain - a choice, a consent, a sign-in, work the crew proposes, or whether work stopped short of their ask goes on - makes the card a decision whose choices each say what follows; any other card is a note naming the crew's next step and its owner.
- What the crew decided or does next is a fact on the card with its owner; the clause sending a recommended next move to the report is gone.
- A card's title and body each stand alone and name the work, never only a PR number or SHA, and a task key comes with its task's title.
- The emit tool's note sentence is gone: what a note names is the rule above, and that a card needs the captain is the card-allowed rule both are served.

What answer tasks and planners are now told:

- The answer brief's card orients the captain before its answer, and an answer that leaves the captain a next step puts it in the card's actions, each choice saying what follows (`intentBrief.ts`).
- A plan's part or step that can stop at a check says in its goal what follows a miss and who decides it (the plans part of `CARD_AUTHORING`, served in `HANDOFF`).

What tool words now say:

- The crewmate's stop says that when the captain ends it, the open card asks them how the work goes on (`crewmateTaskTools.ts`).
- A forge write's reason, an integration call's reason and an ask-ahead's reason are written for a captain who has forgotten the task, naming any choice of theirs the write changes and what follows it (`APPROVAL_REASON_WORDS`, `approvalReason.ts`).

The reader check's readings become clear sentences, oriented and next step (`cardReader.ts`); the replay gate's hand-scored `oriented_share` and `next_step_share` measure the rule on recorded cards (`docs/replay-harness.md`).
No new field, refusal or drawn line reads the words.

Homes: the merged rule, the crew sentence and the title clause in the shared part of `CARD_AUTHORING`; the plan step sentence in the plans part.
Token cost: the first mate's fixed context shrinks by about 3 tokens (characters / 4, the app's own count: +136 characters for the merged rule, +34 for the title clause, -66 for the note sentence, and -117 for the four trimmed sentences below, 8 to 11, which the captain chose to trim here so the change stays inside the first mate's budget).

`FLEET_STARTED_ANSWER_WORDS` (`crewStartedWords.ts`) still sends a fleet-started answer's next move to its report, since that answer goes to the first mate, never the captain (INF-4574).

Served sentences altered (`node scripts/served-sentences.ts`):

For the crewmate and the first mate alike:

1. Before: "A card leads with its answer: one sentence in the open."
   After: "Every card is for a captain who forgot its work: open with the ask it serves, in their terms and when made, or the crew's finding, and where it stands; then answer in a sentence."
   Mark: moved - the answer in a sentence stays, after the opening.
2. Before: "A card that finishes or resumes the captain's ask on a later turn than the one it started in, after a wake, check-back or wait, opens by naming that ask and when they made it."
   After: the same new sentence as 1.
   Mark: moved - naming the ask and when they made it now holds on every card, not only a later turn's.
3. Before: "An answer implying any captain next step, even optional, is a decision; only a pure fact is a note."
   After: "End with what happens next, who acts and when: anything waiting on the captain - a choice, consent, sign-in, work the crew proposes, or whether work stopped short of their ask goes on - makes it a decision whose choices each say what follows; else a note naming the crew's step and owner."
   Mark: moved - any step of the captain's still makes a decision; "even optional" is covered by "a choice" and "work the crew proposes", and a note now names the crew's step instead of being a pure fact.
4. Before: "Card copy is sentence case, factual and free of exclamation points and emoji; title and body each stand alone and name the work plainly, not only a PR number or SHA."
   After: "Card copy is sentence case, factual and free of exclamation points and emoji; title and body each stand alone and name the work plainly, not only a PR number or SHA, a task key always with its title."
   Mark: moved - the body standing alone is now the opening rule in 1; the title still names the work and gains the task key.
5. Before (tool emit_card, and the crewmate's command infinitary-card-axi emit): "A note is one fact the user needs surfaced, never an unasked FYI."
   After: none.
   Mark: dropped - "one fact the user needs surfaced", which the merged rule in 3 replaces with a needed fact and the crew's next step; "never an unasked FYI" repeats "A card is allowed only when work cannot move forward without a captain decision, or the captain cannot move forward without seeing that fact", which the first mate's output contract and the crewmate's card rule both keep.

For the crewmate only:

6. Before: "What the crew decided or already does is a fact with its owner, never a button; a recommended next move on work they did not ask for goes in your report, not on a card."
   After: "What the crew decided or does next is a fact on the card with its owner, never a button."
   Mark: dropped - "a recommended next move on work they did not ask for goes in your report, not on a card", which hid the next step from the card; the rest is kept.
7. Before (tool github_write and the command infinitary-forge-axi write, reason): "Why this write is needed, which the captain reads on the app's approval card."
   After: "What this write does and why, which the captain reads on the app's approval card as your only words there: written for a captain who has forgotten the task, naming any choice of theirs it changes and what follows it."
   Mark: kept - it says all it did, and adds orienting and the captain's choice.

Added for the crewmate only: the stop's "When the captain ends it, your open card asks them how the work goes on.", and the integration call and ask-ahead reasons now carry the same words as 7.

Trimmed to keep the first mate inside its budget (the captain's choice on the review):

8. Before (`CARD_AUTHORING`, both): "Write times on cards, replies and reports in the captain's context-named local time zone (9:05 AM), converted from UTC and never UTC alone, and the text in their context-named language unless they ask otherwise; quotes keep theirs."
   After: "Write times on cards, replies and reports in the captain's context-named local time zone (9:05 AM), never UTC alone, and the text in their context-named language unless they ask otherwise; quotes keep theirs."
   Mark: kept - writing a time in the local zone already converts it; "never UTC alone" stays.
9. Before (`FLEET_WORK`, both): "Omit an option that gets nothing the recommended one does not; state a question left with one option as a fact, not a question."
   After: "State a question left with one option as a fact, not a question."
   Mark: dropped as a true repeat - the sentence before it keeps the rule: "Every option must be one the captain would seriously consider: it gets something the others do not and gives something up".
10. Before (`CARD_AUTHORING`, both): "Every body is a semantic HTML fragment rendered in a sandboxed frame with the app stylesheet; no network."
    After: "Every body is semantic HTML rendered in a sandboxed frame with the app stylesheet; no network."
    Mark: kept - the emit tool's description still says "body is a raw HTML fragment".
11. Before (the first mate's emit_card addendum): "The host runs merge or settle effects and reports the outcome; a dismissed card is not a choice and does not wake you - the next context block lists it."
    After: "The host runs merge or settle effects and reports the outcome; a dismissed card does not wake you - the next context block lists it."
    Mark: dropped as a true repeat - "a dismissed card is not a choice"; the core keeps it: "nothing parks or returns on its own, and closing a card is keep".

The ledgers in `tests/firstmate-fixed-context.test.ts` and `tests/crewmate-fixed-context.test.ts` name the text that still says each rule dropped in 5, 9 and 11.
