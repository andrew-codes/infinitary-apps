# A merge card's status line

A merge card's status line sits in its foot above the thread's latest line, the reply and the choices,
as on the iPhone (`docs/ios.md`, INF-1524).
It names the card's checks, review, pull request, lines, rigor and what merging closes.
It scrolls with the rest of the foot in the card's one scroller (`card-scroll`).
The body's page splits it off as the Mac does, and a second read-only web view draws it (`CardFactsStrip`).
That view has no choices or live reads.
It holds 48 dp until it has drawn, so its page lays out, and drops out if its page stops.
A rewritten checks line draws the body and the line again (`CardFactsPlace`).
The line's place stands at its last height until the new one draws, so the card keeps its scroll and an open question stays in view.
`CardsMergeJourney` finds it as the card's lower web view with words, above the choices.
