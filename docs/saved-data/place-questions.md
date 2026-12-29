# What a place said about a call the captain answers

The migration `src/core/storage/migration-steps/place-questions.ts` adds no table and no column.
Such words are kept in one row,
the call's ask (`task_permissions.write_asks_json`),
between the marks that say when they were read,
so they go with the place's other words (`docs/task-retention.md`,
"Words from outside").
Asks kept before it hold them with no marks,
and the migration puts the marks on:

- A question the place asked about the call,
  such as Google's before it reads mail,
  is dated by the ask.
  It was also copied into its card,
  that card's earlier versions and the offers recorded of it (`cards.body`,
  `card_revisions.body`,
  `card_observations.payload_json`):
  the migration puts there the line that stands for the question on a new card,
  which the captain's screens replace with the question while it is kept (`src/core/orchestrator/placeQuestion.ts`).
  A note pointed at the question quoted it,
  in the card's thread,
  its draft and the choice it went with (`card_messages.notes_json`,
  `card_drafts.value_json`,
  `card_observations.payload_json`):
  each points at that line instead and keeps the captain's own comment.
  A card whose ask was already let go says its question is no longer kept.
- Why a call to Google or X ran nothing,
  or ended with its outcome unknown,
  is dated by the moment the call was sent.
  X's calls are told by the tools an X row offers,
  since a row's id follows the name the person gave it.
  Only the place's own words are marked,
  told from the app's by the form each earlier version gave the reason.
  The task's timeline line repeated them (`task_events.text`,
  `task_events.data_json`) and keeps the app's words alone,
  the line of an ask let go since too.
  A message still waiting for a crewmate or the first mate holds them marked (`inbox.payload`).

`TaskDeliveryStore` alone writes the asks,
`CardStore`, `CardThreadStore`, `CardDrafts` and `CardEvidenceStore` the cards,
`TaskEventStore` the lines and `InboxStore` the messages.
An older build refuses the profile, because its migration history names a migration it does not know (`docs/saved-data-compatibility.md`, "Before services start").

One copy is out of its reach:
a crewmate's conversation that already received such a note or reason keeps it,
since the message there says nothing of where the words came from.
Nothing reverses it: the copies it took out are kept nowhere, and a backup from before the update still holds them.
