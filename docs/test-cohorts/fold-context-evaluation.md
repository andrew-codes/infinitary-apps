# The fold context evaluation's budget

`tests/fold-context-eval.test.ts` has a budget of 15 s,
and of 30 s on its turn fingerprint test.
It spends that on real git, at the run's own priority:
the disposable project each case registers,
built twice in the turn fingerprint test.
