# The queue for a release's update check and final copy check

Two jobs of a publishing release in `release.yml` ask for the `release_publish` kind of `MAC_QUEUES`:
`update`,
its published-alpha update check,
whose second try in an alpha asks for the same queue (`docs/alpha.md`,
"Failed alpha checks"),
and `publish`,
its final copy check.
Each then asks for `release_light`,
then `light`,
then the `mini-mac-virtual` label.
A dry run starts at `light`.

`release_publish` names `mini-mac-release-publish`,
which the placement service serves only from the compute Macs' virtual Macs.
The Mac mini's virtual Mac serves `release_light` but never `release_publish`:
when the Mac mini's free disk runs low,
whatever used it,
the placement service stops the job running there.
GitHub then reports only that the runner lost communication,
without the check having judged the app.
A final copy check that ends so fails the whole release.
An update check that ends so runs once more in an alpha,
which fails the alpha when it ends so again.

The final copy check downloads every published copy,
so the queue starts a job only on a Mac with the disk those copies fill free.
It ranks right after `release_light`,
so a check that waits for disk never holds the room another light release job needs.
Either check waits while every compute Mac is busy.

A Mac whose free disk the service cannot read starts no job until a reading succeeds.
Taking `release_publish` out of `MAC_QUEUES` sends both jobs back to `release_light`,
which asks for no disk of its own and may place them on the Mac mini.
`tests/release-workflows-runners.test.ts` ("asks for the first queue named") evaluates every set of those kinds for both jobs, in a publishing release and a dry run.
