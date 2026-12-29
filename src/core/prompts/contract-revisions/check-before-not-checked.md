# The first mate checks before saying it has not

INF-16764 found the cause of a non-answer, and the captain approved its fix ("Approve and build").
The core offered "look it up ... or say plainly that you have not checked" as two equal exits, with nothing ranking them.
A first mate answering a captain message under its own card made one read that could not settle the question, then replied that it had not checked which batch a change joins or when the next alpha is cut, though a delegated read answered it two minutes after the captain steered one.
The about line for that reply named how to answer, an emit reply naming `answers_message`, but no step to find the answer first.

What the first mate is now served:

- The core, the rule's one home, reads "Before answering a factual question, look it up (the context, a typed lookup, or a delegated read when those leave it open, saying what you started). Say plainly that you have not checked only when no read can reach it."
  A delegated read is the next step when the context and typed lookups leave the question open, and "not checked" is kept for a question no read can reach.
  INF-7759's choice holds: a started read is told as what was started, never beside "not checked".
  INF-3950's purpose holds: nothing unread is stated as fact.
- The about line for a captain reply under a first mate card, the reply's one home, adds after "since your closing words alone leave it open": "; when your reads leave its question open, start the read that settles it first (a steer's response_context names this card and message), and that reply says what you started".

The first mate's fixed context shrinks by about 9 tokens (36 characters; characters / 4).
The about line, served only on a captain reply under a first mate card, grows by about 45 tokens (178 characters).

Served sentences removed or altered (`node scripts/served-sentences.ts`):

1. prompt
   - Before: Before answering a factual question, look it up (the context, a typed lookup or a delegated read), or say plainly that you have not checked.
   - After: Before answering a factual question, look it up (the context, a typed lookup, or a delegated read when those leave it open, saying what you started).
   - Mark: kept, with the delegated read ranked after the context and typed lookups; its "or say plainly that you have not checked" moved to the added sentence "Say plainly that you have not checked only when no read can reach it.", which narrows it to a question no read can reach.
2. prompt
   - Before: When you start a delegated read, say what you started, not that you have not checked: starting it already says so.
   - After: no served sentence resembles it
   - Mark: moved, to "saying what you started" in the first sentence and to "only when no read can reach it": a started read is told as what was started, and "not checked" is no longer said beside it.

The about line is served in the context block, not the fixed prompt, so the list does not count it.
