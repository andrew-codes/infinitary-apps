# The versions of ended batches

A project's `repos.batch_json` keeps,
for 14 days after a batch merges,
closes,
is stopped,
loses its last change or moves to a new branch,
each version that batch's branch carried,
when it ended and the tasks whose change that version carried unmerged (`BatchRecord.endedVersions`,
`docs/forge.md`,
"A held batch");
`Batches.save` is its one writer,
and it keeps what such a version carried beside it where a change left it unmerged (`held-batch-versions.md`).
A record saved by an earlier build has none,
and only batches that end from then on are kept:
a repair of a change approved on a version of a batch that ended before reads the approved change from where it meets the default branch,
as before.
A project whose record holds nothing else keeps its `batch_json` until the last of these versions is 14 days old and the record is saved again.
An older build's schema strips the field on read, and its next save of the record drops it.
No database migration or saved-data format revision is needed.
