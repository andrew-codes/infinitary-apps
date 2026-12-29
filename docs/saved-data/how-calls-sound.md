# How calls sound

How a call sounds (`docs/live-voice/how-it-sounds.md`) is saved in a settings row of its own,
`live-voice-style`,
apart from `live-voice` (`SettingsStore.getLiveVoiceStyle`,
its one writer `setLiveVoiceStyle`).
An older build reads `live-voice` with a strict schema,
which would read an extra key as no pick,
so the style never rides that row,
and an older build never reads the new one:
its calls open at Standard,
as before.
The row holds `version: 1`, the shared `pace` and `wait`, each model's chosen `speakers` by `source/model`, and the style each model's provider `refused`.
No row reads as Standard with no speaker, so a computer that never set a style opens every call as before; a row this build cannot read reads the same way, and the next change writes a whole new one.
The row's schema is loose, so a later build's own keys survive this build's writes, and a speaker a later build lists that this one does not reads as the model's standard one without being removed.
No migration adds it, and the format revision stays at 1.
