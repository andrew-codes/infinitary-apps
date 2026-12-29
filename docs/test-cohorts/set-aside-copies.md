# The budgets of the set-aside copies' tests

These rows belong to the table of budgets in `docs/test-cohorts.md`.

| File | Depends on | Budget |
| --- | --- | --- |
| `src/core/homeMove/setAside.test.ts` | real `du` over scratch folders holding what a move set aside | 5 s default |
| `src/core/homeMove/setAsideHome.test.ts` | the same real `du` on scratch folders of a home and of a computer that runs work for it, and one computer that never answers, waited 50 ms | 5 s default |
