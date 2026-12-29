import { readdirSync } from "node:fs";
import { join } from "node:path";
import { HERE_IN, PLACE_SAID } from "@shared/deviceNames";
import { inLanguage } from "@shared/i18n/current";
import { wordSaid } from "@shared/i18n/said";
import { describe, expect, it, vi } from "vitest";
import { waitMoveLine } from "./waitingMoves";
import { GIB, MINUTE, OTHER, waitingWorld } from "./waitingMovesTestKit";

/**
 * INF-16603's plan, part 3 (the captain's answer: "Yes, at its next safe
 * pause, unless you named or kept its computer"), by example; every
 * combination of the rule is `waitingMoves.bounded.test.ts`'s.
 */
const NOW = Date.parse("2026-12-22T10:00:00Z");
const waited = (minutes: number) => NOW - minutes * MINUTE;

describe("the room a move takes where it goes", () => {
  it("counts a move on its way and one that landed until its run joins that line, and sends the next only once the line empties", async () => {
    const w = waitingWorld({ start: NOW });
    const big = { cpu: 5, memoryBytes: 4 * GIB };
    const first = { taskId: "ledger", demand: big, joined: waited(90) };
    w.waits(first);
    w.waits({ taskId: "meter", demand: big, joined: waited(60) });
    // Room for 8.96 processors: one run of 5, never two.
    await w.look();
    expect(w.asked.map((move) => [move.taskId, move.to, move.minutes])).toEqual([
      ["ledger", OTHER, 90],
    ]);
    w.clock.now += MINUTE;
    await w.look();
    expect(w.asked).toHaveLength(1);
    w.lands("ledger");
    w.clock.now += MINUTE;
    await w.look();
    expect(w.asked).toHaveLength(1);
    // Its run waits there, then ends.
    w.waits(first, OTHER);
    w.clock.now += MINUTE;
    await w.look();
    expect(w.asked).toHaveLength(1);
    w.lines.set(OTHER, []);
    w.clock.now += 10 * MINUTE;
    await w.look();
    expect(w.asked.map((move) => move.taskId)).toEqual(["ledger", "meter"]);
  });
});

describe("a task the captain placed", () => {
  it("is never moved for a wait off a computer the captain moved it to", async () => {
    const w = waitingWorld({ start: waited(120) });
    const row = { taskId: "ledger", demand: { cpu: 2, memoryBytes: GIB }, joined: waited(40) };
    w.waits(row, OTHER);
    w.lands("ledger", {
      from: OTHER,
      to: "this-mac",
      by: "captain",
      at: waited(120),
      phase: "moving",
    });
    w.lines.set(OTHER, []);
    w.waits(row);
    w.clock.now = NOW;
    await w.look();
    expect(w.asked).toEqual([]);
    expect(w.sweep.movesItself("ledger")).toBe(false);
  });

  it("stays where it is once a move for a wait is cancelled", async () => {
    const w = waitingWorld({ start: NOW });
    const row = { taskId: "ledger", demand: { cpu: 2, memoryBytes: GIB }, joined: waited(40) };
    w.waits(row);
    await w.look();
    expect(w.asked).toHaveLength(1);
    w.tasks.placement.setComputerMove("ledger", null, undefined, undefined, true);
    w.waits(row);
    w.clock.now += 60 * MINUTE;
    await w.look();
    expect(w.asked).toHaveLength(1);
  });
});

/**
 * The plan replaced the line's move card only for the moves the app makes, so
 * a task it could not settle is still offered there; the review of that change
 * found such tasks left out.
 */
describe("what the line's card then offers", () => {
  const row = { taskId: "ledger", demand: { cpu: 2, memoryBytes: GIB }, joined: waited(40) };

  it.each([
    ["the answer was unsure", { choose: async () => "unsure" as const }, false],
    ["no move check passed", { moveDestinations: async () => [] }, false],
    [
      "the ask was refused",
      { move: async () => ({ ok: false, text: "Its disk is full." }) },
      false,
    ],
    ["the answer kept it", { choose: async () => "stays" as const }, true],
  ])("leaves a task to the app only when that settles it: %s", async (_why, overrides, itself) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const w = waitingWorld({ start: NOW, overrides });
    w.waits(row);
    expect(w.sweep.movesItself("ledger")).toBe(true);
    await w.look();
    expect(w.sweep.movesItself("ledger")).toBe(itself);
    warn.mockRestore();
  });
});

/**
 * docs/heavy-runs.md, "Waiting work that moves": a moving task's turn is over
 * and its run is out of the line, so nothing else may be asking for readings,
 * and the landing asks for the one it needs.
 */
it("asks an idle computer for a reading before a move lands there", async () => {
  const w = waitingWorld({
    start: NOW,
    overrides: {
      readNext: async (id) => {
        w.unread.delete(id);
      },
    },
  });
  w.waits({ taskId: "ledger", demand: { cpu: 2, memoryBytes: GIB }, joined: waited(40) });
  w.unread.add(OTHER);
  const record = w.tasks.get("ledger");
  if (!record) throw new Error("The task is gone");
  expect(await w.sweep.landing(record, { to: OTHER, waited: 40 })).toBeUndefined();
  expect(w.unread.has(OTHER)).toBe(false);
});

// docs/heavy-runs.md: what the line reads costs in proportion to the tasks in it (INF-17248).
it("reads the lines once a look while every waiting task was already answered", async () => {
  let reads = 0;
  const w = waitingWorld({ start: NOW, overrides: { choose: async () => "stays" } });
  for (let index = 0; index < 20; index++)
    w.waits({
      taskId: `meter-${index}`,
      demand: { cpu: 2, memoryBytes: GIB },
      joined: waited(40),
    });
  w.onSnapshot(() => {
    reads += 1;
  });
  await w.look();
  reads = 0;
  w.clock.now += MINUTE;
  await w.look();
  expect(reads).toBe(1);
});

describe("the line in Activity", () => {
  const languages = readdirSync(join(__dirname, "../../shared/i18n/messages"), {
    withFileTypes: true,
  })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

  it.each(languages)("names the wait and both computers in %s", (language) => {
    const here = (HERE_IN[language] ?? []).map((form) =>
      typeof form === "string" ? form : form[0],
    );
    for (const when of ["asked", "moved"] as const) {
      const { said } = waitMoveLine(47, PLACE_SAID.this, "MacBook Pro", when);
      const words = inLanguage(language, () => wordSaid(said));
      expect(words).toContain("47");
      expect(words).toContain("MacBook Pro");
      expect(here.some((form) => words?.includes(form))).toBe(true);
    }
  });

  it("reads as one plain sentence in English", () => {
    expect(waitMoveLine(47, "Mac mini", "MacBook Pro", "asked").text).toBe(
      "Moves from Mac mini to MacBook Pro at its turn's end: its heavy run has waited 47 minutes in line on Mac mini.",
    );
    expect(waitMoveLine(47, "Mac mini", "MacBook Pro", "moved").text).toBe(
      "Moved from Mac mini to MacBook Pro: its heavy run had waited 47 minutes in line on Mac mini.",
    );
  });
});
