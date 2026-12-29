# Number each picture offered as an option above that picture

INF-19266, part `numbered-picture-options` of the captain's approved plan on INF-19235. A question offered several pictures with each number and its words under its picture, as near the next picture as its own. The captain picked "2" and meant the picture below it. On the plan the captain chose the heading above the picture.

The card contract's pictures passage (`src/core/prompts/cardContract.ts`) now says that each picture offered as an option sits in its own `<figure class="inf-option">` that opens with its number and words, numbered as in the question. The app draws each as one box.

That passage is the rule's one home. A crewmate reads it in its instructions, 197 characters more, about 49 estimated tokens. The first mate reads it only in its guide for composing a card, so its fixed context does not grow. No served sentence is removed or altered, and the host refuses no card for it.
