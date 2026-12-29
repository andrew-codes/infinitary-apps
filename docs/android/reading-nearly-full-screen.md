# Reading a card nearly full screen on Android

On a compact phone,
upright or on its side,
showing a card on Home the bottom row is the pager's frosted pill beside a narrower message box,
and reading the card steps the chrome aside,
by the same rule as the iPhone's (`docs/ios.md`,
"Reading a card nearly full screen";
`PhoneChrome` in the kit,
`HomeChrome.kt`).
The pill (`PagerPlace`) holds the chevrons,
the count with its menu and "N new",
level with the box's capsule and as tall;
"N new" stands about 14 dp from the next arrow as drawn,
from the pill's end,
and from its top and foot (`PILL_NEW_OVERLAP`);
the box starts 8 dp after it and at rest shows the short placeholder "Ask first mate",
one line,
no Photos and no last turn,
and once focused it takes the whole row,
the pill steps aside and the rest comes back with the draft kept.
During a call its newest exchange stays above the box at rest too (`PhoneConversation.besideCard`).
40 dp of unbroken downward scroll in the shown card slides the top bar,
the focus row and the sample's line up and the bottom row down,
and the card's room grows to 8 dp above the screen's edge;
24 dp upward,
a flick upward of 600 dp a second or more (the move between two readings over the time between them),
the card's top or end,
a tap on its bar,
a card change,
focus in the message box,
keyboard focus moving into the bar or the pill,
a choice that asks first (`ConfirmQuestion`, whose buttons come into view once that room has settled),
the keyboard,
a window size change and the app coming back each bring them back.
The words being read keep their place on screen while the edges move:
as the top bar leaves or returns for reading the stage's top moves by its room (`HomeChrome.readingBar`,
`topMoved`) and the side of the card that shows scrolls by as much,
while a turn,
a keyboard or the bar's own step aside for a field on a phone on its side keeps the card's offset;
only a finger's drag and its fling count as travel (`rememberReaderMoves`),
so that scroll and the app's own,
such as keeping the words' place through a turn,
never hide or show anything;
near the top,
hiding waits until that move still leaves the words past the top's 8 dp.
Panels' column scrolls by the bar's move too (`HomeChrome.holdWords`),
and a panel that fills its rail keeps its height while the bar is aside (`panelFillHeight`),
so no panel moves further than the finger.
The card's back feeds the same rule, its foot staying in place with no end zone.
Near the end of the words the card runs on by the row's height and the navigation bar's,
and the row rides back in with the scroll while the card's bottom edge rises with it (`RisenCardShape`);
as the chrome shows,
that room gives way with the row's own room,
one animated fraction (`HomeChrome.fold`),
so a reader at the end stays there.
The card's choices scroll with its body on Android, so no pinned foot moves.
Hiding takes `--dur-med` and showing `--dur-quick` (`PhoneTheme.surfaceMillis`, `PhoneTheme.quickMillis`); with animations off in the system each move is a fade.
Nothing hides for an overflow under 120 dp,
or while TalkBack or another accessibility tool (Switch Access,
Voice Access) is on,
a live call is on (its row and chip say so,
`docs/live-voice.md`),
Undo or its not-sent words show,
the swipe's reason pill shows or its menu is open;
while the reach line shows only the bottom row steps aside,
and while the pill is away the card's bar shows the count.
TalkBack and the other tools still get the rest row, the pill beside the short box.
Where the pill would leave the box under 104 dp, as on a 320 dp phone with "N new", the pager stays under the card above a whole-width box (`BOX_LEAST`).
While Swipe to decide holds a choice for Undo,
the pill shows Undo with its ring between the chevrons and keeps its width (`HomeChrome.restingPager`),
without the choice's name and "N new",
so the card and the box stay where they are as a choice lands;
TalkBack still says the choice.
At rest with nothing typed the box draws no Send and the field no gap after its words,
so the short hint reads whole beside a pill with "N new" on a 412 dp phone;
on narrower phones,
or beside Call,
the hint ends in an ellipsis and the row keeps the reading room.
During a call the box keeps 200 dp, room for End, the time, the call's words and Mute (`CALL_BOX_LEAST`).
A turn of the phone moves no words.
A wide window, an open foldable, the stylus's box at the top and a maximized card take none of this on Home:
the pager stays under the card,
the message box keeps the whole width of its column and nothing steps aside as the card is read.
Panels' column steps the top bar aside by the same rule,
and Tasks and Activity keep it.
