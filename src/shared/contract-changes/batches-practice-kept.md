# A batch line's last check, kept with its age

`batchesViewSchema` (`src/shared/batches.ts`) adds optional `practiceAt` on each repository and optional `practiceClashesWith` and `practiceMoved` on each waiting change in `line`.
`practiceAt` is when the check behind the line's readings finished, present only while they come from the saved result, `practiceClashesWith` names the branch an outside pull request clashes with, and `practiceMoved` marks a change whose pushed branch left its approved version.
The batch record adds optional `checked`, the last finished check of the line.
An older view ignores these optional fields and counts such a change as not checked yet, and an older home omits them.
