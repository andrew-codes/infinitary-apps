# A thread line's fact

A card's thread line (`CardMessage`) may carry `said`: the fact its English `text` was worded from (docs/i18n.md, "Saved facts"), as the host's line for a card's revision does.
A side that reads it words the line in its own language; a line saved before the change has no `said` and reads its `text` as saved.
A desktop reads a card's thread lines strictly and the phone shows a line's `text`, so the connection leaves `said` out of each card thread line, answered or pushed, for a view whose hello does not list `thread-line-said`, and gives it the line's `text` worded in the home's language, as the line was saved before.
An older home sends none, and saves its revision lines in its own language.
