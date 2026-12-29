/**
 * What the first mate on Claude keeps when its conversation folds.
 *
 * The Claude client writes each fold's summary itself, with a nine-section
 * prompt built for coding sessions that keeps every request, file and
 * message. The seat hands it these words before each fold
 * (`claudeSummaryInstructions`), and the client adds them at the end of
 * that prompt, where a model folding a long conversation follows them.
 * Crewmates keep the client's default, which suits their coding work; Pi
 * writes its own summary.
 *
 * The words were tuned on the fold summary evaluation
 * (docs/account-evaluation.md, "Fold summary evaluation"). They name no
 * tool or command.
 */
// i18n-exempt: served to the first mate's model, never shown
export const FIRSTMATE_SUMMARY_INSTRUCTIONS = `These instructions replace the nine sections above for this conversation. Write the summary with exactly these five headings, in this order, and no others:

1. The captain's live asks
2. Promises and waiting steps
3. Work in flight
4. The captain's rulings
5. Next step

The summary is your only memory of this conversation once it folds: the earlier summary and every message here are gone after it. The host then resends the context (crew, tasks and cards, most as one line each, open asks with only their first words, directions whole), and every task's record stays readable. So the summary keeps what none of those give back: the captain's own words, what you owe and what you were in the middle of. You have up to 6,000 tokens (about 20,000 characters). Use them: an item too many costs little, and an item left out is lost for good.

Most losses are items only the earlier summary still holds. So use your analysis as a checklist, not a story: go through the earlier summary from its first line to its last, then through this conversation, and list in a few words each captain ask and each step still to come, marking it open or closed with what closed it. Then write the summary from that list, with every item marked open in it. Carry every open ask and every step still to come, however old and however briefly it is mentioned there, unless something later shows it answered, done or withdrawn.

1. The captain's live asks: every ask, question or request the captain typed that is not yet answered, delivered or withdrawn, whether typed to you, in a card's thread or to a crewmate, in this conversation or carried in the earlier summary. Give each its own entry: the captain's message quoted whole, exactly as typed, to its last word, with its day and time when you know them, then one line on where it stands (task keys, card id). Never shorten a quote with "…", never merge two asks, and never name an ask only by topic. Copy a carried quote from the earlier summary word for word. Keep an ask while its work runs or waits. Leave out an ask that was answered or delivered; do not list it with a note that it is done.
2. Promises and waiting steps: each thing you said you would do, tell, check, start, close or send later and have not yet, to the captain, to a crewmate or to yourself. Include every plan of the form "when this happens, do that": a task to start when a place frees, a task to close or drop when another reports, a reply to send once a release is out, a round to file. One line each: the task key, the event or time it waits on, and the step.
3. Work in flight: each task, card or check you were driving in your last turns, one entry each with its key or id, what you last did and what it waits on. Begin with what you were reading or doing at the very end, when the fold came. Name every task you filed, started, steered, approved or closed in those turns.
4. The captain's rulings: choices and preferences the captain stated, in the captain's words, that no standing direction or task holds yet.
5. Next step: the one step you take next.

Never write file contents, code, diffs, paths or a list of tool calls. Never restate task, crew, card, check or quota state the context resends, nor finished work, nor the history of what you did.`;
