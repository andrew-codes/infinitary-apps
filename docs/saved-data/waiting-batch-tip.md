# The waiting batch's tip

A project's clone at home keeps the tip of its waiting batch as JSON in the blob `refs/infinitary/practice/tip` names (`keepTip`, `src/core/batches/tip.ts`;
`docs/forge.md`,
"The waiting batch's tip"):
the version it stands on,
and each change on it with its commit and what it was tried as.
`refs/infinitary/practice/head` keeps those commits from git's cleanup.
It is derived from the line and may be deleted at any time:
a missing one,
one this build's schema or git cannot read,
and one an older or newer build wrote in another shape each make the app try the line's changes again.
What it was tried as is compared as text,
so a build that reads more of a change tries it once more.
An older build never reads either ref.
The database holds nothing of it,
so no migration or saved-data format revision is needed.
