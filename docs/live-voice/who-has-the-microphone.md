# Who has the microphone

A window's microphone has one user at a time: a call, dictation or a card's capture (`Microphone`, `src/renderer/src/voice/microphone.ts`).
A call or dictation takes it from a card at once, before its own opens, and the card's track reads muted; neither takes it from the other.
A call another page of the program holds, such as the card overlay's, counts as this window's call from the moment it connects (`followSharedCall`).
A card takes it from nobody: when the call or dictation ends, the card's row offers the microphone and waits for a press (`docs/live-prototype-security.md`, "Camera and microphone").
