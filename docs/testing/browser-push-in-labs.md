# A paired browser's push address in a lab run

A lab copy of a real data folder may keep `browsers/push.json`: the app reads it only in the folder and on the computer it was written for (`docs/browser-door.md`, "Where a card is posted").
`hermeticEnv` (`tests/e2e/launch.ts`) still sets `INFINITARY_BROWSER_PUSH_SERVICE` to `http://127.0.0.1:9`,
which takes the place of every browser's push service,
so a hermetic launch reaches no real one unless a spec names its own stand-in in `env`.
