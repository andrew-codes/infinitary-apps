import { readdirSync } from "node:fs";
import { join } from "node:path";
import { HERE, HERE_IN, hereAs } from "@shared/deviceNames";
import { inLanguage } from "@shared/i18n/current";
import { wordSaid } from "@shared/i18n/said";
import {
  type PlacementWait,
  placementDirectedHoldWait,
  placementHoursWait,
  placementPickedWait,
} from "@shared/placement";
import { describe, expect, it } from "vitest";
import { pickWorld } from "../../../tests/helpers/automaticPlacementWorld";

/**
 * INF-16954, and INF-16685 for the hours a computer takes work: a task's
 * wait that names the first mate's own computer says this computer, in
 * lowercase mid-sentence and in the reader's language, never the English "This computer" a placement row is called.
 */
const DIRECTION = "Leave this computer alone while I am using it.";

/** Noon on Thursday, December 24, 2026 on this computer, whose own days name an opening. */
const THURSDAY = new Date(2026, 11, 24, 12).getTime();

describe("a wait for this computer", () => {
  it("names it as this computer when a direction holds the task off it", async () => {
    const w = pickWorld({
      allowed: () => true,
      pick: async () => ({
        pick: { computerId: null, mode: "hold" },
        depends: { notNow: true, someone: true },
        direction: DIRECTION,
      }),
    });
    try {
      expect(await w.start(w.task("held", "Fix the ledger footer"))).toMatchObject({
        wait: {
          kind: "other",
          words:
            "Waiting until your standing direction lets this computer take it: “Leave this computer alone while I am using it”. Existing work stays where it started.",
        },
      });
    } finally {
      w.dispose();
    }
  });

  it("names it as this computer when the decision model picked it and it has no room", async () => {
    let mode: "start" | "wait" = "start";
    const w = pickWorld({
      allowed: () => true,
      pick: async () => ({ computerId: null, mode }),
    });
    try {
      for (const id of ["one", "two", "three"])
        expect(await w.start(w.task(id, `Preparing ${id}`))).toMatchObject({ computerId: null });
      mode = "wait";
      expect(await w.start(w.task("waits", "Fix the ledger footer"))).toMatchObject({
        wait: {
          kind: "room",
          words:
            "Waiting for room on this computer: the decision model picked it, reading your standing directions. Existing work stays where it started.",
        },
      });
    } finally {
      w.dispose();
    }
  });

  const waits: readonly [string, PlacementWait][] = [
    ["held by the directions", placementDirectedHoldWait(null)],
    ["held by a direction", placementDirectedHoldWait(null, DIRECTION)],
    ["picked, without room", placementPickedWait(null, false)],
    ["picked by a direction, without room", placementPickedWait(null, false, DIRECTION)],
    [
      "outside its hours until later today",
      placementHoursWait(null, THURSDAY + 3_600_000, THURSDAY),
    ],
    ...[1, 2, 3, 4, 5, 6, 7].map((days): [string, PlacementWait] => [
      `outside its hours until ${days} days on`,
      placementHoursWait(null, new Date(2026, 11, 24 + days, 9).getTime(), THURSDAY),
    ]),
  ];

  it("says this computer in each catalog language's own words", () => {
    const languages = readdirSync(join(import.meta.dirname, "../../shared/i18n/messages"));
    for (const language of languages) {
      const forms = (HERE_IN[language] ?? []).map((form) =>
        typeof form === "string" ? form : form[0],
      );
      for (const [what, wait] of waits) {
        const worded = inLanguage(language, () => (wait.said ? wordSaid(wait.said) : undefined));
        expect(worded, `${language}, ${what}`).toBeDefined();
        expect(worded, `${language}, ${what}`).not.toContain(HERE.This);
        expect(
          forms.some((form) => worded?.includes(form)),
          `${language}, ${what}: ${worded}`,
        ).toBe(true);
      }
    }
  });

  it("says when this computer's hours open, naming the weekday of an opening on another date", () => {
    expect(placementHoursWait(null, new Date(2026, 11, 24, 15).getTime(), THURSDAY).words).toMatch(
      /^Waiting for the hours this computer takes work the app sends it, which next open at 3:00/,
    );
    expect(placementHoursWait(null, new Date(2026, 11, 28, 9).getTime(), THURSDAY).words).toMatch(
      /^Waiting for the hours this computer takes work the app sends it, which next open on Monday at 9:00/,
    );
  });

  it("reads in German with diesem Computer, which another computer's window names", () => {
    const held = placementDirectedHoldWait(null);
    const german = inLanguage("de", () => (held.said ? wordSaid(held.said) : undefined));
    expect(german).toBe(
      "Wartet, bis deine dauerhaften Vorgaben diesem Computer die Aufgabe erlauben. Bestehende Arbeit bleibt, wo sie begonnen hat.",
    );
    expect(hereAs(german ?? "", "Mac mini")).toBe(
      "Wartet, bis deine dauerhaften Vorgaben Mac mini die Aufgabe erlauben. Bestehende Arbeit bleibt, wo sie begonnen hat.",
    );
  });
});
