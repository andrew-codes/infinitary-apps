# The release notes check on a batch's version

The branch check of a branch built on a batch's or a practice version,
such as a held batch's fix,
runs the release notes check on that branch's own note (`docs/testing.md`,
"A pushed branch";
INF-17641).
Why: a fix whose note is over its limit would otherwise pass here and fail the batch's run, which then starts its checks again.
The check measures the change from that version, so the fix's commits read as the one commit the batch makes of them, and only a note they add counts.
Like any pushed branch's, it reads the branch merged onto `main`'s current version with that version's rules (`scripts/release-notes-change.sh`).
It then measures from the batch's version merged onto `main` (`scripts/merged-onto-main.sh`),
so neither the notes the batch's changes carry nor the ones `main` gained since stand in for the fix's own.
When the batch's version does not merge onto `main` without conflicts, the check reads the branch as it stands, with a notice.
Any other git failure there fails the check with an error.
The batch's own run still reads every change's note together (`docs/release-notes.md`, "The release check").
