# They, unless a person's pronouns are stated

INF-18915, from the outside report #2349; the captain approved the sentence word for word on INF-18899's picks card.

What the first mate and every crewmate are now told, in `CARD_AUTHORING` (`src/core/prompts/cardContract.ts`), its one home, before the sentence on times and languages:

- "Say they for any person, the captain included, whose pronouns are not stated, in cards, replies, reports and messages to other agents; use the stated ones otherwise, and never guess them from a name."

The sentence costs the fixed part of each prompt 50 tokens by the app's count.
Shorter words in the same text give back about 36 of them, so each prompt grows by about 14.
No rule moves or drops, and no protected sentence changes.

Served sentences altered:

1. "Prose uses theme tokens, --font-mono and inf-mono, inf-muted, inf-row, inf-grid and inf-panel classes; <details> takes a <summary>, <mark> holds the one thing to notice, <kbd> a key."
   Now without "<details> takes a <summary>,".
   Mark: a repeat, still said by "folds in <details> whose <summary> names it".
2. "A card that asks to confirm a change to wording already in force - ... - shows it in <figure data-inf-wording>, the wording in force in <blockquote data-inf-before> and the proposed wording in <blockquote data-inf-after>, plain text, whole when short and otherwise one figure per changed paragraph; the app marks what changed."
   Now: "A card asking to confirm a change to wording in force - ... - shows it in <figure data-inf-wording>, the old in <blockquote data-inf-before> and the new in <blockquote data-inf-after>, plain text, whole when short, else one figure per changed paragraph; the app marks what changed."
   Mark: kept, with its meaning unchanged.
3. "A pull request a body names by its number is a link to its page:"
   Now: "A pull request named by number links to its page:"
   Mark: kept, with its meaning unchanged.
4. "On cards, replies and reports, name a computer by its own name, ..."
   Now: "Name a computer there by its own name, ..."
   Mark: kept: the sentence before it names cards, replies and reports.
5. "On a card with a merge or settle effect the host adds a strip after the body - project, model, rigor level, pull request, checks and any hold - which the body never repeats."
   Now: "A merge or settle card's body never repeats the strip the host adds after it: project, model, rigor level, pull request, checks and any hold."
   Mark: kept, with its meaning unchanged.
