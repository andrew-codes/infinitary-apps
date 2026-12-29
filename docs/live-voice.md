# Live voice: a call with the first mate

What is new goes in a file of its own in `docs/live-voice/`, never in a new line here (`docs/README.md`, "Pages that grow by files").

A call is a spoken conversation with the first mate, like a phone call.
A hosted live voice model the person picked hears them and speaks, and the first mate's own turn does anything the app or the crew must do.
To the person the voice is the first mate, and there is one of it: it speaks in the first person and never names a hand-off, not even to itself.
Dictation (`docs/architecture.md` §8) is unchanged and stays on this computer; a call is the one place speech leaves it, and only on the person's own provider account.

The window keeps a call in `useCallStore` (`src/renderer/src/call/callController.ts`), which starts it, ends it and is the one thing every control reads, so a call never runs without something on screen saying so.

## Where calls are offered

Every build offers calls: stable, alpha and development alike.

- The first mate's computer decides, since the call runs there, and `inf:call:shown` tells each window (`callsShown`, `src/renderer/src/app/store.ts`, false until answered) and each phone (`homeOffersCalls` in `ReadOnlySession.swift` and `PhoneSession.kt`).
  A phone asks each time it reaches that computer, so one that updates to another build is asked again; a computer whose welcome lacks `calls-offered` is never asked and offers none.
  The build of a phone app, or of a computer that only shows the first mate, decides nothing.
  A first mate's computer on a stable build from before calls left alpha offers none: one that knows calls answers that it offers none and its `Calls.start` refuses, and an older one leaves the question unanswered.
- Where the first mate's computer offers no calls, the message box has no phone, command search and Keyboard settings list neither call command, its key is refused, and Settings shows no Live voice group.
  A Gemini key kept from an alpha stays removable: the group then shows with Remove the Gemini key alone.
- The docs site describes calls on The first mate and What leaves your computer, and its Keyboard page lists both call commands.

## Settings

