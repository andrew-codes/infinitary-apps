# The repair base check's cohort

`src/core/orchestrator/repairBase.bounded.test.ts` runs in the integration cohort with a budget of 85 s.
At each rigor it declares 972 repairs through the check service in one database,
each onto a real commit of a small project,
then 168 onto a version with other tasks' work under it and 40 onto a commit or a batch's version.
Over three of those versions it declares the same repair once more for each git command the declaration ran, with that command failing.
At the ordinary rigor alone, 18 more read the branch a change's own request merges into.
A stand-in answers the branch each change's work goes into, which only the lineage reads, so git makes two fewer reads per declaration.
Everything runs at the run's own priority.
