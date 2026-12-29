# Words to copy from a step or a reply also sit in a Copy block

INF-16337's nightly session audit found a step that had the captain send a message to a reporter.
The captain asked for the exact words; the first mate put them into the step's instructions, which the step's card draws as a numbered list item with no Copy.
The captain chose to start finding 1 as "a minimal instruction tweak only, to nudge the agents that text snippets the user is expected to copy should be written in a copyable text block".
So no step field and no change to how a step's card is drawn.

What changed for the first mate and every crewmate:

- `CARD_AUTHORING`'s text-to-take-out sentence now adds that a step's instructions and a thread reply draw no Copy, so words the captain is to copy from either also sit in a `data-inf-copy` block on a card.
  A step still carries its words verbatim in its instructions, as emit_card's `required_actions` wording asks; the card block is in addition, never a pointer from the step.

Home: `CARD_AUTHORING` (`src/core/prompts/cardContract.ts`), which both seats read, so the rule is said once.
The sentence grows by about 25 tokens of fixed context (characters / 4) for each seat.

Served sentences removed or altered (`node scripts/served-sentences.ts`):

1. card authoring · text to take out
   - Before: Text the captain will take out of the app as written, such as a drafted email, message, reply or command, sits whole in one block marked data-inf-copy holding only that text; the app draws its Copy.
   - After: Text the captain will take out of the app as written, such as a drafted email, message, reply or command, sits whole in one block marked data-inf-copy holding only that text; the app draws its Copy. A step's instructions and a thread reply draw none, so words the captain is to copy from either also sit in such a block on a card.
   - Mark: kept, with one sentence added, since a step's card and a thread reply give the captain no Copy for words they are to send.