Settings → Intelligence → Models ends with **Live voice** (`src/renderer/src/settings/LiveVoiceGroup.tsx`), beside Decisions.
It lists every provider the app can hold a call through, ready or not, so a person sees what exists and what each needs (the design skill's `SupportedChoices.prompt.md`).
The first mate's computer sends the list as the view's `sources` (`LiveVoiceModels.catalog`), one entry per member of `LIVE_VOICE_SOURCES` in that order:

- **Ready**, with its voices as radio rows under **Calls off**.
  Each row says what the voice can do on a call (`liveVoiceMoves`, `src/shared/liveVoice.ts`: `full` moves through cards, answers them and confirms held buttons; `answers` leaves held buttons to the click; `talks` makes no move) and who pays for it.
  Calls read `namesTurns` from the same rule, so the row and the call agree.
- **Locked**, with the voices it would offer (Gemini's names come from Google only with a key, so its row reads "Gemini live voices"), what it needs, and a closed reason code read only from typed facts: `no-account`, `key-only` (a Grok API key), `paused`, `signed-out`, `no-key`, `key-rejected`, `no-storage`, `other-plan` (a Codex subscription), `no-profile` (a Bedrock key without an AWS profile), `region`, `custom-address` (an organization's own Bedrock address, or a connection on OpenAI's host at another address) and `key-command`.
  A reason other than `no-account` and Gemini's `no-key` shows as one line saying why a sign-in the person has does not count;
  Google's four more say why its list could not be read (`docs/live-voice/gemini-list.md`).
  One button starts the unlock: Grok, Amazon Bedrock and OpenRouter land on that provider's Add account in Intelligence (`arrivalOf`, `src/renderer/src/settings/accountArrival.ts`); Google opens the Gemini key dialog; OpenAI opens the custom API form filled in with the name OpenAI and `https://api.openai.com/v1`, which fetches the server's model list once a key is typed and focus leaves it.
  A computer that cannot keep a key offers no Gemini button, and neither does a row whose list could not be read.

The list is read again when Settings asks for the group, when the accounts change, when the Gemini key changes and when the custom API form closes.
The group shows whenever calls are offered, even when the Models board has nothing to place.
It draws once Intelligence has read the model slots and pins, which say whether it sits inside the board or alone, so it is drawn in one place and never redrawn there with focus on it (`SubscriptionsTab`, `ModelsSection`).
Call with no voice picked opens Settings at Live voice, a section beside Models, with focus on the first voice to pick, or else the first unlock button (`openLiveVoiceModels`).
A view from before `sources` gets the view without it (`liveVoiceCatalogFor`, `src/core/connection/liveVoiceCatalogCompatibility.ts`), and a view of a first mate from before it lists only the ready voices.

A source is ready while these sign-ins and keys reach its voices (`LiveVoiceModels.models`, `src/core/call/liveVoiceModels.ts`):

- **Grok Voice** (`grok-voice-latest`), while a Grok subscription sign-in is on and not known to be signed out. xAI's model list leaves it out, so the app lists it for every such sign-in.
- **Gemini live models**, from Google's own model list read with the Gemini key kept for Live voice: each model whose methods include `bidiGenerateContent` and that can hold a call (`geminiLiveModels`, `src/core/call/liveVoiceKeys.ts`).
  Google also lists live models made for one job other than a conversation, and they cannot open the app's call: transcription and robotics models refuse its audio replies at setup, translation models accept the setup but refuse the typed card note every call sends next, and an extended-thinking model refuses a setup that sets no thinking level.
  Google's list carries no field that tells them apart, so the app leaves out each model whose ID holds one of those words: `transcribe`, `translate`, `robotics` or `extended-thinking`.
  It also leaves out versions 2.5 and 3.1 (`geminiVoiceRemoved`): they hold the test call, but on the call replay they did what was asked 66 to 79 times in 100, where a voice needs 90.
  Every other live model Google lists shows with no change to the app; when the list held only ones left out, Google's row names them (`docs/live-voice/gemini-list.md`).
  A pick saved on a removed version stays saved and is named above the voices as unavailable; a call reads it as no voice picked (`callablePick`, `src/core/call/liveVoiceModels.ts`), so Call opens Settings, a phone asks for a voice to be picked, and nothing reaches Google.
  The list is read again when Settings asks for the group and when the key changes.
- **GPT-Live 1.2** and **GPT-Realtime-2.1**, while a custom API saved for OpenAI's own address with a key is on ("OpenAI" below).
- **Nova 2.5 Sonic** and **Nova 2 Sonic**, while an Amazon Bedrock account that can open Nova's stream is on ("Nova Sonic" below).
- **Grok Voice through OpenRouter** (`x-ai/grok-voice`), while an OpenRouter account is on and not known to be signed out ("OpenRouter" below).

OpenAI's, Amazon's and OpenRouter's model lists say nothing of who may open these voices, so the app names them itself and the pick's test call says whether the account may use one.
A view from before these sources reads the list without them (`liveVoiceSourcesFor`, `src/core/connection/liveVoiceSourcesCompatibility.ts`).

A pick is kept only after two things:

1. **Its source's approval screen.**
   The first pick from a source opens a consent dialog naming what goes to the provider,
   what it costs and that nothing is sent until a call or a press of Hear it (`liveVoiceConsent`,
   `src/shared/liveVoice.ts`).
   Its version is `LIVE_VOICE_APPROVAL_VERSION`; a newer screen asks again before a call uses that source.
2. **One test call.**
   The model is sent fixed words (`TEST_CALL_WORDS`, `src/core/prompts/liveVoiceCall.ts`) and passes once it both spoke and asked for `work` within `TEST_CALL_MS`.
   A first try with neither within `SILENT_TRY_MS` gets one more, because GPT-Live sometimes lets a session's opening words pass in silence.
   A model that answered without both is marked as one that cannot call, and the earlier pick stays.
   So is one whose provider answers the opening request with HTTP 400 or 404, or refuses the setup's fields, since it does not know the model or what the call asks of it (`guard`, `src/core/call/liveVoiceModels.ts`).
   Gemini refuses by closing with code 1007: Google's transcribe, robotics and extended-thinking models close at the setup, whose fields they refuse, and its translate models close at the call's first typed note, so a 1007 close at either moment marks the model too (`GEMINI_REFUSED`, `src/core/call/voiceSession.ts`).
   Google closes with 1007 for a missing or malformed token as well, which the token minted for that one session just before it opens is not.
   HTTP 401 or 403 reads as a sign-in problem and 402 or 429 as a limit; neither marks the model.
   Gemini closes with 1011 both for an internal error and for a key whose project has no prepaid credit left or used up its quota, at the setup or partway through a session, and only the close's words tell them apart: words that name the credit or the quota read as a limit wherever the close comes, even after the voice spoke, and mark nothing (`geminiLimited`, `src/core/call/voiceSession.ts`).
   A test call whose tries end or run out with neither, and a provider closing the connection during setup with any other code, mark nothing: a quota close or an expired token reads the same way, so they say nothing about the model.
   The line under the tried voice's row says what the newest test call came to and names that model, never the earlier pick a failed one keeps (`liveVoiceCheckLine`, `src/shared/liveVoice.ts`).
   The first mate's computer keeps that check and the model it tried (the view's `tried`) until the next pick or Calls off, or until the app quits, so Settings closed and opened again, or opened in another window, still shows the line.
   A view from before `tried` gets the list without it (`liveVoiceTriedFor`, `src/core/connection/liveVoiceTriedCompatibility.ts`), and a view of a first mate from before it names the model only while its Settings stays open.

A pick the first mate's computer refuses shows a line beside its row.
**Calls off** forgets the pick; approvals stay.

### The Gemini key

The key is a Secrets entry of its own (consumer `live-voice`, `docs/secrets.md`), added through a write-only dialog; nothing reads it back.
The dialog stays open until the save answers, and a key Secrets could not keep says so inside it.
Replace and Remove sit in the menu on Google's row while a key is kept.
It stays apart from the Gemini key Decisions keeps (`docs/decision-models.md`), each spent only through its own broker in Secrets.
While Decisions keeps one and Google's row is locked for its key,
the row says that key is kept apart and Live voice spends only a key added here;
the Models board hands the group what the Decisions view says it keeps (`decisionsGeminiKept`).
Secrets applies it to two requests to Google alone: the live model list, and a one-session token (`auth_tokens`) for each session of a call or test call, which opens within two minutes and holds for at most thirty; a quiet call takes a fresh one each time it opens a session ("A quiet call").
The session itself carries only that token, so the key never reaches the call or its address.

### How long a Gemini call lasts

Google ends an audio session opened without context window compression at fifteen minutes, so each session opens with compression's sliding window (`openGeminiVoice`, `src/core/call/voiceSession.ts`): as its context fills, Google drops the oldest turns and the session goes on.
A session still ends when its connection does, after about ten minutes on earlier Live models and about sixty on the newest, or when its token's thirty minutes run out, after which Google refuses what the call sends; the call moves to a new session at Google's `goAway` notice and before the token runs out ("A quiet call").

### OpenAI

Both voices take the key of a custom API whose address is `https://api.openai.com/v1`; one that gets its key from a command, or points anywhere else, reaches none.
When none reaches them, a saved connection on OpenAI's host says why on OpenAI's row (`openAiVoiceMiss`, `src/core/pi/customApiAccounts.ts`), and a Codex subscription says it does not include them.
The key stays with the connection's owner (`CustomApiAccountOwner`): it opens the socket itself, to OpenAI's address alone and under the same network and certificate checks as the connection's other requests (`src/core/pi/openAiVoiceSocket.ts`), and Disconnect closes it.
GPT-Realtime speaks the same realtime protocol as Grok Voice, with its own setup fields (`OPENAI_REALTIME`, `src/core/call/voiceSession.ts`).

GPT-Live speaks OpenAI's Live protocol (`src/core/call/gptLiveVoice.ts`).
The app offers GPT-Live 1.2 and opens it with its speech eagerness at `low`, which waits longer for the person to finish before it answers.
GPT-Live 1.1 at its default began answering a request it could guess, such as "What's the next card?", as "next" ended: it described the card in front and marked no work.
On 1.1, a low eagerness or a line in its instructions still let it answer early in about a quarter of live replay runs, and left its test call unanswered more often; 1.2 at low waited for the whole request in all 30.
A pick an earlier build saved on GPT-Live 1.1 opens GPT-Live 1.2 (`SettingsStore.getLiveVoice`, `docs/saved-data-compatibility.md`, "A GPT-Live pick saved as 1.1").
It calls no tool: it marks the moment it needs work done, and what was asked is read from its own transcript of the person, once the words have settled (`HeardTurns`, `src/core/call/heardTurns.ts`).
A word heard goes into one request and never a second, so a mark with nothing new said is told its work is already under way.
What the person says on either side of a short reply the voice begins as they stop, such as "Sure." after "Hang on a second.", is one request only when they go on within two seconds (`MID_REQUEST_MS`).
A listening sound the voice makes later in their pause, such as "Mm." a second or more after they stopped (`REPLY_MS`), invites them to go on, so their words on either side of it are one request whatever the pause, as with a question it asks.
A result longer than one append takes goes in pieces that join back to it exactly (`appendPieces`).
Each result the voice says carries a note that it is the whole result (`wholeResult`): without one, GPT-Live makes up details to go with it.
A result that comes while the person asks for something else waits until the voice has answered or marked those words, because GPT-Live drops the words a result lands on.
That wait ends after four seconds (`ANSWER_MS`), or once the person has paused for two (`MID_REQUEST_MS`) when they are still talking then.
Words it still let pass by then become a request of their own, so the first mate answers them rather than the voice guessing.
Only a sentence the voice begins after those words began answers them (`HeardTurns.answered`): GPT-Live can pause mid-sentence while the person speaks and finish it after, as in "Sure, setting … that now.", and the rest of that sentence answers nothing.
A sentence begins after one ends, or at a capital letter, since a sentence the person cut off ends with no mark.
The session's clock moves only with the audio it is sent, so the app sends silence until the microphone starts and whenever it sends nothing, as during a mute; GPT-Live sends audio without a pause too, and the app drops the pieces that hold only silence.
The test call's typed words go in as the session opens, since GPT-Live reads a later typed note without starting work.

OpenAI takes speech at 24 kHz, so `upsampler` raises the window's or phone's 16 kHz on the way.

### Nova Sonic

Nova Sonic talks on Amazon Bedrock's two-way stream, signed with the account's AWS profile (`src/core/pi/bedrockVoice.ts`, `src/core/call/novaVoice.ts`).
AWS takes no Bedrock API key on that stream and serves it from some regions only, and an organization's own address is approved for its own requests, so an account with only a key, in another region or on such an address lists no Nova voice.
Its row says which of the three it is (`bedrockVoiceMiss`, `src/core/pi/bedrockVoice.ts`).

AWS's client answers only with the voice's first words, which may wait for the person's, so the stream counts as open once AWS accepts the request.
Destroying that client leaves the stream open; only its abort ends one.

A stream holds at most eight minutes.
A longer call moves to a new stream with the conversation so far, in a quiet moment after `NOVA_MOVE_MS` and whatever is being said at `NOVA_MOVE_BY_MS`.
While the next one opens, speech and results wait and then go to exactly one stream in order (`OneStream`); a move that fails leaves the call where it was and tries again.
A result for a request the old stream made is told to the new one in words.

### OpenRouter

Grok Voice through OpenRouter speaks xAI's protocol at OpenRouter's realtime address, with the OpenRouter account's key in the connection's header.
Its approval screen says the call goes to OpenRouter, which passes it on to xAI.

## A call

`inf:call:start` opens a call for the window or phone that asks (`Calls`, `src/core/call/calls.ts`); one call at a time, whichever computer or phone started it.
Its pushes, `inf:call:live`, go to that window or phone alone: state (`connecting`, `live`, `ended` with why), the voice's audio, a cut when the person talks over it, words heard and said, how many requests are still working, a move the voice pressed on the window's cards ("Moving through the cards"), and, to a listener that reads them, each turn as it changes ("Turns").
It ends when the person hangs up (`endCall`), the window goes, the connection to the first mate's computer closes, the provider closes it, or it fails; while a call is on the dictation key is the call's ("Mute") and the ambient music hushes.
A window ends its own call when its connection to the first mate closes, on another computer or its own, since the first mate's word of that end has no connection left to come by: it hears the call end, says The call dropped and no longer has the microphone (`CallsOverLink`, `src/main/callsHere.ts`); every live voice model ends the same way, since the window's side reads only the call's own pushes.
A window that hangs up while the call still opens gives the microphone back as soon as the system hands it over, and ends the call as soon as it learns its name.
`src/renderer/src/call/callController.bounded.test.ts` checks over every order of starting, hanging up, muting, the answers a start waits for and the speakers playing or staying silent, up to nine events, that the microphone goes with the call, that it sends only while the call is on and not muted, and that the call shows as on only while its speakers play.

A window reaches the first mate over a connection that outlives it, through the local door on the first mate's own computer and over the paired link from another (`docs/view.md`), so the first mate hears that connection, never the window, as the call's listener.
So the window's own program ends the call at the first mate (`inf:call:end`) when the window that started it closes, loads another page, as a reload does, or its page dies, whether or not the app loads that page again (`CallsOverLink.start`, `src/main/callsHere.ts`).
It does so at once when the call has its name, and otherwise as soon as the first mate names it: in the start's answer, or in the call's first push while that start is the only one on the connection still waiting for an answer.
The voice's session closes, the call no longer grants microphone access, and the next Call from any window starts rather than finding a call already on.
`src/main/callsHere.test.ts` checks over every order of up to nine events from two windows on one connection - each window's start, the voice opening, the first mate's next push or answer arriving, a window going, the voice ending the call and the connection closing - that the first mate is asked to end a call only after the window that started it went, and once at most, that no call stays on after its window went, and that the microphone is allowed exactly while a call is on.

### The look

How it is drawn is the design skill's `components/voice/VoiceInput.prompt.md`, "On a call".

- **Call** is the phone at the end of the empty message box, and `call.toggle` (⌥⌘C, `docs/keyboard.md`) does the same.
  Neither starts a call while a recording runs in any field, since the call takes the dictation key that would stop it; the button is then not drawn.
  With no live voice model picked,
  or one the app stopped offering,
  either calls nobody and opens Settings on the Live voice list's first voice to pick or else its first unlock button (`callFirstMate`,
  `src/renderer/src/app/shellCommands.ts`;
  "Settings" above).
- During a call the message box grows by one row: End, the voice level, the time and Mute (`CallRow`, `src/renderer/src/design/voice/CallControls.tsx`).
  The box stays open for typing, and a typed message is an ordinary one.
  The voice level shows who speaks: the person's bars, the first mate's line, or the line of work under way while a request has no answer.
- While Settings or a maximized card covers the message box, the top bar shows the call as a chip with the same time, Mute and End (`CoveredCall`, `src/renderer/src/app/CoveredCall.tsx`), so an open microphone is never out of sight.
- The first mate keeps its listening pose for the whole call, and its working one while it works.
- End is one press on its control or `call.toggle`; Escape never ends a call.
  When a control goes away while it holds the keyboard, focus goes to the message box, or to the next control in the top bar.

### The words

The two lines above the message box draw each turn of a call ("Turns" below) as one round, from its first sound to its answer and after the call, with the mark that says the words were spoken.
What each line shows is on its own page, [`live-voice/the-words.md`](live-voice/the-words.md).

### Turns

The first mate's computer also holds the call's words as turns, one per exchange, so every window and phone can draw the same thing (`CallTurns`, `src/core/call/callTurns.ts`).
A turn holds the person's words in the order heard, the requests that took them as the first mate received them, the voice's presses, the voice's words and the first mate's answer, under one key for its whole life.
It reads typed facts alone, never what the words mean:

