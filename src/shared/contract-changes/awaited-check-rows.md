# A row for a run not created yet

A check in a saved reading (`checkItemSchema`) may carry `awaited`, on a `pending` row for a workflow the version is expected to run and has no run of yet (`docs/forge.md`, "A test run not created yet").
Such a row never counts as a check that ran.
A side from before ignores the field and shows the row as the pending check it is.
