# A closed task's note and a refused Close as done carry their saved facts

A closed task's detail (`inf:tasks:detail`) may carry `closing.noteSaid`, the fact its `closing.note` was worded from (docs/i18n.md, "Saved facts"), so a window or a phone words the record's closed line in its own language.
The answer to `inf:task:close-done` may carry `said`, the fact its refusal's `text` was worded from, so the window that asked shows the refusal in its own language.
`note` and `text` still hold the English, so a view from before shows that, as it did.
An older home sends neither fact, nor does a close whose note a person or the crew wrote, and a newer view shows the text as sent.