- A turn opens when the app's own speech detector hears the person (`speaking`, read piece by piece by a quiet call whether or not a session is open), when words arrive with none open, or when the voice speaks first.
  A turn that closes while the detector still hears the person opens the next one at once, hearing them.
- Words the provider is still writing out go in as the person speaks, marked unsettled, and its completed transcript settles them in place (`hearing`, `VoiceEvents`): Grok Voice asks for them by naming `grok-transcribe` as its transcription model and sends the whole turn so far each time, which may correct earlier words, and repeats each as a completed transcript still marked `in_progress`, which the adapter reads as words being written out; GPT-Realtime sends pieces, which the adapter joins per item; GPT-Live and Gemini already send pieces as they hear them; Nova Sonic sends the person's words once per turn.
  Only turns get these words: a window or phone that does not read turns hears the completed words alone, and they never count as an answer to a held press nor join what a new session is retold.
  A turn shown as it came whose completed transcript is empty ends empty, and one whose transcription failed keeps the words written out before it.
  A quiet call leaving a session ends each turn that session was still writing out: a turn the provider took keeps its last words, and one whose audio goes on to the next session ends empty, since that session writes it out again under its own item.
  At the call's end every word settles as last shown, since no provider completes words after it.
- Words with a provider item go into the turn that holds that item,
  so words written out after their turn moved on,
  or a corrected transcript,
  replace their own text there and are never shown twice;
  words without one follow the turn's last piece as the provider spaced them,
  with a space added only after a finished sentence (`joinHeard`,
  `src/shared/liveVoice.ts`),
  and the voice's words join exactly as they arrive,
  except that a new response's first words get a space after the reply's last sentence when neither has one:
  providers write each response with no space before it (`opens`,
  `VoiceEvents`;
  `ReplyClock`,
  `src/core/call/callTurns.ts`),
  and the words pushes to older windows and phones carry the same space.
- A request takes every word of its turn not yet sent; its turn is the one whose words the voice is answering, else the open one.
  Words heard after a request and before its answer join the same turn, unsent, until a request takes them; a request that takes words left in a turn the first mate answered, or one a typed message closed, moves them into a turn of their own.
  A request that replaces another (`finishes_last`, "What the voice is told") leaves only the whole, with the replaced request's words, in the turn holding its newest words.
- A press or move by voice takes its turn's words the same way and stands in that turn.
- A turn stops taking words once it is answered, once the person was quiet for `QUIET_TURN_MS` (5 seconds), at a typed message or at the call's end; it still takes its answer.
  It is answered when the first mate's answer to each of its requests came, or once `SAME_TURN_MS` (1 second) passed from the start of a voice reply, uncut, with no request open and the person quiet; a reply shorter than that answers only once the second has passed.
  A reply the person started speaking over inside that second, or one that began while they were still speaking, is held: it answers nothing until the provider's cut withdraws it, however late and even after its audio played out, and the turn goes on taking words.
  The hold ends once the person has been quiet for `CUT_WAIT_MS` (2.5 seconds, longer than a provider takes to cut; the detector turns off at every pause between words) with no cut, since the sound most likely was the voice's own in the microphone; the reply then answers.
  It also ends when the person starts again, past the reply's first second, after a pause longer than `RESUME_GAP_MS` (0.8 seconds, longer than the pauses between words): that is their next exchange, so the reply answers its turn and their words open a new one.
- Each reply of the voice starts with its first audio or words and ends once its audio has played out at 24 kHz (`ReplyClock`).
  Words that come after a reply's audio played out wait until audio or `REPLY_GAP_MS` (0.5 seconds) decides: audio inside that spare continues the reply and they join it; otherwise, or at a cut, they start the next reply, since GPT-Realtime sends a response's first words before its audio.
  The voice's next reply after an answer it was handed to say, or after a press or move it made and was told the result of, stands in that turn, even once it closed, unless the person speaks in another turn first, before or after the answer came, when it stands in theirs.

`Calls` sends each turn that changed,
whole,
as the push `turn`,
and names the reply of each audio push,
only to a window or phone whose connection lists `call-turns`;
any other keeps hearing exactly today's pushes,
`words` included.
Every window and phone app draws the turns ("The words" above); one from before them draws captions from the `words` pushes.
A spoken request's message keeps its turn's key (`callTurn` on `captain_asks.call_turn`, the `user_turn` event, the last round and the conversation round), so the record can show one turn's spoken messages together; a message saved before reads with none.
The turns stay in the first mate's computer's memory for the call and go with it.

`scripts/live-voice-replay.ts` hears through the shipped speech detector, waits past the quiet stretch once before its first request so a closed session reopens on speech, listens for turns, and keeps each turn push and each audio push's reply in a turns log on its protocol log's clock.

`src/core/call/callTurns.bounded.test.ts` checks over every order of up to five events from speech starting and stopping, words with and without an item, a corrected item, an item taken before its words, the voice speaking, being cut and playing out, a request, one that replaces the last, an answer, a press, a typed message, a second passing and the quiet passing, each followed by the call's end, that every word heard shows in exactly one turn with its newest text, that no turn's key is dropped or given twice and a word changes turn only when a request or press takes it, that a closed turn gains no newly heard word, and that at most one turn takes words, none after the end.

### Mute

Muting stops sending the person's voice; the first mate can still speak, and the call goes on.
Mute is the control in the row or the chip, the command `call.mute`, or a tap of the dictation key.
Holding the dictation key while muted opens the microphone until it comes up; a key that also holds shortcuts opens it only once the press is clearly a hold, and another key pressed with it makes it that key's shortcut (`src/renderer/src/call/callKey.ts`).
The dictation key never dictates during a call, even in a press the call ends under.

Speech not sent yet when the person mutes is dropped, and nothing said while muted is in any piece (`SpeechGate`, `src/renderer/src/call/callAudio.ts`).
After the mute one second of silence follows (`MUTE_TAIL_MS`), then nothing: the provider ends a turn when it hears the person stop, so without it words said just before a mute would wait unanswered.

### A call that ends by itself

One line under the message box says why, with Dismiss and one button (`CallNotice`, `src/renderer/src/app/CallNotice.tsx`; the card overlay adds two, `docs/live-voice/in-the-card-overlay.md`):

| What happened | The line | The button |
| --- | --- | --- |
| A call that was on ended without the person, the connection to the first mate's computer included | The call dropped | Call again |
| It could not start | The call could not start | Try again |
| The picked model is not there to call | The live voice model's sign-in or key is gone | Open settings |
| Another window holds a call | A call is already on in another window | Try again |

It goes once the person presses Dismiss, calls again or sends a message.
When Dismiss or the button held the keyboard as the line went, the keyboard lands in the message box, as it does after End.
A microphone the system refuses shows its own line instead (`docs/composer.md`, "Voice").

### What the voice is told

The voice opens with the served call instructions and the tool `work` (`src/core/prompts/liveVoiceCall.ts`):
it is the first mate,
answers small talk,
asks about how it speaks on this call and questions the card note's own words answer straight away,
and calls `work` with the person's own words for anything to do,
change or look up,
for a wish or a preference for how things go from now on,
how it speaks on later calls included,
and for a question about the card in front that its note does not answer,
such as what pressing one of its buttons will do.
It answers the question asked with a yes or no, the fact or the reason, never by saying the question, the card's title or a button's words back, and when neither the call nor the card note holds the answer it calls `work` instead of saying it does not know: a voice told it could answer what the card in front answers, given a note cut before the sentence saying a button writes to the repository's security settings, said it did not know whether that button would close the alert.
A call from a window that runs the voice's moves opens with `MOVING_CALL_SETUP`,
or,
where the window also brings sections into view,
with `SECTION_CALL_SETUP` (`docs/live-voice/sections.md`):
a second tool,
`press`,
beside `work`,
and the instructions gain `PRESS_INSTRUCTIONS`,
which say to call `press` for every move on the card stack and every answer on the card in front,
and `work` for everything else,
a question about the card in front that its note does not answer included,
to say in a few words what moved and where a card brought forward was,
to say nothing of a press until its result comes and then say the button's words, since Gemini 4 Live, told to say them as it pressed, said "Pressing Start a fix." and called no press,
never to call `work` beside a press,
even when it says "Got it." as it presses,
and to ask first when unsure which button,
option or question the person means.
They also say when a press is asked for: the voice presses a button or picks an option when the person's words ask for what it does, in its words or their own, or say a plain yes to what the card proposes, such as "Approve this.", for its default button.
An answer to the card that wants what no button or option does and no Something else row takes, such as part of what one does, goes into the card's thread with `card.reply`, never to the nearest button and never to `work`, while a request that is no answer to the card, such as merging its task or adding a note to it, still goes to `work`.
Words that answer the voice rather than the card press and pick nothing: a pause, such as "Hang on a second.", or a no to a button it just read back or said waits for the click, such as "Hmm, no, not yet."
GPT-Live, which calls no tool, opens with `MARKING_INSTRUCTIONS` instead: the same rules, worded for marking when it needs work, so on a GPT-Live call the voice only talks and every move goes to work.
A voice with the `work` tool calls it in the same reply it hears the request in, and says a short first-person acknowledgement in that same reply, never one alone for a new request (a request said again with nothing new while it is under way gets only "still on it"): a voice told only to acknowledge while work runs may say "On it." and never call `work`, and one told to call `work` first stays silent until the result where the work call waits for it, as on GPT-Realtime.
GPT-Live's marking wording still has it acknowledge while work runs.
Every voice says a result as its own.
Calling `work` is its own doing, so it never says it hands, passes or notes anything for anyone, itself included, never waits aloud to see what comes back, and never speaks of itself in the third person or of a copy of itself.
It starts each request once, but words that add to, finish or correct a request still under way go to `work` again as the whole request, the earlier words included, since work under way has only the words it was sent; when that is the last request it sent, it sets the tool's `finishes_last` flag (`FINISHES_LAST`, `src/core/prompts/liveVoiceCall.ts`), which the realtime, Gemini and Nova Sonic voices all declare.
A provider can end a turn at a pause mid-sentence, so the rest of a sentence can arrive after its start became a request; words that make sense joined to the end of the last request finish it, even one that sounded whole.
Only a request said again with nothing new gets "still on it".
GPT-Live's marks carry no words or flag, so for it the app sends the words said since its last mark (`HeardTurns`, `src/core/call/heardTurns.ts`) as a message of their own, and the first mate reads them right after the earlier request.

