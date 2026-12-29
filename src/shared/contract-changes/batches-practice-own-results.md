# A waiting change shows its own try and result

`batchesViewSchema` (`src/shared/batches.ts`) adds three optional fields on each waiting change in `line`, none of them beside a `practice` result:

- `practiceTrying`: its first try is under way, so it has no result to show yet.
- `practiceClashesKey`: the key of the change ahead, or in the open batch, that it clashes with while no crewmate rebuilds it.
- `practiceRefused`: why the batch cannot take it as approved.

`practiceClashesWith` may now name the branch for any change that clashes with it before its rebuild is told, not only an outside pull request.
An older view ignores the new fields and counts such a change as not checked yet, as before, and an older home omits them.
