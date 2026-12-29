# The call replay's Hear it run

`--hear` makes the call replay press Hear it (`docs/live-voice/hear-it.md`) twice on each named voice instead of holding calls,
through the app's own sample service (`VoiceSamples`, `src/core/call/voiceSamples.ts`) and a folder of its own that it deletes.
`--style` and `--speaker` choose the pace and the speaker, as for a call.
A voice passes when the first press opens a session and answers with a sample, the second answers with the same bytes and opens no session, and the provider refused no setting.
The run writes the sample as `<voice>.sample.wav`, to be listened to: no score says whether a voice read the line as written.
`<voice>.sample.json` holds the words the provider's transcript says it read, the sessions each press opened, how long each took, the sample's length and the tokens the provider reported.
