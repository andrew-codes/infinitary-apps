# The words of a call

The two lines above the message box draw each turn of a call (`docs/live-voice.md`,
"Turns") as one round:
the person's words in its bubble,
with the mark that says they were spoken,
and one line for what comes back.
The window reads the turns the first mate's computer sends and decides only how they draw (`src/renderer/src/call/callTurns.ts`,
`docs/composer.md`,
"The last turn");
the conversation draws the same turns whole,
so while Everything is on screen the lines above the box are not drawn.

- **One round, one key.**
  A turn's round draws under one key (`turnKey`) from its first sound to its answer and after the call, so nothing is added, removed or swapped when its request and answer are recorded (`placeTurns`).
  The recorded messages a turn holds are matched by the turn's key (`callTurn`) or by a message one of its requests opened, and draw as one bubble, during the call and later.
  A turn stands below every round recorded before it opened and above every round recorded after.
  One that closed holding nothing, such as a cough, is let go, so it never moves or crowds out the others.
- **The bubble.**
  It opens at the person's first sound with the mark alone,
  whose bars follow the microphone until the first word arrives;
  a turn the voice opens has no bubble until they speak,
  and a sound no words came of leaves no round.
  Words draw as they arrive,
  a correction in place,
  in `--fg-3` while the provider may change them or no request took them;
  a request settles them to the request as recorded,
  and words added after it join the bubble in `--fg-3`.
  Words a press took, which opens no request, show as heard.
  A request the person takes back leaves the bubble, and its reverted line is not the turn's answer, while another request of the turn stands;
  a turn whose every request was taken back shows as any reverted message.
- **The line.**
  It shows the first mate's answer, else Working while a request is open, with the first mate's words so far once it writes them, else the voice's own words.
  The voice's words show once their sound has played (`wordsPlayed`),
  read a few times a word against the speakers (`CallPlayback.played`),
  and stop at the last whole word heard when the person cuts in.
  No provider times its words, so each word stands where its letters fall along the reply's sound; while more sound may come, along the time a brisk voice takes to say the words when that is longer.
- **Arriving and settled.**
  Words arrive until the provider wrote them all, though a typed message or the voice's answer closed their turn before.
  While they do, a line keeps its newest in sight and fades at a start it cuts; once settled it shows its start and the usual ellipsis, one cross-fade over `--dur-med` (`TurnWords.tsx`).
- **A card answer by voice.**
  The row of a button the voice pressed, or of a line it put in a card's thread, stands under the bubble that asked for it, in the turn's own round, so a card up leaves both.
- **After the call.**
  Its turns settle where they stood.
  What no request took is on no record, so it dissolves after the 15 seconds an older round is given, and a recorded turn stays as its round (`useEndedTurns`).
  Where only a card answer of the turn is on the record, its row stays as the words above and below it go.
- **For a screen reader.**
  Each line is read out once, when it settles, and a line that grew says only what is new (`turnReadOut.ts`).

A first mate's computer that sends no turns is drawn from its `words` pushes, one exchange at a time, until a recorded round takes the exchange's place (`turnsFromWords`).

`tests/call-turn-rounds.bounded.test.ts` runs the first mate's computer's turn rule and the window's placing together over every order of up to five steps,
from a call's start and after a sound no words came of,
from speech,
words,
requests,
a request that finishes the last,
answers,
the voice,
typed messages,
a button pressed by voice,
the quiet passing and the record reaching the window,
and checks that a turn is one round whose key and place never change,
that a recorded request moves no row,
that each recorded message draws in one round,
and that each unsent word and each standing request shows once.
It also checks the voice's words over every split of a reply's sound into up to three pieces: whole words, none before a sound, that only grow.

## On the phones

The iPhone,
iPad and Android apps draw the same turns by the same rules,
above their message box and in their Conversation (`PhoneCallTurns.swift` and `PhoneCallTurnViews.swift`,
`PhoneCallTurns.kt` and `PhoneCallTurnViews.kt`).

- The voice's words follow the phone's own playback, so they stop where the phone's sound was cut (`PhoneCallPlayback` in each app).
  Android reports what its audio track has played, not what a Bluetooth speaker has sounded, so words there can lead the sound by the speaker's own delay.
- While the first mate writes, a phone's line stays at Working until the answer is recorded, since the phones hear no words of an answer so far.
- A first mate's computer that sends no turns keeps the phone's captions: one exchange from its `words` pushes, which goes with the call.

`scripts/generate-phone-call-turns.ts` runs the first mate's computer's turn rule and the window's drawing over every order of up to three steps of a call,
and of up to two after each harder start,
and keeps what the window draws as one fixture.
Each kit's tests draw the same turns and must give the same rounds,
words,
line and rows (`PhoneCallTurnsTests`,
`PhoneCallTurnsTest`),
and each checks the voice's words over every split of a reply's sound into up to three pieces.
