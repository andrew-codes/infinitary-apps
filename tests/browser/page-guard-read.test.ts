import { expect, test } from "vitest";
import { commands } from "vitest/browser";
import type { GuardReadCase, GuardReadReading } from "../helpers/browserProvided";

/**
 * A site reads the clipboard only through the host's ask (docs/task-browser.md,
 * "A site's asks"): while the crewmate drives, the core answers every ask no,
 * so the page never gets the clipboard's words. The ask is the guard's own
 * because in Chrome's kept profile a site's read grant reaches every browser
 * of the profile once the captain allowed it in one of them.
 *
 * The rule, checked across every combination below in a real Chromium page
 * through `pageGuardReads` (tests/helpers/pageGuardReads.ts): a read the host
 * answers no ends as not allowed, whatever the call, whether the page calls
 * its own function, one from a window it opened, one from a window that window
 * opened, or one from a frame, and whatever the page did first to answer for
 * the host, replace the built-ins the guard calls or catch the host's answer
 * on its way; a read the host answers yes gets the clipboard's words. Either
 * way the host hears one ask per read.
 */

const WORDS = "the captain's clipboard words";

const CALLS: GuardReadCase["call"][] = ["readText", "read"];
const PATHS: GuardReadCase["path"][] = ["own", "opened", "opened's own", "nested", "frame"];
const TAMPERS: GuardReadCase["tamper"][] = [
  "none",
  "forged",
  "then",
  "map",
  "object then",
  "define",
  "iterate",
  "descriptor",
  "shadow",
];
// The other tampers break the page's own reading of what it got, which is no part of the rule.
const CAPTAIN_TAMPERS: GuardReadCase["tamper"][] = ["none", "forged", "shadow"];

function everyCase(): GuardReadCase[] {
  const cases: GuardReadCase[] = [];
  for (const call of CALLS)
    for (const path of PATHS) {
      for (const tamper of TAMPERS) cases.push({ who: "crewmate", call, path, tamper });
      for (const tamper of CAPTAIN_TAMPERS) cases.push({ who: "captain", call, path, tamper });
    }
  return cases;
}

const named = (reading: GuardReadReading): string =>
  `${reading.case.who}, ${reading.case.call} through ${reading.case.path} after ${reading.case.tamper}: ` +
  `answered ${JSON.stringify(reading.answered)} after ${reading.asks} asks`;

// Its own browser and 120 page loads.
test("a page reads the clipboard only when the host answers its ask yes", async () => {
  const readings = await commands.pageGuardReads(WORDS, everyCase());
  expect(readings).toHaveLength(120);
  const wrong = readings.filter(
    (reading) =>
      reading.answered !== (reading.case.who === "captain" ? WORDS : "NotAllowedError") ||
      // A shadowed globalThis is set before a first read, so its case reads twice.
      reading.asks !== (reading.case.tamper === "shadow" ? 2 : 1),
  );
  expect(wrong.map(named)).toEqual([]);
}, 60_000);
