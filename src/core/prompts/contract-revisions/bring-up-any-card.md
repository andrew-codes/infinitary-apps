# Bring up any card the captain names

The captain asked that bringing up a card by its title find exactly the card they mean, even when their words differ from the title the crew wrote; this is part first-mate-bring-up of that plan, which the captain approved with "ask which" for when two cards fit.
Before it, the first mate once answered that it could not bring a card to the front, since show-card was named only in app_state's catalog, and a closed card was reachable only through a task whose title or goal held the typed phrase whole.

What the first mate is now told:

1. A context section, `open_cards_note`, beside `open_cards` (its one home): a bring-up or a put-aside is app_change show-card or card-aside with value.cardId set to a card_id from open_cards; a bring-up first runs open_work search on a few words of the ask, unless the captain named a card_id, since an open card that fits does not rule out a closed one that fits too; bring up the card the captain means, and when two or more fit, open or closed, ask which, naming the two or three closest titles. It is served whole once per conversation and again after a fold, as the other whole sections are, so it adds nothing to the fixed context (517 characters, about 130 tokens, once per conversation and after each fold).
2. `open_work` takes `search` (its one home for how the search reads): cards open or closed whose title or task's title holds every word, newest first, twenty a page, each with its card id, title, task key and task title, and its place or when it closed; a longer list names its next page.
3. show-card's catalog line (still the move's own rule) reads cardId from open cards, open_work search, or a task's resolution by key.

Served sentences removed or altered (`node scripts/served-sentences.ts`):

1. tool open_work
   - Before: card reads an open or closed card's body and thread.
   - After: card reads an open or closed card's body and thread; search finds open and closed cards by words.
   - Mark: kept; the search's words added.
2. catalog show-card
   - Before: Read cardId from open cards or resolution.card.id in tasks by key.
   - After: Read cardId from open cards, open_work search or resolution.card.id in tasks by key.
   - Mark: kept; the search added as a source of cardId.
