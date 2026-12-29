# The first mate's measured reload

The settings row `firstmate-reload` holds the size the first mate's conversation last started a stretch at,
with the conversation it was read in (`SeatSummaryPoint`,
its one writer;
`docs/firstmate-runaway-hardening.md`,
"The first mate's own point").
No migration adds it:
without it,
or with one this build cannot read,
the first mate's point stays at the floor until its next summary is measured,
and one that names another conversation stands until then.
An older build never reads it, so its first mate summarizes at that build's own point.
