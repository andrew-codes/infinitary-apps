# Trim crewmate field words a neighbouring text already says

A crewmate's largest reading (the Claude runtime, a pull request at the Careful level) stood 60 tokens over its budget, 33,852 against 33,792, once the card rules rewrite, the put-off by reply and the note naming `infinitary-task-axi sql` joined it.
The budget test read that case at 34,492, since it also counted `sql`'s schema as a typed tool, which no crewmate session holds: a session on tools leaves it out (`servedAsTools`) and names the command in a shell note (`commandOnlyNote`).
The test now counts what the session is served, the note included and the schema left out; both budgets and both lines are unchanged.
This trim takes 113 tokens out, so that reading comes to 33,739 and keeps 53 tokens of room.

What leaves the tool text is a field's words that its own tool, its parent field, CARD REPLIES or the wake bringing the work already says; each field is still served, and what it accepts is unchanged.
Each rule's one home, which `tests/crewmate-fixed-context.test.ts`'s ledger names except the put-off's return, which the thread-steer wake says and `wakes.words.crewmate.test.ts` holds, is quoted in its mark.
No rule's home is a refusal, and no protected sentence moves.
It stops at 53 tokens of room rather than the 90% target (30,412 tokens): how far to trim was left to the trimmer's judgment, and the remaining text is a protected sentence, pinned by a test, shown in a call's template, or a rule a turn needs where it is.

Served sentences removed or altered, comparing what a session is served on both sides: crewmate 16.
`node scripts/served-sentences.ts` reads the earlier version through its own test, so it also lists the `sql` tool's sentences; the command's help still serves each of them.

1. tool file_followup · test_failure
   - Before: A test failure; pass test_path too.
   - Mark: dropped as a repeat; the tool says "For a test failure, pass test_failure true and test_path (missing path refused; duplicates return existing key)."
2. tool file_followup · test_path
   - Before: The failing test's path.
   - Mark: dropped as a repeat; the same sentence of the tool says it.
3. tool report · stop · why
   - Before: The project instruction, check or captain's words that say to pause or ask.
   - Mark: dropped as a repeat; `stop` itself says "When the project's instructions, a check that asks for a person or the captain's words say to pause or ask before a review handoff or repair goes on".
4. tool reply · settles
   - Before: Its choices go and their message is its answer.
   - Mark: dropped as a repeat; CARD REPLIES says "its choices go and their message is its answer."
5. tool reply · puts_off
   - Before: It leaves Waiting on you and comes back then.
   - Mark: dropped as a repeat; the thread-steer wake, which brings the captain's reply, says "The card leaves Waiting on you and the same card comes back then with its choices."
6. tool check_change · conflictRepair · evidence
   - Before: How you compared the approved behavior
   - Mark: dropped as a repeat; `conflictRepair` itself says "Few lines or only conflicted files is not proof: compare behavior."
7. tool check_change · conflictRepair · validation
   - Before: The validation you ran at toHead
   - Mark: dropped "at toHead"; the field's name says the rest, and `conflictRepair` says "toHead the pushed head".
8. tool check_change · captainGuidance · evidence
   - Before: Why the captain's words do or do not change the work
   - Mark: dropped as a repeat; `captainGuidance` itself says "evidence says why." after what each impact means.
9. command infinitary-task-axi report · stop.why
   - Mark: the command's help serves the field's words, so its mark is 3.
10. command infinitary-task-axi followup · --test-failure
    - Mark: as 9; its mark is 1.
11. command infinitary-task-axi followup · --test-path
    - Mark: as 9; its mark is 2.
12. command infinitary-card-axi reply · --settles
    - Mark: as 9; its mark is 4.
13. command infinitary-card-axi reply · --puts-off
    - Mark: as 9; its mark is 5.
14. command infinitary-change-axi check · conflictRepair.evidence
    - Mark: as 9; its mark is 6.
15. command infinitary-change-axi check · conflictRepair.validation
    - Mark: as 9; its mark is 7.
16. command infinitary-change-axi check · captainGuidance.evidence
    - Mark: as 9; its mark is 8.
