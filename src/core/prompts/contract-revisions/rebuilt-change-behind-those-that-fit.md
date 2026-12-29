INF-17171, from the captain's choice "Behind every change that fits" on INF-17152's card: a change told to rebuild while it waits gets a version carrying every waiting change that fits, and goes in line behind them, so its return pushes none of them out.
The `batch-rebuild` wake, the one home of these rules, says where the rebuilt version goes and which changes moving bring a new instruction.
The prompt and the tools are unchanged, so the fixed context does not grow.

The wake's altered sentences, which `node scripts/served-sentences.ts` does not list since it reads no wake:

1. `batch-rebuild` wake, a clash with the open batch
   - Before: Once its own checks pass, the rebuilt version waits right behind that batch's changes, joins it if the batch is combined again before it ever holds, and goes first in the next batch as one commit of its own difference
   - After: Once its own checks pass, the rebuilt version waits behind that batch's changes and those already in line, joins it if the batch is combined again before it ever holds, and goes in the next batch as one commit of its own difference
   - Mark: kept (the new rule).
2. `batch-rebuild` wake, a clash with the open batch, once that batch merged
   - Before: goes first in the next batch
   - After: goes in the next batch
   - Mark: kept (the new rule).
3. `batch-rebuild` wake with `waiting` `line`
   - Before: a practice combine of that batch found it clashes with the changes ahead of it
   - After: a practice combine of that batch found a clash
   - Mark: kept (the reason that follows names the change it clashes with).
4. `batch-rebuild` wake with `waiting` `line`
   - Before: the rebuilt version goes in line right behind those changes and joins the batch that carries them
   - After: the rebuilt version goes in line behind every change then waiting and joins the batch that carries them
   - Mark: kept (the new rule).
5. `batch-rebuild` wake with `waiting` `line`
   - Before: If one of those changes leaves the line or changes before then, you are told once to rebuild again; one of them merging is no such change
   - After: If one of those changes that yours clashes with leaves the line or changes before then, you are told once to rebuild again; another of them moving, or one of them merging, is no such change
   - Mark: kept (the version now carries changes the rebuild never touches).
6. `batch-rebuild` wake with `waiting` `main`
   - Before: the new version takes this one's place in line
   - After: the new version goes in line behind every change then waiting
   - Mark: kept (the new rule).
