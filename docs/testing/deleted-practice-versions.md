# A practice version whose ref is gone

The app publishes a practice version at `refs/infinitary/practice/<id>` for the change told to rebuild on it,
and deletes that ref once no told rebuild names it (`docs/forge.md`, "A change rebuilt while it waits").
A change started on that rebuild's version still holds the practice version,
and its branch check still measures it from there (`docs/testing.md`, "A pushed branch"),
so it answers for its own changes and those of the change below it,
never for every change the version carries.

GitHub's record names the version.
Each branch check on a practice version whose ref still stands writes a notice,
`Checked in the batch` or `Checked on its own`,
that opens with `This branch is built on the practice version <commit>`,
and GitHub keeps it with the run.
Where no batch branch or practice ref the step lists names a newer version,
`other-branches.py --deleted-practice`, beside the action, reads the commits under the branch's newest, newest first,
for one that another task branch of this repository pushed and whose own `Branch push · Code checks (Linux)` job,
in any attempt,
named a version further down the branch's own first-parent line.
A version that does not hold the commit the base step found so far, as after `main` was merged in above it, does not count.

Such a version only moves where the check measures from:
another branch's commit led to it,
so the check is no held batch's fix or told rebuild and runs every step.
Its own notice names the version too, so a change started on it finds the version the same way.

A phone check requested on such a change reads its parts from the same version:
`phone.yml`'s chooser runs this reader from `batchBase` with the request's branch as `OWN_BRANCH`,
for the branch and for its `last_pass` version,
so it runs only the phone parts the change reaches (`docs/testing.md`, "The phone check on request").

- The app dates every commit it combines at `+0000`, and the crew's computers keep other clocks, so a branch with no such commit under its newest asks GitHub nothing.
- The search reads the newest 30 commits and ends within 20 seconds; when GitHub cannot be read, a `Branch runs unread` warning says so and the change starts where it otherwise would.
- The run's token reads a notice with no `checks` permission, since the repository is public.
- The told rebuild's own later push finds nothing this way, since only its own checks named the version, and starts where it otherwise would.
- A pull request asks for none of this, as for any batch or practice version.
