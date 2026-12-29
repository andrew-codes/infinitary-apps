# Calls in the card overlay

The card overlay's message box (`docs/card-overlay.md`, "The message box") offers Call as the window's does, so a person calls over a full-screen game without switching to Infinitary.
The panel's page holds a call started there,
its microphone and speaker included (`callFromOverlay`,
`startOverlayCall`,
`src/renderer/src/overlay/overlayCall.ts`),
and the call ends whenever the overlay hides,
by any way out:
the panel's page ends its own call as it leaves (`endOwnCall`),
and the panel going or its page dying ends it at the first mate as a window going does (`CallsOverLink`,
through `pageLeft`,
`src/main/pageLeft.ts`).
A call the window holds goes on when the overlay leaves.

Nothing the overlay does opens Infinitary's window or a question of macOS,
which would take the keys over the game:
with no live voice model picked the line under the box says a model is picked in the window,
and on a Mac whose microphone macOS has not asked about,
that the first call is made from the window.
These two lines join those of `docs/live-voice.md`, "A call that ends by itself": the first keeps Open settings off, saying it opens the window, and the second has Dismiss alone.
During a call the call's newest turn,
drawn as the window draws it (`docs/live-voice/the-words.md`),
takes the round's place above the box until a message is newer,
whatever cards were answered since,
and a tap of the dictation key mutes,
although the overlay has no dictation.
During a call,
held in the panel or in the window,
a stack left with no cards keeps the panel open as the box alone until the person leaves it:
closing a card never hangs up,
and a page the voice's press opens there is not lost.