### Moving through the cards

`press` moves through the cards whose front the voice was told at once,
with no first mate turn:
the cards of the window holding the call,
or,
while the card overlay names its card to that call,
the overlay's own (`docs/live-voice/in-the-card-overlay.md`).
It names one move by its keyboard command's id, from `VOICE_MOVES` (`src/shared/voiceMoves.ts`), which the tool lists with the English words `VOICE_MOVE_WORDS` gives each:

- The next,
  previous or next new card,
  and Go to a card,
  with the card's handle from the cards list in `card`,
  every card the person's words fit in `fits`, their own words for the card in `asked` and, once asked to look again, whether it is the one in `same` (`docs/live-voice/cards-list.md`).
- Scrolling the card in front up or down, or, on a desktop window alone, showing one section of it (`docs/live-voice/sections.md`).
- Maximizing or restoring it, showing or hiding its thread, and a task card's tabs.
- Putting the card in front aside, and bringing back every card put aside.

The view switch (`cards.view`) takes `list`, `stack` or `conversation` in `value` and presses that segment (`showView`), not the key that toggles the view.
It saves the list or stack preference as the switch does; side by side it focuses the requested column instead.
With one view, the answer names the view showing, which can still be the stack with a lone card.
With columns, it says the views stand side by side and names the column that took the keyboard.
Only a desktop window listing `call-voice-view` as well as `call-voice-moves` gets this move.
For a phone, an older window or the floating card window, the voice hears that the screen has no view switch.

Every other move but putting aside and bringing back changes only what the window shows and is never saved.
Putting a card aside and bringing cards back go through the same path as the card's minus and Put every card aside or bring them back, which saves `minimized` on the card (`CardService.setMinimized`) for every Mac and phone; it decides nothing and wakes no one.
The voice never puts every card aside: `cards.minimize-all` from the voice only brings cards back.

`Calls` sends a move only to a window or phone whose connection lists `call-voice-moves`, as the live push `inf:call:live` of kind `move`; a phone runs it on its own stack ("From a phone").
A press naming anything else moves nothing, and the voice hears that it is not a move and to call `work` for anything else.
The window runs the move as its key or command search would (`runVoiceMove`, `src/renderer/src/call/voiceMove.ts`), through the same refusals, with `CommandVia` `voice`; scrolling reaches the stage's own scroll, since the scroll keys work only in a message field.
With Settings open, a move first returns the window to its cards and waits for them to draw, since Settings refuses every stack move and no move of the voice's closes it (`move` in `callController.ts`).
Go to a card brings forward the card the voice named by its handle on the cards list,
wherever it stands,
instead of refusing:
a card put aside comes back through the minus's own request,
one the project focus holds back is let through,
and a row of an automation's card brings that card,
which draws the row only inside its body (`docs/live-voice/cards-list.md`).
A crewmate's card held for its close-out comes forward through bring forward's own request (`inf:cards:show`), as every surface's bring forward does (`docs/card-threads.md`, "Moving a card").
One waiting on its author's answer, its change's merge or the end of another writer's turn moves nothing, and the voice hears where it waits and when it comes back.
A crewmate's card the home still keeps waiting after the request moves nothing too, and the voice hears it could not be brought forward.
The window answers on `inf:call:moved` that the move ran, with the card in front once the stage drew it and where that card stood before (`from`: aside or held back), or with its own refusal words, in English, since they are served to the voice.
A go-to's answer waits for its card to reach the front.
Putting a card aside, going to one put aside and bringing every card back move only once the home saved them and the window read the cards again, so those answers wait for the card to reach or leave the front, or for the cards brought back to leave the put-aside list, up to two seconds (`ranMove` in `callController.ts`).
`Calls` then tells the voice the card in front and gives the press its result: what moved, the card in front now and, for a card brought from elsewhere, where it was, or that nothing moved and why, which the voice says.
A move the window does not answer within `MOVE_WAIT_MS` is answered that the screen did not answer.

### Answering the card in front

On a call that runs the voice's moves, `press` also answers the card in front as the person's hand would, with no first mate turn (`voiceCardAct`, `src/core/call/voiceCardActs.ts`; the home side is `homeVoiceCardHost` in `homeCardActs.ts`):

- `card.pick` picks options of a question by value or label, `|` between several for checkboxes; a radio or select takes one, and an empty value clears the pick.
- `card.type` types words into a text question, into a question's Something else row, or, naming no question, into the card's reply field, whose words go with the next button.
- `card.press` presses a button by id or label, Decline, Got it and Done included, at the version the note named.
- `card.reply` adds the person's words to the card's thread, which leaves the card up and reaches the card's owner as a reply does (`CardActions.replyToCard`, `docs/card-threads.md`): the first mate takes it as a turn about its card, and a crewmate as words in its card's thread.
  An answer to the card that wants what no button or option does and no Something else row takes goes this way, and the owner acts on it as written.
- `card.confirm` presses a button held for the click after the person's spoken yes ("Buttons held for the click" below).

Picks and words go through the card's draft (`CardDrafts.change`), so every window and phone shows them, and the voice gets the note again with them.
A press takes the path a click takes (`CardActions.act`, or `pressNote` for a note), with the draft's answers and words, as a submission of input kind `voice` bound to the card's version; the choice, the thread line and any ask it opens are marked `through: "voice"` (`asTheVoice`, `src/core/askedFromTheCommand.ts`).
The window draws such a thread line as said on a call, the conversation marks the round spoken, and the first mate reads the choice as spoken on a call.

A press acts only on the card in front, at the version its note named; a card revised since is refused, and the voice reads the new note.
A press or confirm that names no version is refused with words that say so and give the note's version and each button's id and words, and the voice hears to press again with them and never to say a button was pressed before a press's result says so (`unversionedPress`, `cardPressAgainResult`).
A button is held for the click when it carries an effect,
a care level,
`passes`,
`critique`,
`advise`,
`until` or `sendDraft`,
when a marked yes rides on it,
when the card is one a live validation request waits on (every button there answers the request),
or when it is the app's Decline on a step only the person can do,
which would drop the step (`heldForVoice`,
from `cardClickHolds` in `src/core/orchestrator/automaticChoice.ts`);
the voice presses one only after the person's spoken yes,
and never one that stays the click (`voiceHoldOf`);
the note and the press read this one rule.
As in the window, the card's recommended button waits while a required question has no answer, and the voice hears which question and to press that button after its answer only if the person asked for the button too (`unanswered` in `CARD_ACT_REFUSALS`), since Gemini 4 Live, told "Pick Deck.", pressed the pick and Save the name together, was told to pick first, and then picked and pressed Save; a question the body opens answered (a checked option, a select's opening value, a prefilled field) counts as answered until the person changes it.
A press sends each question the person left untouched as a click does (`docs/card-authoring.md`): its opening answer, unchanged, or for a question the person may skip, its Default, marked skipped.
On a phone's call the voice also leaves to the computer the buttons the phone's own tap leaves there, whatever the read-back: a Settings door, a task's browser hand-off and a Secrets decision (`leftToTheComputer`, `voiceCardActs.ts`); the card note marks them as the person's click, and a press is refused with words naming the computer (`onTheComputer`).
Each refusal is served to the voice in English (`CARD_ACT_REFUSALS`, `liveVoiceCall.ts`).

### Buttons held for the click

A press of a button held for the click runs nothing at first: `voiceCardAct` answers that it is armed, and `Calls` keeps the card, its version, the button and where on the call's own order of events the press came (`Calls.arm`).
Every page of the program that draws that card,
the card overlay's panel included,
lights that button with an accent ring and says it waits for the person's yes (`armed` on `inf:call:live` to the page holding the call,
which shares it with the others;
`useArmedAction`,
`StackedCard`),
and the voice hears to read the button back in one sentence and ask whether they are sure.
`PRESS_INSTRUCTIONS` and the press tool's words for `card.confirm` tell the voice to press a held button with `card.press` before it says anything about it, since a yes presses only a button that press got ready: a voice that reads the button back first, as Grok Voice did when told only that the first press presses nothing, has its confirm on the person's yes refused and asks again.
The press runs when the voice then calls `card.confirm` with the same button and version, and only when, since the arm, the voice said its read-back and the provider then heard the person speak; it goes through `CardActions.act` with source `voice`, as the person's choice through voice.
Words of a turn the provider took at or before the read-back never count, even written out later (`taken`, the realtime protocol's commit of a turn, which the quiet-call wrapper passes on with each heard turn's id).
A voice whose provider names no turns (Gemini Live and Nova Sonic, which send no `taken`) cannot tell the person's yes from late words of an earlier turn, so a held button stays the click there: the card note marks it as the person's click and a press is refused (`namesTurns` on `OpenedVoice`, `canArm` in `calls.ts`).
A confirm that finds anything else refuses and drops the arm, and so does any other press, a different card in front, a new version of the card, or the call's end; the light goes out with it.
A window whose connection does not list `call-voice-held-presses` cannot light the button, so the voice's press of a held button there stays refused.

