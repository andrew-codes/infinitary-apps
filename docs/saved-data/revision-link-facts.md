# The facts of a card's revision links

A destination kept in `card_messages.revision_json` (`docs/saved-data-compatibility.md`, "Card revision links") that sits in the body, and that the app named itself, keeps the fact its English label was worded from (`said`).
No migration adds it: a destination saved before it reads its English label.
A build from before that fact reads such a row's links as unreadable and draws none for that row, and a later build reads them again, unchanged.
