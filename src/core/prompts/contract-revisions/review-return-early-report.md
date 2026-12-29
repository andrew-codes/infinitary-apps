# A report written before a finding reached its builder answers none of it

From INF-17203: on Dec 23 a builder reported a new commit while its reviewer was already reading it. The host queued that report behind the reviewer's turn, the turn returned a finding, and the queued report was delivered next as the builder's answer to it. The reviewer read a dispute the builder never made, asked the captain about it, and withdrew the card a minute later when the builder's fix came.

A findings verdict now takes back a handoff still waiting to give its reviewer the very version that verdict read (`Reviews.takeBackRead`), and a report made before the verdict's findings reached the builder no longer returns as the answer to them (`Reviews.verdictHeard`). The builder's next report returns as before, once per verdict.

The Firstmate's prompt and tools are unchanged; the fixed context does not grow.

The `report` wake's open-review line gains one outcome, `early` (`REVIEW_NEW_HEAD_NEXT`), its one home: the host did not return this report because the builder wrote it before that verdict's findings reached it, the host hands the builder those findings and returns its next report, and the first mate does not steer the reviewer with this one. No served sentence is removed or altered.