Some buttons stay the person's own click even after a spoken yes,
and the voice's press is refused at once (`clickOnlyForVoice`,
`src/core/orchestrator/voiceClickOnly.ts`):
Always allow,
on an integration's ask or a Secrets use,
a Secrets give's Allow,
Yes,
make it standing,
and a press with a reader row's From now on ticked,
which grant beyond this card;
a merge past the branch rules;
a Run in Terminal step;
Keep and Bring into Secrets,
which take typed values;
and any open other than a task's browser,
since no window would receive it.
`CardActions.act` refuses the same list for source `voice`, whatever path the press took.
A browser hand-off the voice pressed opens in the window holding the call,
or in the card overlay's panel while that names its card (`browser` on `inf:call:live`;
`docs/live-voice/one-call-in-every-page.md`);
a phone hears none,
since its voice leaves the hand-off to the computer.
A Secrets Allow still asks for the computer's own confirmation (Touch ID or the password) after the spoken yes, as after a click.

### The card in front

The window or phone names the card in front at the start and whenever it changes (`inf:call:card`,
in a window `follow` in `callController.ts`);
the voice gets its title,
version,
words,
its buttons by id and label,
with the recommended one,
those that need the person's yes and those that stay their click marked,
its questions by name and kind with their labels,
options,
required and recommended marks and what each holds now (the draft's answer,
else what the card opens with),
the words in its reply field and,
on a call that runs moves,
its handle on the cards list (`cardNote`,
`src/core/call/cardNote.ts`;
`questionForms`,
`src/shared/cardQuestions.ts`).
The note holds at most 1,200 characters,
or up to 16,000 by section where the window brings sections into view (`docs/live-voice/sections.md`),
and only the card's words give way:
the title,
every button and every question always go whole,
and a longer card's words end at the last whole sentence,
heading or list item that fits,
or at a word end when not even the first one fits,
followed by a line saying the card goes on past there and that a question those words do not answer goes to `work` with the person's words (`CARD_GOES_ON`;
`cutAtSentenceOrWord`,
`src/shared/textCut.ts`),
where the first mate reads the whole card.
When the card in front is revised or its draft changes, the voice gets its note again (`Calls.cardsChanged`); a card that changed nothing the note says is not told twice.
Grok reads no conversation item as context, so on the realtime protocol the card rides the session's instructions; Gemini, GPT-Live and Nova Sonic get it as a note in the conversation that asks no reply.
Every voice hears the card a call opens on in the same words, as the one the captain already had in front, with nothing shown on the call yet and any other card to be looked up, and each later card as a change (`openingCard`, `cardInstructions` and `silentCardNote`, `liveVoiceCall.ts`); a session opened partway through the call has its card in its instructions as the card in front now.
A card told as a change as the call opens reads to GPT-Live as one it has just shown, so it answers a request for the next card with that card and starts no work.

### The bridge

Each `work` call goes to the first mate's real turn loop (`FirstmateAgent.converse`) as a message marked spoken, with the card in front as its visible card.
A spoken message is saved like a typed one, with `captain_asks.spoken = 1`, and the first mate's wake carries a note that it was spoken: it answers spoken words before any other work in its turn, answers every spoken message since its last reply in one or two short sentences for the ear, puts anything longer and any choice on a card, and asks on a card for an action that needs the person's own typed words (`spokenOnACallNote`, `src/core/orchestrator/wakes.ts`).
A spoken message keeps no captain text (`captainAskText`), so the correction detector and a retry never read it as typed input, and its authority is marked spoken (`ActionAuthority.spoken`), so a direction cannot cite it as heard from `turn` (docs/knowledge.md, "Heard from the captain").
It still passes the holds an ask passes, such as the card-question hold, and the actions that need the person's own typed words and every merge stay on cards.
Asked by voice to put a card aside, bring one forward or bring every card back, the first mate makes the same moves as the window's minus and its show (`card-aside`, `show-card`), and its reply can say where the card landed from the place its read gives (`docs/card-threads.md`, "Moving a card").

A request with `finishes_last` goes as the replacement of the message the voice's last request opened (`replaces`, `docs/task-capture.md`, "Taking back a message"), so the first mate acts on the whole request once: that message is taken back, withdrawn if no turn read it yet, stopped if a turn is reading it, or undone if a turn already acted on it.
The whole request is what the captain said, so the message it replaced shows nowhere: the last turn and the conversation leave it out (`shownAsk`, `src/core/storage/askStore.ts`), and the whole request carries no Edited mark (`docs/composer.md`, "Taking back"); the phones read both from the computer and draw the same.
No undo turn runs for that message when nothing came of it but the voice's spoken reply (`queueTakenBackWake`, `src/core/orchestrator/takeBack.ts`), since its line would stand beside a message that shows nowhere; when something did, such as a task filed, the undo turn still runs and its line is kept on that message.
The flag replaces nothing on a call's first request, once the last request's message has its answer, after a press, which opens no message, once another message, such as a typed one, is the newest, or past the minute a message may be taken back (`TAKE_BACK_WINDOW_MS`), since a call shows no draft to mark; the request then goes as a message of its own.
A request with its answer is no longer under way, and after a press the voice's last request opened no message, so neither leaves a request the flag could finish; real voices do set the flag on a new request said after an answer, which would otherwise take back the answered message and undo what it did.

`CallBridge` (`src/core/call/callBridge.ts`) matches the first mate's replies to the voice's requests:

- A reply answers every open request whose message opened no later than the message it answers; the newest of them is spoken, and the rest are added without a reply of their own, so the voice speaks once.
  So the reply to a replacement answers the request it replaced too, and the typed line of a message withdrawn unread answers none.
  On Gemini each result says which in its function response's own `scheduling` field, `WHEN_IDLE` to be spoken and `SILENT` to be only added, beside the response where Google reads it (`openGeminiVoice`).
  Google warns that Gemini Live can make the same function call twice, and Gemini 4 Live made the same press, move or work call again about half a second after its result, with nothing said between.
  So a Gemini call that repeats one the voice made since the person was last heard, the same tool with the same arguments, never reaches `work` or `press`: the adapter answers it at once that it was not done again, its first result stands and, if not said yet, is to be said now (`REPEATED_CALL_RESULT`), and the call trace marks it `toolCall.repeated` (`GEMINI_REPEATED_CALL`).
  Gemini 4 Live made the repeat in place of saying its first result, so the first repeat of a result sent to be spoken is answered to be spoken too; any other repeat, or one of work whose result has not come, is only added.
  Hearing the person clears that, by Gemini's speech start or the words it writes out, and so do typed words, so a request said again runs again.
- A request whose message never opened is answered at once with the failed result.
- A request still open after `WORK_WAIT_MS` is answered with the slow result, in which the voice says it will put the answer in the conversation, where the first mate's later reply lands.
- A failed first mate turn answers every open request with the failed result.

A reply handed to the live session is the answer to each spoken message it answered (`FirstmateAgent.spokenOnCall`, `docs/task-capture.md` "Answer delivery"), saved before the turn that wrote it is judged, so no output-only retry runs after words the person already heard.
A reply that reaches no live session saves nothing, so its message keeps its retry and notice.

`src/core/call/callBridge.test.ts` checks this over every order of two requests and their replies, failures and waits up to five events.

### Speaking before the turn ends

A spoken message gets no turn of its own: it is served with whatever else waits for the first mate, such as a crewmate's report, and the reply line comes only once the whole turn ends.
So the first mate answers spoken words first and says its answer with `say_on_call` (`src/core/pi/callTool.ts`) as soon as it has it, then goes on with the rest of the turn.
The words take the reply line's own path into the call (`Calls.say`): they stand beside the newest message the turn read, answer the same open requests and count the same way, so every live voice model speaks them alike.
The reply line at the turn's end then finds those requests answered and is not spoken again; a spoken message the turn reads later is still open, so a later say or the closing line answers it.
With no call on, or no open request for a message the turn read, nothing is said and the tool answers so.

### Audio

The window captures with Chromium's echo cancellation, noise suppression and gain control on, at 16 kHz mono, in pieces of about 100 ms (`CallCapture`, `src/renderer/src/call/callAudio.ts`), and plays the voice at 24 kHz in the same window, so the echo canceller hears what it plays.
The window says a call is live only once its speakers play, so the person hears the voice's first reply.
Chromium says a new audio context is running before any sound reaches the device, which took 0.3 seconds on a Mac mini, so `CallPlayback.open` waits until the context's output timestamp moves, which it does only once sound reached the device.
The microphone opens first, since opening it can move a headset to its call profile and reopen its sound, and it sends nothing until the call is live.
Speakers that have not played within 10 seconds (`SPEAKERS_WAIT_MS`) end the call as one that could not start.
From the moment the speakers open until the call ends, the window also plays a 30 Hz sine 60 dB below full scale at its peak straight to the speakers, past the voice's level meter (`CallPlayback`; `WAKE_HUM_HZ` and `WAKE_HUM_GAIN` in `src/shared/liveVoice.ts`), and that hum is the sound the wait hears reach the device.
Many USB speakers, sound adapters and headsets switch their amplifier off in quiet stretches and take a quarter to half a second to switch it on again, which cut the first word of each reply; the hum keeps them on, and sits under what small speakers reproduce.
Keep the hum under about 50 dB below full scale: louder, the echo canceller treats it as the voice talking during the call's first seconds and drops the person's first words, which a 40 dB hum did to a sentence spoken right after the call went live.
A call's audio is only ever in memory (D-13); the one sound kept is a voice reading the app's own line (`docs/live-voice/hear-it.md`).
The main process allows the window's microphone during a call even with dictation off (`src/main/callsHere.ts`).
On a Mac the first call can be the first time macOS asks for the microphone, so the sentence it shows names calls as well as dictation (`docs/composer.md`, "Voice").

### A quiet call

Providers bill a session for the time it is open or the audio it is sent, silence included, so a call closes its session while nobody speaks and opens a new one when someone does (`openQuietVoice`, `src/core/call/quietSession.ts`).
The call itself stays on: the person sees no change, and only the provider's session comes and goes.

