import { describe, expect, it } from "vitest";
import {
  directionQuote,
  type PlacementSnapshot,
  placementCandidateLines,
  placementHoursWait,
} from "./placement";

/**
 * A saved placement keeps its rejection and the core reach reading, so
 * its words distinguish connecting from out of reach (INF-49; INF-416 L).
 */
describe("a candidate's saved verdict", () => {
  const candidate = (over: Record<string, unknown>) => ({
    computerId: "mini",
    name: "Mac mini",
    physicalComputerId: null,
    rejections: ["out-of-reach"],
    missingTools: [],
    reading: { status: "unknown", reason: "out-of-reach" },
    factsAgeMs: null,
    capacity: null,
    reserved: { cpu: 0, memoryBytes: 0 },
    remaining: null,
    model: null,
    preferenceRank: null,
    ...over,
  });
  const lines = (over: Record<string, unknown>) =>
    placementCandidateLines({
      computerId: "other",
      candidateCount: 1,
      candidates: [candidate(over)],
    } as unknown as PlacementSnapshot);

  it("says connecting for a computer whose connection was being made, and out of reach otherwise", () => {
    expect(lines({ reach: "connecting" })[0]).toContain("Mac mini: connecting.");
    expect(lines({})[0]).toContain("Mac mini: out of reach.");
  });

  // docs/devices.md, "Restarting": a placement's wait names a restart as one.
  it("says restarting for a computer whose restart the home followed, and updating for an update", () => {
    expect(lines({ updating: true, restarting: true })[0]).toContain("Mac mini: restarting.");
    expect(lines({ updating: true })[0]).toContain("Mac mini: updating.");
  });
});

/** INF-1870: the record explains locality without inventing it on older snapshots. */
describe("a basis-influenced placement explanation", () => {
  it("uses the recorded basis only, and leaves historical explanations unchanged", async () => {
    const { placementReason } = await import("./placement");
    const old = { computerId: "mini", computerName: "Mac mini" };
    expect(placementReason(old)).toBe(
      "Automatic chose Mac mini: it can run this project and had room to start.",
    );
    expect(
      placementReason({
        ...old,
        basis: { taskId: "plan", taskKey: "INF-1870", computerId: "mini" },
      }),
    ).toBe(
      `${placementReason(old)} This kept the task beside its basis, INF-1870, without changing model preference.`,
    );
  });
});

/**
 * INF-14679's review: the direction behind this work runs to a paragraph, and
 * a Devices row, a wait or an Activity line that quoted it whole was crowded.
 */
describe("a standing direction as a line quotes it", () => {
  it("quotes a short one whole, less its closing full stop", () => {
    expect(directionQuote("Use the Mac mini\n only after 6 PM.")).toBe(
      "Use the Mac mini only after 6 PM",
    );
  });

  it("quotes a long one by its opening, cut after a whole word", () => {
    const direction =
      "Coding tasks run on the Mac mini first, since it stays awake and has the most memory, and wait for it while it is busy. Between 2 and 8 in the morning, local time, coding tasks may also run on the MacBook, so nothing waits overnight; outside those hours no new coding task goes to the MacBook.";
    expect(directionQuote(direction)).toBe(
      "Coding tasks run on the Mac mini first, since it stays awake and has the most memory, and wait for it while it is busy. Between 2 and 8 in the morning, local…",
    );
  });

  it("cuts a long one in a language without spaces at the same length", () => {
    const sentence = "这台电脑只在凌晨两点到八点之间承担新的编码任务，";
    const quoted = directionQuote(sentence.repeat(8));
    expect(quoted).toHaveLength(160);
    expect(quoted.endsWith("…")).toBe(true);
  });
});

// Intent: INF-16685's review: a wait for hours that open days away, such as
// weekday hours seen on a Saturday, names the day, so it never reads as today.
describe("the wait for a computer's hours", () => {
  // Review finding wait-names-no-day: an opening on a later date names its weekday.
  // Local dates, as the weekday is read in the placing process's own zone.
  const saturdayNoon = new Date(2026, 11, 26, 12).getTime();

  it("names the weekday of an opening days away", () => {
    const { words } = placementHoursWait(
      "Mac mini",
      new Date(2026, 11, 28, 9).getTime(),
      saturdayNoon,
    );
    expect(words).toMatch(
      /^Waiting for the hours Mac mini takes work the app sends it, which next open on Monday at /,
    );
  });

  it("names the weekday of an opening tomorrow, under a day away", () => {
    const { words } = placementHoursWait(
      "Mac mini",
      new Date(2026, 11, 27, 9).getTime(),
      saturdayNoon,
    );
    expect(words).toMatch(/which next open on Sunday at /);
  });

  it("names only the time of an opening later today", () => {
    const { words } = placementHoursWait(
      "Mac mini",
      new Date(2026, 11, 26, 15).getTime(),
      saturdayNoon,
    );
    expect(words).toMatch(/which next open at /);
    expect(words).not.toMatch(/Monday|Saturday|Sunday/);
  });
});
