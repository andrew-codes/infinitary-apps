# How it sounds

Under the picked voice's row, **How it sounds** (`src/renderer/src/settings/LiveVoiceStyle.tsx`) sets three things for calls:

- **Voice**:
  one of that model's own speakers,
  listed from the provider's documents (`liveVoiceStyleAbilities`,
  `src/shared/liveVoiceStyle.ts`);
  the first entry is the speaker calls used before,
  marked standard,
  and Gemini's is "Google's default voice",
  since its setup named none.
  Each speaker carries its style word (Gemini) or its languages (GPT-Live, Nova Sonic).
- **Pace**: Slower, Standard or Faster.
- **Wait before answering**: Standard or Longer, for someone who pauses mid-thought.

Beside Voice, **Hear it** plays the chosen voice at the chosen pace (`docs/live-voice/hear-it.md`).
Each voice keeps its own speaker; pace and wait are shared by every voice.
At Standard every setup carries exactly the fields it did before these settings existed, and its instructions carry no pace words.
Each adapter puts a setting in its provider's own field where one exists (`SessionFields`, `src/core/call/voiceSession.ts`):

| Voice | Speaker | Pace | Wait at Longer |
| --- | --- | --- | --- |
| Grok Voice at xAI | `voice` | `audio.output.speed` 0.85 or 1.2 | `turn_detection.silence_duration_ms` 1,000, which xAI documents nowhere but echoes and honors |
| Grok Voice through OpenRouter | `voice` | `audio.output.speed` 0.85 or 1.2, which OpenRouter documents nowhere but passes on and echoes | `turn_detection.silence_duration_ms` 1,000, which OpenRouter also passes on, echoes and honors |
| GPT-Realtime | `audio.output.voice` | `audio.output.speed` 0.85 or 1.2 | `silence_duration_ms` 1,000 (OpenAI's own is 500) |
| GPT-Live | `audio.output.voice` | in the instructions | no field; its speech eagerness stays `low` |
| Gemini | `speechConfig` voice name | in the instructions | `END_SENSITIVITY_LOW` and `silenceDurationMs` 1,200 |
| Nova Sonic | `voiceId` | in the instructions | `endpointingSensitivity` `LOW` (2 s; Standard is `MEDIUM`, 1.75 s) |

Pace words (`PACE_WORDS`,
`src/core/prompts/liveVoiceCall.ts`) go in only away from Standard,
so a call at Standard is asked nothing about its pace,
and a voice may drift from words,
as its row's note says.
A voice with no wait field says so under its row, and Settings never sends it one.

The settings sit in their own saved row, `live-voice-style`, apart from `live-voice`, whose strict schema in older builds would read an extra key as no pick (`docs/saved-data/how-calls-sound.md`).
A style change never touches the pick, its approvals or where a call goes.
Every session reads the row as it opens,
so a quiet call takes a change at its next pause:
setting it asks each call open now to move to a new session at its next quiet moment (`restyle`,
`src/core/call/quietSession.ts`).
A call that keeps one session, on a computer that cannot load the speech detector, takes the change at its next call.
The test call opens at Standard, since it checks the model, not the style.

A provider that refuses a setup carrying a setting away from Standard gets one more try at Standard, and the call goes on (`LiveVoiceModels.openOn`, `src/core/call/liveVoiceModels.ts`).
The row keeps the refused style for that voice,
so its calls open at Standard without asking again,
and a line under the row names the provider,
the settings it refused and the voice;
changing any setting clears it,
a pace or wait for every voice and a speaker for its own,
so the next session tries again;
picking the value already chosen sends nothing.

The request is `inf:settings:live-voice:style` (`liveVoiceStyleSetSchema`), and the view's `style` carries the shared settings and the picked voice's speakers, what it takes and any refusal.
A view from before `style` gets the view without it (`liveVoiceStyleFor`, `src/core/connection/liveVoiceStyleCompatibility.ts`), and a window from before it shows no How it sounds.
The first mate changes the same settings through its asked catalog line `live-voice-style` (`src/shared/liveVoiceStyleActions.ts`),
so "talk slower on calls from now on",
said on a call or typed,
sets Pace.
Gemini 4 Live sometimes only says it will and sends nothing to `work`, so nothing changes, a miss the captain accepted; Settings or a typed request sets it there.
`src/core/call/liveVoiceStyle.test.ts` opens every listed voice,
at every pace,
wait and speaker its list offers,
against its provider's stand-in,
and checks that Standard sends exactly the earlier setup and that no style change moves the pick,
its approvals or the address a call reaches.

The Gemini voices read a description of the `work` tool that names a lasting wish too (`geminiDescription`,
`src/core/prompts/liveVoiceCall.ts`),
since Gemini 3.8 Live kept it to itself under the instructions alone.
The other voices read one without it: with it, Grok Voice started work for "Can you speak a bit slower?", which is about this call alone.
Activity names only what a change changed, a speaker by its model and id,
since the value read back holds the speaker inside the picked model (`trailOf`,
`src/shared/liveVoiceStyleActions.ts`);
a setting put back within its settled run leaves no line.
A panel from elsewhere that may change these settings names them "How calls sound" on its consent card.
