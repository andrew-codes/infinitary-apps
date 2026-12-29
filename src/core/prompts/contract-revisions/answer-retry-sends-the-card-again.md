# The answer retry sends a refused card again for a message typed to the first mate

Outside issue #505, reproduced by INF-11744 on stable 0.8.19 and main.
The captain asked the first mate about a task whose crewmate had a card up, typing in the main message box.
The first mate's card, sent without `answering`, was refused because the crewmate's card owns the work, and it wrote a line in that card's thread instead.
That line is a comment that ends no question (INF-8644), so the app sent its one answer retry, and the retry said to write on the crewmate's card with `emit_card` and its id.
A first mate that did so wrote another comment, and the message ended in the "may have missed your message" notice.
The retry also said to show the answer with `answering` true or answer in the card's thread, so it gave two instructions, and the specific one could not succeed.
The reproduction named this fix, and the outside intake's step after a reproduction started it.

What the first mate is now told:

- The `answer-missing` wake, for a message typed in the main message box whose card was refused because a crewmate's card owns the work: "Your card was refused because the crewmate's card <id> is already on screen for that work. They typed this to you, so a line on that card does not answer it: send your card again with emit_card and answering true. A reaction may stand in only when the message asks for nothing."
  It no longer says "write on it with emit_card and its id", and no longer offers "or answer in the card's thread".
- A message typed under a card keeps the retry's words as they were.

Served sentences this alters, both in that wake only (`node scripts/served-sentences.ts` reads the prompt and the tools, which this change leaves as they were, so the list is written here):

- "Your card was refused because the crewmate's card <id> is already on screen for that work: write on it with emit_card and its id." becomes the two sentences above for a message typed in the main message box: dropped, "write on it with emit_card and its id", since a line there can never answer that message.
- "Show them the answer now with emit_card and answering true, or answer in the card's thread; a reaction may stand in only when the message asks for nothing." becomes "A reaction may stand in only when the message asks for nothing." for that message: "show them the answer now with emit_card and answering true" moved into the refusal sentence, and "or answer in the card's thread" dropped.

Home: the `answer-missing` wake (`renderAnswerMissing` in `src/core/orchestrator/captainWakes.ts`).
No prompt text or tool description changes, so the fixed context is unchanged.
