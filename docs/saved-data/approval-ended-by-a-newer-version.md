# A direction's approval ended by a newer version

A kept merge approval on a task's delivery record may carry `newerVersion: true`,
written when a version pushed past the one a standing direction answered ended it (`KeptMerge.runFront`;
`docs/delivery-rigor.md`,
"Ends").
It is an optional key inside JSON the record already keeps, so it needs no migration and the format revision stays 1.
An approval ended before the key existed has none and reads as any other end: its story note shows at its crewmate's next close-out.
An older build ignores the key and shows the note the same way.
