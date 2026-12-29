# Tests that pin what imports select

A test that pins what imports alone select passes the chooser an empty read ledger, as `tests/unit-reach.test.ts` does with `noReads`.
The committed ledger (`docs/testing.md`, "The read ledger") is rebuilt daily from what every test read,
so a new read would otherwise change the test's answer.
A pin that needs recorded reads keeps the committed ledger.
