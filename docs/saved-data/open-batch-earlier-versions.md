# The open batch's earlier versions

A project's `repos.batch_json` keeps,
on its open batch,
each version that batch's branch carried while it stayed open,
its own and its early runs',
with the changes it was first saved with,
once the record no longer names it with them (`OpenBatch.earlier`,
`docs/forge.md`,
"A held batch");
`Batches.save` is its one writer,
and a new batch starts without it,
since the record keeps an ended batch's versions apart (`ended-batch-versions.md`).
A batch saved by an earlier build has none,
and only versions its branch leaves from then on are kept:
a repair of a change approved on a version it left before reads the approved change from where it meets the default branch,
as before.
A change that had already left that batch's version when this build first saved it is not known to have been carried by it.
A change approved again on the batch version that carried its earlier version is carried with that version's files,
so its `onBatch` may name that earlier version among its members,
in the same saved shape.
An earlier build carries such a change as the plain difference from that version,
and lets it into the next batch rather than the open one combined again.
A mark an earlier build saved names no version of the change's own,
and may miss a change that had been sent back.
The next pass makes it again while the record still names that version with them all,
and otherwise the change is left out with a reason when the version holds a commit the mark does not name.
An older build's schema strips the field on read, and its next save of the record drops it.
No database migration or saved-data format revision is needed.
