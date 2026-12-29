# The pager's new-card dot

Each chevron of Home's pager carries the accent dot at its arrow's top end while a new card lies its way before the row's end, as the iPhone's chevrons do (`docs/ios.md`).
It shows on the row and on Swipe to decide's deck (`PagerArrow` in `HomeScreen.kt`).
A card is new by the same reading "N new" counts with, and `PhoneNewWalk.newBefore` and `newAfter` say which way one lies.
A card that way only by going round past an end does not count, though the chevrons go round.
The dot stands 2 dp out from the glyph's corner, clear of the arrow's tip; it adds nothing TalkBack reads.

`PagerNewDotTest` reads which arrow shows its dot on the first and the last of three cards, on the row and the deck.
