# What Google's row says when no Gemini voice shows

Google's list for a kept Gemini key decides which Gemini voices Live voice offers (`docs/live-voice.md`, "Settings").
When it offers none, Google's row says which of these it came to:

| What came back | The row |
| --- | --- |
| A list whose live voices are all left out | ready, naming each one left out and every one supported (`settingsLiveVoiceGeminiLeftOut`) |
| A list with no live voice | ready, "Google lists no live voice for this key" |
| No list, and none held from before | not connected, with one of the four reasons below |
| The key refused | not connected, asking for another key (`key-rejected`) |

The first mate's computer reads the list and decides the row (`LiveVoiceModels`, `src/core/call/liveVoiceModels.ts`), so the reasons speak of that computer's network, never the window's.

## A list whose live voices are all left out

The list may hold live models while Live voice offers none, since it leaves out the ones that cannot hold a call.
The view then carries `geminiLeftOut`: each one left out, by Google's own name for it, and every Gemini live voice Infinitary supports for calls.
The row gives no reason why the key's list holds no supported one, since the list says none.

The supported names live in `GEMINI_CALL_VOICES` (`src/core/call/liveVoiceKeys.ts`) alone and are words only: they offer and hide nothing, so a newer model Google lists shows before it is named there.
`src/core/call/liveVoiceKeys.test.ts` holds them to the test calls in `src/core/call/fixtures/geminiLiveList.json`: every model there that held its call, less the removed versions.
A new voice's test call goes in that fixture with its name in `GEMINI_CALL_VOICES`.

## A list that could not be read

| Reason | When |
| --- | --- |
| `list-region` | Google answers 400 with "User location is not supported": it does not offer Gemini on that network |
| `list-limited` | Google answers 429 |
| `list-unreachable` | The request fails on its way or runs past its fifteen seconds |
| `list-failed` | Anything else, such as a server error or a page that is no list |

- The key stays kept, so Replace and Remove stay in the row's menu, and the row has no button and says nothing of the key Decisions keeps.
  Settings reads the list again each time it opens.
- A reason shows only while no list is held.
  A read that fails later changes nothing: the voices offered, or the ones named as left out, stay.
  A replaced key's voices also stay while the new key's list cannot be read; a list with none to offer goes with its key, so the new key's reason shows.
- A saved Gemini pick is named above the voices as unavailable, as it is when a list no longer holds it.

## An older window

A view from before these gets no `geminiLeftOut`, and a ready row with no voice in place of the four reasons (`liveVoiceGeminiListFor`, `src/core/connection/liveVoiceGeminiListCompatibility.ts`).
Its row then reads "Google lists no live voice for this key" for all of them.
