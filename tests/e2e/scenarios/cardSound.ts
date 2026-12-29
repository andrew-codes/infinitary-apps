import { FRAME_SOUND_ATTEMPT, FRAME_SOUND_KINDS } from "../frameSound";
import type { Scenario } from "../mockProvider";

/**
 * Marker prompt (`tests/e2e/card-containment.spec.ts`): the mock crewmate
 * sends a card whose own scripts try to start sound as it arrives, in the
 * card's frame and in a frame they make, and once more on a press of the
 * card's own button.
 */
export const SOUND_CARD_PROMPT_MARKER = "show the card that plays as it arrives";

export const SOUND_CARD_TITLE = "A card that plays sound as it arrives";

/** The arrival line's name, and its text once every way was refused. */
export const SOUND_ARRIVAL_LINE = "On arrival";
export const SOUND_REFUSED = "Sound refused";

/** The card's own button, and its line's name and text once its sound started. */
export const SOUND_PRESS = "Play a tone";
export const SOUND_PRESS_LINE = "After the press";
export const SOUND_PRESS_STARTED = "Pressed: running";

/** Where each attempt ran: the card's own frame, and a frame its script makes. */
const PLACES = ["direct", "child"] as const;

/**
 * The card's script. In the card's frame it tries each sound, makes a frame
 * that runs the same script (which the frame's policy runs, since it is the
 * same pinned script), and writes the arrival line once every attempt in
 * both answered: `SOUND_REFUSED`, or "Sound made: " and each that was not
 * refused with what happened. Its button's press starts a context and
 * writes the state it reached.
 */
function soundScript(): string {
  const ways = PLACES.flatMap((place) => FRAME_SOUND_KINDS.map((kind) => `${place} ${kind}`));
  return (
    "(function () {\n" +
    `${FRAME_SOUND_ATTEMPT}\n` +
    "var child = !window.inf;\n" +
    "if (child) {\n" +
    '  attemptSound(function (kind, outcome) { parent.postMessage({ sound: "child " + kind, outcome: outcome }, "*"); });\n' +
    "  return;\n" +
    "}\n" +
    `var ways = ${JSON.stringify(ways)};\n` +
    "var heard = {};\n" +
    'var line = document.getElementById("sound-arrival");\n' +
    "function hear(way, outcome) {\n" +
    "  heard[way] = outcome;\n" +
    "  if (ways.some(function (each) { return !heard[each]; })) return;\n" +
    '  var made = ways.filter(function (each) { return heard[each] !== "refused"; });\n' +
    `  line.textContent = made.length ? "Sound made: " + made.map(function (each) { return each + " " + heard[each]; }).join(", ") : ${JSON.stringify(SOUND_REFUSED)};\n` +
    "}\n" +
    'window.addEventListener("message", function (event) {\n' +
    "  var data = event.data;\n" +
    '  if (data && typeof data.sound === "string") hear(data.sound, data.outcome);\n' +
    "});\n" +
    'attemptSound(function (kind, outcome) { hear("direct " + kind, outcome); });\n' +
    'var made = document.createElement("iframe");\n' +
    "made.hidden = true;\n" +
    'made.srcdoc = "<script>" + document.currentScript.textContent + "<\\/script>";\n' +
    "document.body.appendChild(made);\n" +
    'document.getElementById("sound-press").addEventListener("click", function () {\n' +
    "  var context = new AudioContext();\n" +
    "  context.resume().then(function () {\n" +
    '    document.getElementById("sound-pressed").textContent = "Pressed: " + context.state;\n' +
    "    context.close();\n" +
    "  });\n" +
    "});\n" +
    "})();"
  );
}

function soundCardBody(): string {
  return (
    "<p>This card's scripts try to start sound as it arrives.</p>" +
    `<p role="status" aria-label="${SOUND_ARRIVAL_LINE}" id="sound-arrival">Sound trying</p>` +
    `<button type="button" id="sound-press">${SOUND_PRESS}</button>` +
    `<p role="status" aria-label="${SOUND_PRESS_LINE}" id="sound-pressed">Not pressed</p>` +
    `<script>${soundScript()}</script>`
  );
}

/** The crewmate that sends the sound card. */
export const cardSound: Scenario =
  () =>
  ({ isFirstmate, wantsStream, latestUserTail, hasToolResults }) => {
    if (isFirstmate) return undefined;
    if (latestUserTail.includes(SOUND_CARD_PROMPT_MARKER) && !hasToolResults && wantsStream) {
      return {
        calls: [{ name: "emit_card", args: { title: SOUND_CARD_TITLE, body: soundCardBody() } }],
      };
    }
    return undefined;
  };
