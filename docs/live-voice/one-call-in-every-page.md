# One call in every page

One call is on at a time, and every page of this program draws it: the window, the overlay's panel and the chip over other apps.
The page whose microphone and speaker carry the call tells the main process how it stands (`inf:call:share`),
and `CallShare` (`src/main/callShare.ts`),
the one owner of which page holds it,
tells every other page (`inf:call:shared`).
Such a page draws the call's row from that,
its time counted from the holder's own start,
and what it asks - mute,
hold the microphone open,
end,
the card it shows - goes to the holder alone (`inf:call:ask`,
then `inf:call:asked`).
The panel names the card it shows while it is open; as it goes, the main process tells the holder the card is no longer named (`card-back`), and the window names its own card in front again.
While the panel names its card,
the voice was told that card is in front,
so the holder passes each voice move on (`inf:call:ask` of kind `move`) and `CallShare` sends it to the panel,
which runs it on its own stack and answers `inf:call:moved` itself;
a move that reaches the main process after the panel stopped naming goes back to the holder's own cards.
A browser hand-off the voice pressed goes the same way (kind `browser`) and opens the task's page over the panel's cards,
although a click on that button in the overlay is refused as one that opens Infinitary's window.
The asks carry the call's own push of each, by one schema (`callMoveSchema` and `callBrowserSchema`, `src/shared/liveVoice.ts`).
The call's newest turns travel in the call's shared state (`turns`, `drawnTurnSchema`) with the voice's words as far as the holder's speakers got, so every page draws the same words.
The button the voice got ready travels in the call's shared state (`armed`), so its light shows wherever its card is drawn.
A call the panel holds moves the panel's cards, as the window's own call moves the window's.
A holder that goes leaves no call drawn anywhere.
`src/main/overlayCall.bounded.test.ts` runs every order of up to four of twenty steps - a call from the window or the panel,
each way the overlay hides,
the panel's page dying,
the switch off,
quitting,
another app in front,
each mute,
each end,
a voice move and a browser hand-off the voice pressed - through the real controllers,
and checks that a call held by the panel is over once the panel hides,
that a mute reaches the holder,
that no call is drawn with no holder,
that with the switch on an open microphone is always on screen in a row or the chip,
and that a voice move runs,
and a hand-off opens,
on the cards whose front the voice was told.
