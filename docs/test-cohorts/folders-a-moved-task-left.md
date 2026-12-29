# The folders a moved task left

`src/core/placed/leftFoldersOutside.test.ts` has a budget of 20 s (its slowest case's fastest Linux check run was 3.9 s).
It runs real git on both sides of a placed task's working copy and of the moves that leave its folders behind, at the run's own priority.

`src/core/integrations/leftCopies.bounded.test.ts` has a budget of 10 s (its slowest case's fastest Linux check run was about 2 s).
It is a unit test that runs no program, and each case walks up to 200 orders of events over real folders and files on disk.
