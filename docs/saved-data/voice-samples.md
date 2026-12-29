# Voice samples

Each sample **Hear it** played (`docs/live-voice/hear-it.md`) is kept as one file in `voice-samples/` in the data folder of the computer where the first mate lives (`AppPaths.voiceSamplesDir`),
readable by its user alone.
`VoiceSamples` (`src/core/call/voiceSamples.ts`) is its one writer.
A file holds a live voice model reading the app's own fixed line, as 24 kHz 16-bit mono with no header, and nothing a person said.
Its name is the SHA-256 of the provider, model, speaker, pace and words read, so a build that changes the words reads none of the earlier files.
A file is at most 288,000 bytes and there is one for each voice and pace somebody pressed, so the folder cannot grow with use.
A file that is missing, cut short or too long reads as no sample, and the next press replaces it.
The files are not part of the first mate's travelling record: a first mate moved to another computer reads a sample again there the first time it is pressed.
Deleting the folder loses nothing but the next press's few seconds.
