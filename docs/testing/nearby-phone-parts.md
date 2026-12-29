# The phone parts near a change

Repo rule: an affected phone request runs the parts near its change, and every other part waits for the next full run (DOP-535, the captain's "Nearby parts, plus every part once a day on main").
`requestedParts` in `scripts/affected-phone.ts` keeps, by the distances in `docs/testing.md`, "The phone parts a request runs":

- every part whose test code the change edits, on each device its row names and with its repeat rounds, always;
- every part an edited file reaches that fewer than 50 parts own (`SHARED_FILE_OWNERS` in `scripts/phone-part-owners.ts`),
  on the iPhone,
  and on the iPad and the Duo its row names when the change edits the phone app's screens;
- for a file 50 or more parts own, one iPhone pass of the core set, `PHONE_CORE_PARTS` in `scripts/phone-test-plan.ts`, about 28 recorded minutes.

The summary and `phone-placement` (`waiting`) name the parts a request leaves for the full run.
A generated file read by its changed entries counts the parts those entries reach, not its owners.

A change the chooser cannot read or place keeps every part it could reach: an unreadable comparison or test change, an unowned production file, or a generated change no reader can place.

A request that reads only the edits since a pass also keeps each part whose test the whole change edits, when those edits reach it through a shared file.
Which earlier passes still stand after a failed request is judged by every part the edits since reach (`reachedParts`),
never by the parts the request keeps,
since a part left for the full run is still reached.

Named parts, a request of every part and the phone release leave nothing out by this rule.
`tests/phone-nearby-parts.test.ts` holds it, and checks for every part that a change to its test never leaves it out.
