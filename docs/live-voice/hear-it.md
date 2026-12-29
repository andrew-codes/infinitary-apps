# Hear it

**Hear it**,
beside Voice in How it sounds (`docs/live-voice/how-it-sounds.md`),
plays the picked model reading the app's own line with the chosen voice at the chosen pace,
so a person hears it before a call.
The button is `HearVoice` (`src/renderer/src/settings/HearVoice.tsx`),
the request `inf:live-voice:sample`,
and the first mate's computer answers it (`VoiceSamples`,
`src/core/call/voiceSamples.ts`),
whichever computer's window asked.

## What a press does

1. A source with no current approval shows its approval screen first, and no session opens before the person agrees.
   How it sounds therefore shows under a picked voice whose source lost its approval too.
2. A kept sample of that voice and pace is played, and nothing is opened or spent.
3. With none kept, one short session opens with the voice's own speaker and pace, no tools, and a setup that asks only for the line (`SAMPLE_SETUP`, `src/core/prompts/liveVoiceCall.ts`).
   At Standard the setup says nothing about pace, as a call's does.
   The voice and pace are those chosen at the press, whatever is chosen before the session opens.
4. The window gets the sample whole,
   at most six seconds of 24 kHz 16-bit mono (`LIVE_VOICE_SAMPLE_MS`,
   `src/shared/liveVoiceSample.ts`),
   and plays it on its own speakers through the calls' playback (`CallPlayback`).
   The button is **Stop** while it plays, and choosing another voice or pace stops it.

The line is English in every language, so one sample serves everyone who uses that first mate.
The wait before answering is not heard in a sample, so changing it keeps the sample.

## Paid for once

A sample is kept by its provider, model, speaker, pace and the words read (`sampleName`), so a build that reads other words keeps new ones.
The files and their bound are in `docs/saved-data/voice-samples.md`.
A sample is kept only once the voice said its whole line: a session or reply that ended partway, or sent under a second of speech, keeps nothing and says it could not be reached.
GPT-Live and Nova Sonic never say a reply ended, so theirs is whole once they fall quiet after the line's last words, or after a longer quiet when the transcript differs.
A provider that refuses the chosen style has the line read at Standard, as a call would be, and that sample is kept as Standard's.

One sample is read at a time.
Pressing again for the one being read joins it, from another window too, and pressing for a different one plays it if it is kept, and otherwise answers that another is being read.
A voice that says nothing within its first try is asked once more, since GPT-Live passes over about one opening in ten.
An answer comes within 20 seconds of the press, and a session still opening then is closed with no words sent.
The session stays open briefly after the sample answered, for the tokens the provider reports at the end of a reply; they land in usage as `live-voice-sample` (`docs/usage.md`).

## Older versions

The view's `style.pick.sample` says the first mate's computer answers the request,
so a window shows no Hear it on one from before it,
and a window from before it gets the view without the field (`src/shared/contract-changes/live-voice-sample.md`,
`src/core/connection/liveVoiceSampleCompatibility.ts`).
The phone apps hold no live voice settings, so they show none of this.

## Checks

`src/core/call/voiceSamples.test.ts` tries every listed voice, speaker and pace against its provider's stand-in: the first press opens one session, the second opens none, and no two share a sample.
`tests/browser/live-voice-sample.test.tsx` holds the button and its lines, and `tests/e2e/live-voice-sample.spec.ts` presses it from the keyboard in the app.
`docs/live-voice/replay-hear-it.md` says how to hear a real voice's sample.
