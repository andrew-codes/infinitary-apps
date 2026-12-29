# A card may use a Mac's camera

INF-17695, a part of INF-17658's approved plan: the captain chose that Infinitary itself holds the Mac's camera permission.
Card authors, the first mate and a crewmate, were told to handle "a refusal (a Mac offers no camera)".
A Mac now offers a card its camera once a person allowed it, so the words in brackets are gone and the rest of the sentence stands: a refusal is still handled the same way on every computer.
Its one home stays the card contract (`src/core/prompts/cardContract.ts`); `docs/card-authoring.md` holds the longer guide.

The sentence it alters, from `node scripts/served-sentences.ts`:

- "Call it from a labeled button's press, handle a refusal (a Mac offers no camera) and the tracks' ended, mute and unmute, and send what was captured only from a press."
  Kept without "(a Mac offers no camera)", which is no longer true.

It costs no tokens and gives back about six.
