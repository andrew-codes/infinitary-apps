import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { GEMINI_CALL_VOICES, geminiLiveModels } from "./liveVoiceKeys";

/**
 * Settings' Live voice list offers only the Gemini models that can hold a
 * call (docs/live-voice.md, "Settings"): reproducing outside issue #2138
 * showed gemini-3.5-transcribe-live and gemini-3.8-live-extended-thinking
 * in the list, though Google refused the app's call setup on both.
 *
 * The fixture is Google's live model list as a Gemini key read it, beside
 * what each model did with the app's own test call on Google's own address:
 * the setup, card note and typed words `LiveVoiceModels.testCall` sends, over
 * the one-session token path a call takes. A model held the call when it
 * both spoke and called work.
 */
type Reading = { setupComplete: boolean; spoke: boolean; calledWork: boolean };

const fixture = JSON.parse(
  readFileSync(join(__dirname, "fixtures", "geminiLiveList.json"), "utf8"),
) as {
  list: { models: { name: string; displayName: string }[] };
  testCalls: Record<string, Reading>;
};

const HELD = Object.entries(fixture.testCalls)
  .filter(([, reading]) => reading.spoke && reading.calledWork)
  .map(([model]) => model);

/**
 * Left out for how poorly they did what was asked on the call replay. All
 * four still pass the test call, so only their version leaves them out.
 */
const REMOVED = [
  "gemini-2.5-flash-native-audio-latest",
  "gemini-2.5-flash-native-audio-preview-09-2025",
  "gemini-2.5-flash-native-audio-preview-12-2025",
  "gemini-3.1-flash-live-preview",
];

const offered = (list: unknown) =>
  geminiLiveModels(list)
    .filter((row) => !row.leftOut)
    .map((row) => row.model);

it("lists the Gemini live models whose test call spoke and called work, less versions 2.5 and 3.1", () => {
  expect(offered(fixture.list)).toEqual(["gemini-3.8-live", "gemini-4-live"]);
  expect(HELD.filter((model) => !offered(fixture.list).includes(model))).toEqual(REMOVED);
});

// The captain, on the words "Calls need a newer one, such as Gemini 3.8 Live.": "this should exhaustively list the
// ones we do support".
it("names every Gemini voice whose test call spoke and called work, less versions 2.5 and 3.1, as Google names it", () => {
  const known = HELD.filter((model) => !REMOVED.includes(model)).map(
    (model) => fixture.list.models.find((row) => row.name === `models/${model}`)?.displayName,
  );
  expect(GEMINI_CALL_VOICES).toEqual(known);
});

it("lists a model Google adds later with no change to the app", () => {
  const added = ["gemini-5-live", "gemini-4.1-flash-live", "gemini-12.5-live"];
  const list = {
    models: added.map((model) => ({
      name: `models/${model}`,
      supportedGenerationMethods: ["bidiGenerateContent"],
    })),
  };
  expect(offered(list)).toEqual(added);
});
