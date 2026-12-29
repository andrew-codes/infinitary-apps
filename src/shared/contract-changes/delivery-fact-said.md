# A closed task's delivery facts carry their saved facts

A delivery fact of a closed task's detail (`inf:tasks:detail`, `closing.facts`) may carry `said`, the fact its `text` was worded from (docs/i18n.md, "Saved facts"), so a window words the record's Delivered row in its own language.
Its `text` still holds the English, so a view from before shows that, as it did.
An older home sends no `said`, nor does a close saved before the fact was, and a newer view shows the English `text`.