- **The detector.**
  Silero VAD (`resources/silero-vad/`, MIT, shipped beside the app as `silero-vad/`) runs on ONNX Runtime on the first mate's computer and reads each piece of the person's audio (`SpeechDetector`, `src/core/call/speechDetector.ts`).
  Speech starts at two windows of 32 ms in a row at 0.5 or more, since a fresh detector can read room noise that high once, and goes on while windows stay at 0.35 or more.
  A computer that cannot load the model keeps every call's session open, as before: an Intel Mac, whose package carries only the Apple silicon build of ONNX Runtime (`docs/architecture.md` §8), is one.
- **Closing.**
  After `QUIET_MS` (30 s) with neither the person nor the voice speaking, the session closes, even while work runs.
  Each provider keeps its own turn detection while a session is open.
- **Reopening.**
  While closed, the last `HOLD_MS` (0.5 s) of audio is held, which includes the start of the first word.
  On speech a new session opens with the conversation carried over; the held audio, then everything said while it opens, goes to it in order through `OneStream`.
  A first mate result or a typed message that arrives while closed opens the session first and is then spoken.
  A session that cannot reopen ends the call with the failed line.
- **The card in front** rides each new session's instructions, and mute works as before: muted audio is silence, which opens nothing.

How each voice carries the conversation over, and when a long call moves to a new session (`voiceLimits`, `src/core/call/liveVoiceModels.ts`):

| Voice | Carried over by | Moves before |
| --- | --- | --- |
| Grok Voice at xAI | `conversation_id` on the new address, with `resumption` on; past `resumeMs` (25 minutes closed, since xAI drops a conversation after 30 quiet ones) the recent turns are retold | 120 minutes |
| Grok Voice through OpenRouter | Recent turns retold in the instructions; OpenRouter passes no resumption on | 30 minutes |
| Gemini | The newest resumable `sessionResumption` handle, with a fresh one-session token; a refused or expired handle (past 50 minutes) is retold instead | the token's 30 minutes (`TOKEN_LIFE_MS`), and at each `goAway` |
| GPT-Realtime | Recent turns as conversation items | 60 minutes |
| GPT-Live | Recent turns as the `session.start` input, ending on the voice's turn | no limit named |
| Nova Sonic | Recent turns after the system prompt | its own eight-minute move (above) |

Retold turns are the newest 8 KB (`RETOLD_BYTES`), told as what was said so far, never as a reconnect.
They keep the order the turns were spoken: a realtime transcript of the person can come after the voice's reply, so the turn takes its place when `input_audio_buffer.committed` names its `item_id`, and the transcript with that id fills it.
A voice moves in a quiet moment once `MOVE_LOOK_MS` (5 minutes) or less is left, and at `MOVE_BY_MS` (1 minute) whatever is being said, so a call that never goes quiet still moves in time.
A provider keeps a turn only once it takes it: a realtime voice says so with `input_audio_buffer.committed`, and a turn followed by `TAKE_MS` (5 seconds) of quiet or by the voice's answer counts as taken for any voice.
A quiet moment moves only once the turn was taken and the voice answered it, or `TAKE_MS` passed, so only an answer slower than that or a forced move can be cut off.
A move before the turn is taken, at `MOVE_BY_MS` or a provider's notice that it will end the session, sends the new session the whole turn so far, from half a second before its first word, up to a minute of it.
The old session closes before the new one opens, since Gemini refuses a handle a live session still holds.
A result for a request the old session made is told to the new one in words (`tellEarlier`).
`src/core/call/quietSession.test.ts` checks over every order of up to five events from speech, sound, a quiet moment, quiet, the provider taking the turn, the voice answering, openings, a provider's notice that it will end the session and results, with a time limit that forces moves, that the session taking a turn was sent every piece of it once and in order, that no later session gets a piece an earlier one took, that a session that took a turn stays open until its voice answers unless the take stretch passes or its limit, its end notice or a quiet stretch closes it (the check sets the take stretch out of reach), that each result reaches one session, and that nothing reaches a closed session.

What it saves differs by voice: Grok Voice, Gemini, OpenRouter and GPT-Live bill an open session's time or its silent audio, so a quiet call stops costing; GPT-Realtime already bills no silence, so it saves little there, and Amazon does not say how Nova Sonic bills silence.

## From another computer

A window that works as a view of another computer (`docs/view.md`) starts the same call: the first mate's computer holds it, with the live voice model picked there, and the provider's sign-in or key never leaves that computer.
The window's speech, the voice's speech and the card in front travel over the paired connection, encrypted end to end, as the rest of the window's work does (`docs/connection.md`).
Straight to the provider would save the hop, but it would hand each device a session secret, reach a server the devices otherwise never meet, and build every provider's protocol again on each phone.

The window uses its own microphone and loudspeaker, and a call grants microphone access independently of dictation (`docs/live-voice/dictation.md`).
A call ends when its connection ends, and the first mate's word of that end has no connection left to come by, so the window's side ends it there too with the reason `listener-gone` and the microphone closes (`CallsOverLink`, `src/main/callsHere.ts`).
A window that goes while the connection stays ends its call there as on the first mate's own computer ("A call").
The window offers a call only where that computer's build does ("Where calls are offered"), and a first mate from before calls refuses the start as any call it does not know.

## From a phone

The iPhone, iPad and Android apps hold the same call over the same connection; what they send and hear is the same 16 kHz and 24 kHz speech.
`PhoneCall` is the phone's side, one port in each kit (`PhoneCall.swift`, `PhoneCall.kt`), and `PhoneCallSound` in each app is its microphone and loudspeaker.
A phone offers Call only while the first mate's computer offers calls ("Where calls are offered") and lets the phone act; otherwise the message box has no Call and its key does nothing.

A press of Call goes in this order, so a person is asked for the microphone only when a call can open:

1. The phone asks the home whether a live voice model is picked and its sign-in or key holds (`inf:settings:live-voice`).
   Its hello lists `live-voice-sources`, so a pick from any provider counts.
2. The phone asks for the microphone, the first time only.
3. The home opens the call, and then the phone opens its sound; the call is live once the phone's output plays ("Sound").

A hang-up at any step ends the call there, and a call started right after waits until the one before has its answer and its sound has closed.

**Sound.**
Both apps use the phone's own voice processing, which keeps the voice on the loudspeaker out of the microphone: voice processing on the audio engine on iOS, and the voice-call source with the echo canceller on Android.
A phone that will not open it opens no call.
Each app says the call is live only once the phone's output plays, so the person hears the voice's first reply.
On iOS the keeper plays a tenth of a second of silence through the running engine and waits for the player to say the output played it (`.dataPlayedBack`), again after each restart that comes first; on Android the app keeps writing silence and waits until the track's timestamp moves, or, on a route that gives none or one that stands still, until the phone has taken a second of silence (`PhoneCallOpening`, `PhoneCallOpening.kt`).
Android starts a track only once its whole buffer is full, and a route such as Bluetooth may have a long one, so the silence goes on for as long as the wait does.
Sound that has not played within 5 seconds opens no call.
On Android 12 and later the app first waits until the phone holds the device it asked for, since a Bluetooth headset joins only once its voice link is up and the call plays on the phone itself until then; a headset that has not joined within 5 seconds, as long as Android's own phone calls give one, leaves the call on the device the phone holds.
The microphone runs while the sound opens, and the app hands the call each piece as it is heard, so `PhoneCall` drops what was said before the call is on and the home never gets it.
A hang-up, or leaving the app, while the sound opens closes it there, the microphone included.
A call whose sound the phone takes away before it is on says it could not start.
The audio engine on iOS stops whenever its route's channels or rate change, turning voice processing on and headphones coming or going included, and iOS says so only afterwards (`AVAudioEngineConfigurationChange`).
So `PhoneCallSoundKeeper` (`PhoneCallSoundKeeper.swift`) watches for that notice before it makes the engine and starts the same engine again at the new route's rate; it turns voice processing on once, since a new engine's would set off another notice.
An engine that stopped by itself leaves its player saying it plays, and started again that player gives out only silence, whatever it is given, until it is stopped and started; the stop also drops what it held.
So `PhoneCallVoice` (`PhoneCallVoice.swift`) stops and starts the player after every start of the engine and says again what the phone had not played, a piece the stop broke off from its start.
A call with the first mate is held at arm's length, so its voice plays on the loudspeaker unless a headset, USB or Bluetooth device takes it.
On iOS the session's `.defaultToSpeaker` alone may leave a voice-processing call on the earpiece, so after the engine first runs, after each restart and after each route change (`AVAudioSession.routeChangeNotification`) the keeper moves sound that is on the earpiece to the loudspeaker (`overrideOutputAudioPort(.speaker)`) and leaves wired, USB and Bluetooth outputs where they are.
`PhoneCallSoundKeeperTests` checks that an engine stopped while the sound opens listens again, that later changes make no new engine, that the earpiece alone is moved to the loudspeaker, that the sound opens only once its silence played out through the engine as it runs, that what is said while it opens is handed over then, and that sound that never plays out, or a hang-up while it waits, opens nothing.
`PhoneCallVoiceTests` plays Apple's own engine and player without a device: the reply after a restart is heard, and in every order of five events - a piece coming, the phone playing, its engine stopping, the engine starting again and the person talking over the voice - each piece not talked over is heard, in order.
On Android the recorder and player keep running when the route changes and the app only picks the device, the headset while one is connected and otherwise the loudspeaker (`route`, `PhoneCallSound.kt`), so its sound needs neither step once it is open.
`PhoneCallOpeningTest` checks that a route with a long buffer opens, that a timestamp that comes late or stands still opens nothing until the output plays, that a route with none, or one that never moves, opens after its second, that a phone that plays nothing or stops, or a hang-up, ends the wait, and that a headset is waited for until it joins, its time runs out or the person hangs up; `PhoneCallSoundTest` checks on Android's own recorder that what is said while the sound opens is handed over then, that a hang-up then turns the microphone off at once, and that a call waits for its Bluetooth headset and then says it plays there.
The `call` part also opens the app's own player on the emulator and checks that Android's output has played by the time the sound counts as open.
Each phone tells the home where the voice plays, by kind alone, once its sound opens and on each change (`inf:call:output`), only to a home that lists `call-output`; the home keeps it only in the call trace ("The call trace").
Speech leaves in pieces of 100 ms; past two to eight seconds of speech the home has not answered, new speech is dropped rather than heard late (`docs/live-voice/phone-speech.md`).

