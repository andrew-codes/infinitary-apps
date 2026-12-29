# What the connection's owners select

`src/core/connection/connectionCuts.ts` holds when the home cuts a device's connection,
and `src/core/connection/connectionContacts.ts` what the connection's listeners are told;
only `connection.ts` beside them imports either.
An edit to one selects the unit tests the connection selects.
The journeys that start the home's connection through `tests/e2e/runWork.ts` reach `connection.ts` by import but neither owner,
so a row of `FALLBACKS` (`scripts/affected-journeys.ts`) requests them,
and `tests/affected-journeys.test.ts` holds it.
