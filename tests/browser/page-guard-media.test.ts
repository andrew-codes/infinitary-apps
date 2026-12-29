import { expect, test } from "vitest";
import { commands } from "vitest/browser";
import type { GuardMediaCase, GuardMediaReading } from "../helpers/browserProvided";

/**
 * A site reaches the camera or microphone only through the host's ask
 * (docs/task-browser.md, "A site's asks"): while the crewmate drives, the
 * core answers every ask no, so the page never gets a track. The ask is the
 * guard's own because in Chrome's kept profile a site's camera and
 * microphone grants reach every browser of the profile once the captain
 * allowed them in one of them.
 *
 * The rule, checked across every combination below in a real Chromium page
 * through `pageGuardMedia` (tests/helpers/pageGuardMedia.ts): a page gets a
 * camera or microphone track only after the host answered yes to an ask
 * naming it, whichever function it calls and however it writes its
 * constraints. A request written the same on every read asks once, for what
 * it wants, and gets exactly that after a yes and NotAllowedError after a no;
 * one that answers the guard and the browser differently asks at most once
 * and never gets a track the ask did not name.
 */

const WANTS: GuardMediaCase["wants"][] = ["camera", "microphone", "both"];
const FORMS: GuardMediaCase["form"][] = [
  "plain",
  "track constraints",
  "null",
  "document.all",
  "inherited",
  "getter",
  "proxy",
];
const PATHS: GuardMediaCase["path"][] = [
  "own",
  "frame",
  "webkitGetUserMedia",
  "navigator.getUserMedia",
];
const SHIFTING: GuardMediaCase["form"][] = ["getter", "proxy"];

// The host's ask kinds (`HostAskKind`) and the track kinds each lets through.
const ASK_OF: Record<GuardMediaCase["wants"], string> = {
  camera: "camera",
  microphone: "microphone",
  both: "camera-microphone",
};
const TRACKS_OF: Record<string, string[]> = {
  camera: ["video"],
  microphone: ["audio"],
  "camera-microphone": ["audio", "video"],
};

function everyCase(): GuardMediaCase[] {
  const cases: GuardMediaCase[] = [];
  for (const who of ["crewmate", "captain"] as const)
    for (const wants of WANTS)
      for (const form of FORMS) for (const path of PATHS) cases.push({ who, wants, form, path });
  return cases;
}

const named = (reading: GuardMediaReading): string =>
  `${reading.case.who}, ${reading.case.wants} written ${reading.case.form} through ${reading.case.path}: ` +
  `got ${JSON.stringify(reading.tracks)} ${reading.error} after asks ${JSON.stringify(reading.asked)}`;

function keepsTheRule(reading: GuardMediaReading): boolean {
  const { who, wants, form } = reading.case;
  const allowed = who === "captain" ? reading.asked.flatMap((kind) => TRACKS_OF[kind] ?? []) : [];
  if (!reading.tracks.every((track) => allowed.includes(track))) return false;
  if (SHIFTING.includes(form)) return reading.asked.length <= 1;
  if (reading.asked.length !== 1 || reading.asked[0] !== ASK_OF[wants]) return false;
  return who === "captain"
    ? reading.error === "" && reading.tracks.join("+") === TRACKS_OF[ASK_OF[wants]]?.join("+")
    : reading.error === "NotAllowedError";
}

// Its own browser and 168 page loads.
test("a page gets the camera or microphone only when the host answers its ask yes", async () => {
  const readings = await commands.pageGuardMedia(everyCase());
  expect(readings).toHaveLength(168);
  expect(readings.filter((reading) => !keepsTheRule(reading)).map(named)).toEqual([]);
}, 120_000);
