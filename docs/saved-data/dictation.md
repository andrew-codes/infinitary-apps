# Dictation on each computer

Each desktop keeps `dictation.json` in its data folder, outside the first mate's travelling record and the grants replaced on a move.
`SettingsStore.openDictation` takes the saved `dictation` and `flag:voice-mic-primed` rows into that file on local core startup,
preferring a choice already on this computer,
before removing the old rows.
`ComputerDictation` queues each file's opens, reads and writes in request order, including the first microphone check and the handoff from a local core to a view.
A setting becomes current only after the asynchronous rename succeeds; the synchronous microphone permission check reads that committed choice from memory.
A missing choice defaults to on with the platform's key; an unreadable file leaves the microphone off.