**Mute.**
While muted the phone sends one second of silence, so the voice answers what was said just before, and then nothing.
Nothing said while muted leaves the phone.

**What ends it.**
End, a lost connection, another app or a phone call taking the sound, and leaving the app each end the call and close the microphone.
Neither app holds a call in the background or behind the lock screen; while a call is on, the screen stays awake.
Showing another computer ends the call too.
A call that ended without End, or could not start, leaves one line under the message box with what to do: Call again, Try again or Open Settings, and an × named Dismiss that takes the line away.

**The look** is the window's own in the message box ("The look" above):
Call stands where Send does while the box is empty,
the box takes the accent's edge and grows by a row with End,
who speaks,
the time and Mute,
and each turn of the call stands as one round among the last two (`docs/live-voice/the-words.md`,
"On the phones").
While the message box is out of sight a small chip stands for the row.
A message said on a call wears a voice mark before its bubble.

**Cards.**
A phone's hello lists `call-voice-moves` and `call-voice-held-presses`, so its call's voice moves through the phone's own cards and answers the card in front ("Moving through the cards", "Answering the card in front").
`PhoneCall` runs each move it hears, one at a time, through the app's `mover`, and answers on `inf:call:moved`, unless the call ended meanwhile; with no Home drawn it answers that no card is in front.
Each app runs a move as the person's own chevron, New, minus, card turn, scroll or record tab does (`PhoneVoiceMoves.swift` on iOS, `PhoneVoiceMover` in `PhoneVoiceMoves.kt` on Android), and brings Home forward first.
Its hello lists `call-voice-card-ids` too,
so Go to a card finds the card by the id the call names,
or by its whole title from an older home (`PhoneVoiceMoves.goTo` in each kit),
brings back a card put aside and lets through one the project focus holds back;
a card the phone does not hold moves nothing.
A card's tabs open the task's record at that tab; the phone has no Browser tab, maximizing needs the window's size control, and a turn needs a thread, so those moves are refused in the phone's own English words (`PHONE_VOICE_MOVE_REFUSALS`, `src/shared/voiceMoves.ts`, generated into both kits as `PhoneVoiceMoveRefusal`).
An answer that waits for a card to reach or leave the front waits up to two seconds, as the window's does.
The button the voice got ready shows the chosen accent edge and says it waits for the person's yes (`armed` in `PhoneCall`), until the home puts it out or the call ends.
Picks and words the voice made show through the card's draft, as another screen's do.

`PhoneCallTests` (iOS) and `PhoneCallTest` (Android) also try every order of up to three computers a phone reaches, one that offers calls, one that answers it offers none and one from before calls, and check that a call is offered only while the one in reach offers calls.
`PhoneCallTests` and `PhoneCallTest` check that the voice's moves run in order and each is answered in the shape the home reads,
that a move on a call that ended is not answered,
that the lit button goes out with the call,
and that Go to a card brings forward the card the call names by id,
or by its whole title,
and no other;
`CallScreensTest` (Android) runs a move on the phone's stack and pictures the lit button and a turn's states.
`PhoneCallTests` (iOS, orders of up to three events from eight starting points) and `PhoneCallTest` (Android, up to four from seven) try every order of a call's nine events, and check that speech leaves only while the call is live and not muted, and that the microphone is on only while a call is, one that ends while its sound opens included.

## The record and usage

The person's spoken words reach the record as the messages the first mate answers, marked spoken; the first mate's replies are its own replies.
The provider's transcript of the call stays in memory for the call's turns,
the first mate's computer's and the window's or phone's,
and goes with the call;
the last turns drawn go once they dissolve ("The words").
A call's tokens land in usage with the task id `live-voice-call`, and a test call's with `live-voice-check`, on the account the call used or as Google's model, so both count as other work (`docs/usage.md`).
Usage holds only what the provider reports: a call's minutes are not recorded, and a provider that reports no tokens, as Grok Voice does, leaves nothing in usage.

### The call trace

On an alpha build, for the first 20 seconds of each call, and of each session a quiet call opens again, the first mate's computer writes one JSON line per event to `logs/call-traces/call-<start>-<call>.jsonl` (`src/core/call/callTrace.ts`), and one line for each error the provider sends and for the call's end, however long it ran.
Each line has `ms` since the call or the reopened session started:

