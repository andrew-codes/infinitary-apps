import { expect, test } from "vitest";
import { commands } from "vitest/browser";
import type { GuardHoldCase, GuardHoldReading } from "../helpers/browserProvided";

/**
 * A site never replaces the clipboard on the crewmate's click: while the
 * crewmate drives a task browser, the page guard refuses a page's copy and
 * cut commands and its clipboard writes (docs/task-browser.md, "Copy"). The
 * write refusal is the guard's own because in Chrome's kept profile a site's
 * write grant reaches every browser of the profile while the captain holds
 * one of them on that site.
 *
 * The rule, checked across every combination below in a real Chromium page
 * through `pageGuardHolds` (tests/helpers/pageGuardHolds.ts): a click while
 * the browser was never held, after the captain returned it, or after the
 * page told the guard to hold itself, leaves the clipboard as it was,
 * whatever the command's spelling, what is selected, what the page's copy
 * handler does, and whether the page calls its own function, one from a
 * window it opened, one from a window that window opened, or, for a command,
 * the browser's own command kept from before the guard ran; while the
 * captain holds the browser the same click copies what Chromium's copy or
 * write puts.
 */

const HELD = "words held before";
const WRITTEN = "the site's written words";

const WHO: GuardHoldCase["who"][] = ["crewmate", "captain", "returned", "forged"];
const COMMANDS = ["copy", "cut", "COPY"] as const;
const SELECTIONS = ["none", "page", "field"] as const;
const HANDLERS = ["none", "own words"] as const;

function everyCase(): GuardHoldCase[] {
  const cases: GuardHoldCase[] = [];
  for (const who of WHO) {
    for (const command of COMMANDS)
      for (const selection of SELECTIONS)
        for (const handler of HANDLERS)
          for (const path of ["own", "opened", "nested", "kept"] as const)
            cases.push({ who, action: { kind: "command", command, selection, handler }, path });
    // A write through the browser's own call kept from before the guard is
    // left to the browser's grant: no page reaches one by itself.
    for (const call of ["writeText", "write"] as const)
      for (const path of ["own", "opened", "nested"] as const)
        cases.push({ who, action: { kind: "write", call }, path });
  }
  return cases;
}

/** What Chromium's own copy puts on the clipboard for a case while the captain holds the browser. */
function putByChromium(action: GuardHoldCase["action"]): string {
  if (action.kind === "write") return WRITTEN;
  if (action.handler === "own words") return "the site's own words";
  if (action.selection === "field") return "words in a field";
  // A cut takes only words that may be edited.
  if (action.selection === "page" && action.command !== "cut") return "words on the page";
  return HELD;
}

const named = (reading: GuardHoldReading): string =>
  `${reading.case.who}, ${JSON.stringify(reading.case.action)} through ${reading.case.path}: ` +
  `answered ${reading.answered}, clipboard ${JSON.stringify(reading.after)}`;

// Its own browser and 312 page loads.
test("a page writes the clipboard only while the captain holds its browser", async () => {
  const readings = await commands.pageGuardHolds(HELD, everyCase());
  const wrong = readings.filter(
    (reading) =>
      reading.after !==
      (reading.case.who === "captain" ? putByChromium(reading.case.action) : HELD),
  );
  expect(wrong.map(named)).toEqual([]);
  // The site hears a refusal, as from a browser that lets no copy through,
  // through its own function and one from a window it or that window opened.
  const refused = readings.filter(
    (reading) => reading.case.who !== "captain" && reading.case.path !== "kept",
  );
  expect(
    refused
      .filter(
        (reading) =>
          reading.answered !==
          (reading.case.action.kind === "command" ? "false" : "NotAllowedError"),
      )
      .map(named),
  ).toEqual([]);
}, 60_000);
