# Work stopped for this Mac's own app update

`stopped-for-update.json` in the work folder says that this Mac's own app update stopped the work.
It is there from that stop until a run takes `running.lock` again, and `src/core/helper/workForUpdate.ts` is its one writer.
`docs/view.md`, "Its work while its app updates", says what reads it.
