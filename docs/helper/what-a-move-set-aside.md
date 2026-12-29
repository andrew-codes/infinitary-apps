# What a move set aside there

A computer that runs work answers the home's `inf:computer:set-aside` order with each folder a move or a join set aside in its app's data folder,
beside its work folder,
and removes the one the order's `remove` names (`setAsideOnWork`,
`src/core/homeMove/setAside.ts`;
`docs/devices.md`,
"What a move set aside").
It answers none where a first mate lives in that data folder, whose own app lists them, and none where its work folder is not the app's own `work`.
It refuses a folder something there still needs, whatever the home believed when the person clicked.
It answers a removal once the deletes end,
and when something in the folder could not be deleted,
its `refused` says why in the computer's own words (`set-aside-refused.md`);
what stays waits in `worktree-trash/` for the next run's sweep.
A computer that does not list `set-aside-records` is never asked.
At its start the run also takes the look at the set-aside clones that a first mate which has since left never took (`docs/devices.md`,
"The work already there"),
since until then the folder counts as needed.
A removal cut short leaves a `set-aside-` folder in `worktree-trash/`, which the next run deletes at its start, since that run sweeps the rest of its trash only once it loads a conversation.
