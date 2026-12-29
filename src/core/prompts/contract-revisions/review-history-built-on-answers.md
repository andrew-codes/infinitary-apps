# The review history carries answers on tasks built on the change

A change's live proof failed on three voices, and a read-only investigation built on that change found each failure also happened without it.
The captain chose on the investigation's card to judge the change's replay against runs without it.
The change's reviewer never read that choice: the review history carried answers on the builder's own cards and on the task it is built on, not on tasks built on it.

What the first mate is now told: the findings wake's review history, and the reviewer's assignment, carry each answer the captain chose on a card of a task built on the reviewed change, as `- The captain chose "<action>" on <key>'s card, a task built on this change, "<title>" (<card>)`, with the card's answers and what the captain sent with the choice.

Home: the findings wake's history section (`reviewHistory`, `src/core/orchestrator/reviewHistory.ts`).
The fixed context does not grow; the line appears only when such an answer exists.
No served sentence is removed or altered.
