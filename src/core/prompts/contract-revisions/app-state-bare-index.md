# A bare app_state read answers an index

A nightly session audit found a first mate on a voice call read `app_state` with no area to answer whether it could change the main screen's layout.
The read answered every action with its value schema and current value, about 400,000 characters, and the conversation folded before the spoken answer, 28 seconds after the question.
The captain chose to build the audit's proposal: a bare read answers a short index, and an area or a named action answers in full as before.

What the first mate is now told, in its one home, the `app_state` description: a bare read answers each area's action names, and `area` or `action` answers them in full with schemas, current values and who may act.
`app_state` takes a new top-level parameter, `action`, which answers that one action's value schema, current value and who may act, without the area's lines and tiers; an unknown name is refused with the index's own pointer.
A later audit found that saving one standing direction read whole areas of about 100,000 characters, and the captain chose to add the one-action read here: a refused `area` or `read` now ends with how to read one action, in the reader's own flag.
The index itself ends with how to read on, in the reader's own flags (`area <area>`, `action <name>`, `area reads`).

The description grows by about 30 tokens and the new parameter by about 10 (`tests/firstmate-fixed-context.test.ts`).

The marked list from `node scripts/served-sentences.ts --base main`:

1. tool app_state
   - Before: App actions: schemas, current values, who may act (captainAllowed, firstmateAllowed); asked: the captain asked in any form, own-words: their typed words, judgment: your own reason, each at any wake.
   - After: Bare: each area's action names; area answers them in full: schemas, current values, who may act (captainAllowed, firstmateAllowed); action answers one's schema, current value and who may act; asked: the captain asked in any form, own-words: their typed words, judgment: your own reason, each at any wake.
   - Mark: kept. Every word of the old sentence stays; "App actions." becomes a sentence of its own, and the new words say that a bare read answers names only, an area the full lines and an action one action's schema, current value and who may act.
