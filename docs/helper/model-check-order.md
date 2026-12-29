# The model check order

Check for new models on any account of a computer that runs work, Claude's or another provider's, is the `inf:sign-ins:model-check` order naming the account.
The home sends it only to a computer that lists the `model-check-on-computers` change.

That computer runs its own `AccountStore.checkAccount`, as the home's rows check theirs.
It answers the `ModelCheck` with no new models, since it keeps no Models board.
The home then reads that computer's rows again and adds them (`docs/model-lists.md`, "Checking one account now").

`src/core/helper/modelCheckOrders.integration.test.ts` checks an account over the order while a session holds it, and an older computer that is never sent it.
