# The mute key of a call

During a call,
a system-wide key mutes and unmutes from any app,
even a full-screen game:
Control+Shift+M (Ctrl+Shift+M on Windows) until a person records another in Settings → Keyboard,
under the overlay's own row.
It follows the overlay's switch,
so it works only while cards over other apps are on,
and the app holds it with the system only while a call is on,
so outside a call it is every other app's (`holdMute`,
`src/main/cardOverlay.ts`).
It obeys the overlay key's rules (`overlayKeyAllowed`),
is never the overlay's own key,
and a key macOS or Windows keeps,
or that another program holds as it is recorded,
is refused,
keeping the one that worked;
it is tried at every change,
with the switch on or off.
On Windows a press of a key another program holds goes to that program,
so the row hears nothing and waits for another key.
When the system refuses it as a call comes on, the row says it does nothing now.
