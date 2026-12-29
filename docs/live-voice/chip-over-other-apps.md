# The call chip over other apps

During a call held in Infinitary's window,
with cards over other apps on,
a small chip at the top centre of the display shows the call over whatever app is in front:
its dot,
its time and Connecting,
Working or Muted (`CallChipController`,
`src/main/callChip.ts`;
its window,
`src/main/callChipWindow.ts`;
its page,
`src/renderer/src/call/CallChipPage.tsx`).
It is display only: it takes no keys and no clicks, which pass to the app behind, and it draws no voice level, which lives in the holder's page.
It goes while Infinitary's window or the overlay's panel is in front, while the screen is locked, and at the call's end, when its window is destroyed.
A display going away moves it to the display under the pointer.
On Windows,
while a program holds exclusive full screen (`exclusiveFullScreen`,
read each second during a call while the overlay is switched on),
the chip hides,
since a window there would take the game out of full screen,
and the microphone stays shut whatever Mute says,
opening again as the person left it once the program lets the screen go or the overlay is switched off (`hush`).
With the overlay off, nothing is read and the microphone follows Mute alone.
`src/renderer/src/call/callController.bounded.test.ts` tries a program taking and leaving full screen in every order around a call's start,
and checks that nothing is sent while it holds the screen,
nor before the call's sound plays.