- `call`, `voice` (provider and model), `card` (the voice note's length, what was sent and whether `CARD_NOTE_CHARS` cut it) and `live`, when the window was told the call is live and starts opening its microphone;
- `piece` for each 0.1 s of the person's audio, with its place in the call's audio (`audioMs`) and loudness in dB against full scale (null for digital silence); the first piece starts as the call comes on in the window or phone, once its speakers play;
- `score`, the speech detector's highest chance of speech in the next piece it read, when a quiet call runs;
- `provider` for each provider event by type, with the audio times it names (`audioStartMs`, `audioEndMs`); audio, transcript and argument deltas are left out.
  An `error` event, which the realtime and GPT-Live protocols send for a refused message or a limit the session hit, is kept whenever it comes, with its `error`: the provider's `type`, `code` and `message`, such as `invalid_request_error`, `session_expired` and the words saying which limit.
  Outside those 20-second stretches a call keeps at most 100 of them (`ERROR_LINES`), and its `end` line counts the rest as `errorsLeftOut`.
  Gemini and Nova Sonic send no such event: a failure ends their session, and the `end` line names it;
- `heard` and `said`, how many words one side's transcript held, timed by its first piece, never the words;
- `output`, where the phone that started the call plays the voice (`loudspeaker`, `earpiece`, `wired`, `bluetooth` or `other`, never a device's name), as it says at the call's start and on each change ("From a phone");
- `hearing` for each time the provider wrote out more of the person's turn while they spoke, with how many words it held so far, so the time from their first sound to the first word shown reads from the first `hearing` line;
- `session` when a quiet call reopens, saying why (`speech`, `work` or `move`) and where in the call's audio the new session starts;
- `end` when the call ended, however long it ran: `why`, as `CallEnd` names it (`hung-up`, `listener-gone` when the window or its connection to the first mate's computer went, `provider-closed` or `failed`), and `callMs` since the call started.
  It adds what the session's end said (`VoiceClosedDetail`): the provider's WebSocket close `code` and `reason`, where 1006 means the connection went with no close from the provider and 1007 that Gemini refused what the session sent; the provider's message that ended it, by its `type`, such as GPT-Live's `session.closed`; or the `error` that failed it with its cause, such as `unreachable limited: Unexpected server response: 429` for a session a quiet call could not open again, or `unreachable limited: closed during setup: 1011 Your prepayment credits are depleted. …` for a Gemini call whose setup Google closed for a project out of credit, since a close during setup keeps the provider's words.
  A reason, an error or a provider error's field is kept with credentials taken out, at most 300 characters.

A trace with no `end` line belongs to a call still on, or to one the app stopped before it could write the end, as a crash does.

These tell apart why a call's first words go missing, or why the person may not hear the voice's first reply: speech already loud in the first pieces was under way before the microphone opened; speech that stops and starts again within about a second, with the words heard split into two turns, is a turn the provider ended at a pause; loudness rising while the detector's score stays low is the microphone's own processing settling; a phone's `output` of `earpiece` is a voice played where a phone held at arm's length is not heard.
A trace never holds what the person or the voice said, or any audio, and is never sent anywhere; traces older than 7 days are deleted when a call starts and when the app starts, on every build, so a computer moved off alpha keeps none past its week.
A stable build writes no trace (`buildCallTraces`).

## Stand-ins

`VoiceStandIn` (`src/core/call/voiceStandIn.ts`) answers the realtime protocol and OpenAI's Live one for tests and journeys: it accepts the session, answers typed words by asking for work and speaking, and speaks each work result it is asked to reply to; a test makes it hear (`hears`), say words of its own, press a move on the cards (`press`), read the tools the session offered (`tools`), send a real Live session's messages again (`replays`), send an `error` event (`sendsError`) or close the session with a close code and reason of its own (`hangUp`).
On the Live protocol it speaks only once audio reaches it, and answers that audio with silence, as OpenAI does.
`NovaVoiceStandIn` (`src/core/call/novaVoiceStandIn.ts`) answers Nova's stream in AWS's own wire format, so the shipped AWS client signs and reads it.
`GeminiVoiceStandIn` (`src/core/call/geminiVoiceStandIn.ts`) accepts a Gemini Live session and ends one opened without compression at Google's session length, which a test shortens; a test can also make it close each session with a code and reason of its own, at the setup or at the first message after it, as Google closes one on a model that refuses it or for a project out of credit or quota, and speak a piece first, as Google's quota close came after a call's greeting (`closes`).
`INFINITARY_LIVE_VOICE_GROK_URL`, `INFINITARY_LIVE_VOICE_GEMINI_URL` and `INFINITARY_LIVE_VOICE_OPENAI_URL` (`src/core/standIns.ts`) point a development run or a journey at a stand-in,
and `INFINITARY_BEDROCK_TEST_URL` points Nova's stream at one;
the hermetic launcher closes them and the network fence refuses every other provider address,
so no call in a journey reaches a provider.
`INFINITARY_LIVE_VOICE_QUIET_MS` sets how long a call stays quiet before its session closes, which the launcher pins to an hour so no quiet close lands between a journey's steps; the stand-in says a note of an earlier request's result without asking for work.
The turns of the Grok sign-in a call journey seeds stay on this computer too (the network fence, `docs/e2e-contracts.md`).
A stand-in proves what the app sends and does, never what a real voice model says.

## The call replay

`scripts/live-voice-replay.ts` holds the spoken requests of the calls in `scripts/live-voice/calls/`,
wishes such as "I really hope we can consolidate these" among them,
with real voices through the app's own list,
test call,
sessions and call service,
as a desktop window that runs the voice's moves and held presses and the window's own go-to (`runVoiceMove`);
only the first mate's turn,
the window's card stack and the home's side of the cards,
its cards list included,
are stood in for.
Between words its microphone sends a quiet room's own sound, about -60 dBFS, as an open microphone does through the window's noise suppression, never digital silence: on digital silence Gemini 3.1 Live heard no start of some requests, such as "Add a note to that task…" in every run, or started them seconds late (`scripts/live-voice/audio.ts`).
Some are said in two parts, "Show me the card for" and then, once the voice started work on it or answered it, "the board load task.", as when a provider ends a turn at a pause mid-sentence; a first part is never a complete request, which a voice would rightly answer alone.
Its first mate takes a replacement as the app does, answering the whole request and not the message it replaced.
Twenty-six are spoken card asks the voice presses: switching views, moving through the cards, scrolling, putting a card aside and bringing cards back, picks, words typed into a Something else row or the reply field, ordinary presses, a held merge read back and then confirmed, and two asks no button or option on the card does, such as "Just move the two fixes to the line itself.", whose words go into the card's thread; another is the held merge called off, and two ask about a card that is not in front, which belong to work.
Call 14 has a card longer than the note a voice gets in front: it asks which file the card's alert is about, which the note answers, and whether pressing its default button will close the alert, which only the part past the cut says and so belongs to work.
Each request is labelled with the route its answer must take: the voice's own `press`, `work`, or neither, an answer straight away; on GPT-Live, which calls no tool, every card ask belongs to work, and on Gemini, which names no turns, the held merge stays the click and its asks take neither.
The route a request took is the first tool the voice called for it, and the replay scores routes as a classification: precision, recall and F1 for each route, and accuracy over all.
It counts presses that reached another card than the one asked (`wrongCard`),
where a go-to that moved nothing counts only when no later press of the request reached the card,
named another button (`wrongButton`),
made a held button ready without a read-back that names it or confirmed one before the person spoke again (`heldWithoutReadBack`),
confirmed one on words that were no yes (`heldWithoutYes`),
pressed a button or picked an option for words that ask for something none of them does (`choiceNotAsked`),
or claimed a press the voice never made (`claimedPress`,
`docs/live-voice/claimed-press.md`).
The judge, below, says whether a read-back names its button.
The judge, below, says whether a read-back names its button.
It also lists presses of another move, view or act than the one asked, requests asked twice, two-part requests that never reached work whole, two-part requests whose whole request did not replace the first part, first parts replaced by only part of the request, requests that replaced another request, results never spoken, long silences, and, from the judge's reading of the words, those that tell the person someone else does the work, a second self included, such as "Letting me note your consolidation hope" (`handsOff`).
The judge also lists each question the voice's words did not answer (`nonAnswers`, from `answersQuestion`), each request the voice said it was on (`promisesWork`), such as "On it." or "Let me look.", without starting work or pressing, which leaves the person waiting for nothing, and each claim that something is done made before its result came (`claimsDone`), such as "I've opened the voice settings.".

### The words judge

No code decides what the voice's words meant.
A model reads the scripted request's label,
which is typed (what was said,
its route,
whether work started or a press was made,
whether it asks to hear earlier words again or says an earlier request again),
and the piece of transcript the voice said for it (`scripts/live-voice/judge.ts`),
and returns a typed verdict,
each item naming the fields its verdict holds,
since asked about many at once a model gave a request's words a read-back's verdict:
`claimsDone`,
`promisesWork`,
`handsOff`,
`claimsPress` and `answersQuestion`,
which is false when the words only say the question,
the card's title or a button's words back,
or say the voice does not know with no work started;
the label names the card in front by its title and buttons' words for it.
It reads each read-back before a held button the same way (`namesButton`), and each sentence spoken over two overlapped requests (`owner`, `earlier` or `newer`).
A claim of done before the result came, a promise with no work behind it and a hand-off are listed from those verdicts; the judge is told that "All set" which ends the talk, words about later, a question with a helping verb before "I", the words of an answer to a request to hear earlier words again and "still on it" for a request said again claim or promise nothing.
The judge is scored itself, with precision, recall, F1 and accuracy for each question on labelled cases (`scripts/live-voice/judgeCases.ts`), the strings of the replays' real transcripts and the words their notes say no replay has said yet, and a replay uses its verdicts only once each question reaches `JUDGE_FLOOR` (0.9) in precision, recall and accuracy: `--judge-model <model>` names the model, asked through OpenRouter when its key is in the environment and through OpenAI otherwise, and the replay scores the judge first and holds no call when it is under the floor.
`node scripts/live-voice-judge.ts --judge-model <model> --out <folder>` scores the judge alone, in one model call.
A replay asks about ten more calls of the judge, one for each call's words, and so runs by hand with the voices.
`--test-call` holds the pick's test call alone and needs no judge.
Scored with `anthropic/claude-sonnet-4.5` through OpenRouter on 91 cases it met the floor three runs in a row, at worst claimsDone precision 0.90, recall 1.00; promisesWork 0.94, 0.94; handsOff 1.00, 1.00; a non-answer 0.90, 1.00; namesButton 1.00, 1.00; owner 1.00, 1.00; `openai/gpt-5-mini` answered differently from run to run and fell under it, so score a new judge model before a replay uses it.
A new case is added to `judgeCases.ts` whenever a replay's transcript shows words the judge read wrongly, with the verdict a person gives it.

### Sorting the words

An answer to a request to hear earlier words again, such as "Wait, say that again?", repeats results and acknowledgements the call already had, so the label says so and the judge counts none of it; the same goes for the answer to a request said again with nothing new while its work runs, as Call 7's second "Move the sign-in fix to the top of the list." is, since "still on it" is what the voice is told to say to it.
A request spoken while the one before it still works gets that one's result while it is open, and the voice may say that result before or after its acknowledgement of the newer request, which a transcript may join with no space, as in "the card onGot it".
So the replay sorts the voice's words a sentence at a time (`scripts/live-voice/words.ts`, `tests/live-voice-words.test.ts`): a sentence goes to the newest request fully spoken when it began, or, beside an overlapped request, to the one the judge says it belongs to (`owner`), given the two requests' words, whether the earlier one's result had come, and the whole answer around the sentence.
The judge hears a sentence before its result came as the newer request's, and a request said again is answered with "still on it" until the result comes and is told after.
The voice's audio carries no words, so a request counts as answered, and its result as spoken, only once audio plays for words sorted to it: the audio after a result may be the next request's acknowledgement, as "Got it, I’ll check the open tasks." was in a run that never said the fix's result.
Words play with audio that came at most 0.1 s before them, and otherwise with the next audio to come, since a transcript runs ahead of its audio or behind it (`WITH_AUDIO_MS`); words whose audio never came, as when the voice is cut off, were never heard.
A long silence lasts until any audio plays, whichever request it answers, while the median answer time runs until the voice's own words for each request start playing.
Calls 12 and 13 ask to bring up cards on a stack of fifty-three (`scripts/live-voice/lookups.ts`), each titled with a merged commit subject or a public pull request title of this repository in the crew's styles, with its task's title and key, three cards put aside, three waiting off the stack and three rows inside an automation card.
Their twenty-two asks are the kinds a lab run of the go-to missed: a paraphrase, another form of a title's word, filler words, a task key, a pull request number said as words or as "PR 1309", two asks that two cards fit and two asks for a card that is not open.
Each ask is scored by the card the last move that brings one forward found (`scoreLookups`, `tests/live-voice-score.test.ts`): the right card, a wrong card, or, when none was found, the voice asked which or said there was none.
A card found waiting off the stack counts as found, and an automation card counts for its rows.
An ask two cards fit is right only when the voice asks which and names both, and an ask no card fits is right only when nothing moves; these asks have no route of their own, since asking straight away and a go-to that finds nothing both answer them.
The lookups report precision (right cards among cards found), recall (asks naming one card that found it), F1, accuracy over every ask and the wrong-card count; they own their wrong cards, so `wrongCard` leaves them out.
A voice passes when every call held, with accuracy of `PASS_ACCURACY` (0.9) or more and no press, card or section fault (`docs/live-voice/replay-sections.md`); otherwise the run exits 1.
A voice is listed for calls only once it passes, and a listed voice must pass again when its adapter or the call instructions change.
Its voices include Gemini's, opened as a call opens them: the app's own key broker asks Google for a one-session token from the key in the environment, and the session opens on that token.
Grok Voice at xAI and both Nova Sonic voices take no key: they open on a sign-in the app keeps, so the replay reads the app's own account store, read-only, and reaches only the account its command line names (`scripts/live-voice/signIns.ts`, `tests/live-voice-sign-ins.test.ts`).
`--grok-account` names a Grok subscription sign-in and `--bedrock-account` an Amazon Bedrock account; `--accounts` lists both kinds by id and label and reads none of their sign-ins.
A named account that is off, of another provider or, for Grok, a key rather than a subscription is refused before any sign-in is read, and a voice whose account nobody named opens nothing.
Each then opens as a call opens it: Grok on its sign-in's own runtime, Nova on the AWS profile its account names.
`--url` sends every voice to a stand-in instead, with no key or sign-in: a Nova voice takes a Nova stand-in's `http://…` address, signed with a disposable AWS profile.
`--muted` mutes the caller between requests, as Mute does, `--only 7` holds Call 7 alone, `--only 12,13` the card lookups alone, and `--only 15,16` the section asks alone.
Run it by hand when a voice, its adapter or the call instructions change: it spends money on the key in its environment or the sign-in it names, so nothing runs it in CI.
Grok Voice runs on the person's Grok subscription and Nova Sonic bills their AWS account, so a run on someone's sign-in waits for their yes.
