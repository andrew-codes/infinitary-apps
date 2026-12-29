# A card may use the camera and microphone

INF-17694, the first part of INF-17658's approved plan: the captain asked for cards that capture their face, movement or sound live, with a website's own calls.
Every card author, the first mate and a crewmate, is now told that an open card in a desktop window may call `getUserMedia`, that the app asks the captain above the card, and what the card has to handle: a refusal, a Mac's missing camera, a device ending or going mute, and that what was captured is sent only from a press.
Its one home is the card contract (`src/core/prompts/cardContract.ts`), in a crewmate's prompt and the first mate's composition guide, beside the line on a body's own script; `docs/card-authoring.md` holds the longer guide.
Nothing served before is removed or reworded.
