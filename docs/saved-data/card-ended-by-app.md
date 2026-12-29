# A question ended with its task

`cards.ended_json` takes four additions with no migration:
`by` may be `host`,
on a question its task's close took down unanswered,
`note` is `true` on the one that stands in for the task's closing note,
`read` is `true` once the captain read that one on any view,
and `answers` is `true` when that note would have answered the captain's message (`docs/card-authoring.md`,
"A question its task's close took down").
`CardStore` is the only writer.
An older build reads who ended a card as a closed set, so `CardStore.listEnded` leaves such a row off its stack and changes nothing on it; the row is already resolved, so nothing waits on it there.
A build that reads the value draws the card again.
The format revision stays at 1.
