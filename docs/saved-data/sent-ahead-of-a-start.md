# What a batch sends ahead of its start

While changes wait for a batch,
a project's clone at home keeps a ref under `refs/infinitary/waiting/`,
of the same name as the one the app writes where the project lives (`SentAhead`,
`src/core/batches/sentAhead.ts`;
`docs/forge.md`,
"Sent ahead of a start").
It names the last commit the host took there.
It is written only after the host took that commit and dropped before the host's ref is deleted,
so what it names is always on the host.
It may be deleted at any time:
the next send then carries all the waiting commits' files once more.

`BatchRecord.practiced` holds the ref's name among the practice versions',
in the shape it had before.
An older build finds no told rebuild that names it and deletes it where the project lives,
as it does a practice version nobody needs;
the clone's own ref then stays,
and no build reads it again,
since the next name is a new one.
No migration or saved-data format revision is needed.
