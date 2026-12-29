# One card lists and approves several checks

INF-18616, the check list of INF-18543's approved plan, from outside request #1331: a card's words asked for several checks while the kept approval named one.
The captain picked that the rows arrive ticked, and that a yes to listed checks covers no other check.

A crewmate's `emit_card.validation_request` gains `checks`, the other check requests on one list with `request`.
The app draws a row per check from the record; the click approves the ticked ones and keeps one yes that lists them.
The Already allowed line of such a yes names the checks it lists and says it covers no other, and a check request naming it for another check is refused with the listed checks and how to ask.
The card tool's answer names each planned check that declares what it uses, holds no current yes, has no accepted gap and is not on the card.
When a plan changes one listed check while the card waits, the plan's answer names the card's other requests, which go up again as they are.

Homes:

- The careful-change skill says to ask about every check at once, that a card's words name only the checks its request lists, and that such a yes covers those alone.
- The parameter's own description holds the same rule on a card's words in one line, since a crewmate reads it while writing the card.
- The refusals and `emit_card`'s answer hold the rest.

The Firstmate's own `validation_request` still names gaps only, so its fixed context is unchanged.
