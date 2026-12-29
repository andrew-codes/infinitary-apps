# Start a held batch's run when its fix is declared late, and say why when none starts

A held batch started its early run with a declared fix only as the fix's story was confirmed.
A repair whose declaration waited behind a long batch pass until after its confirmation got no run, and its answer still said that a confirmed story starts one.
The run now starts whichever comes last, and each look at the batch starts one it still owes.

The Firstmate's prompt and tools are unchanged, and it hears nothing new; the fixed context does not grow.
A crewmate hears more, each in one home:

- `check_change`'s answer to a declaration whose story is already confirmed says that the batch runs its checks with that version and no second confirmation, or why it does not.
- `open_change`'s answer, and the merge card that confirms a story itself, say why the held batch starts no run with a declared fix's version, or with the version of the batch's recorded repair that has not declared it.
- The `batch-trial-not-started` wake also tells a start the app failed, with `retry`: it says that the app tries again and that nothing needs confirming again, where its other words say that no checks run with the fix before approval.

The `batch-repair` skill says that the declaration and the confirmed story count in either order, each once, and that a start the app tries again needs no second confirmation.
