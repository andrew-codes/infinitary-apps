import { expect, it } from "vitest";
import { ROWS_READ_EVERY_MS, rowPlace } from "./outsidePlaces";

const DUE = { kinds: [{ label: "google-data", until: 0, note: "deleted" }], legacy: [] };

/** A place of rows whose writer answers what `answers` holds next, and counts its reads. */
function place(everyMs: number | undefined, answers: (ReadonlySet<string> | undefined)[]) {
  const world = { now: 1_000, reads: 0 };
  const rows = rowPlace({
    now: () => world.now,
    ...(everyMs === undefined ? {} : { everyMs }),
    rewrite: () => {
      world.reads += 1;
      return answers.shift();
    },
  });
  return { world, rows };
}

/**
 * INF-18841: "the 30-day clean-up and Delete Google content and Delete X
 * content work from that list". A place whose rows are dear to read waits
 * between two sweeps, and never keeps a delete waiting.
 */
it("reads dear rows again only once their time has passed", async () => {
  const { world, rows } = place(ROWS_READ_EVERY_MS, [new Set(), new Set()]);
  await rows.sweep(DUE);
  world.now += ROWS_READ_EVERY_MS - 1;
  await rows.sweep(DUE);
  expect(world.reads).toBe(1);
  world.now += 1;
  await rows.sweep(DUE);
  expect(world.reads).toBe(2);
});

it("reads rows it could not read yet at the very next sweep", async () => {
  const { world, rows } = place(ROWS_READ_EVERY_MS, [undefined, new Set()]);
  await rows.sweep(DUE);
  await rows.sweep(DUE);
  await rows.sweep(DUE);
  expect(world.reads).toBe(2);
});

it("reads rows a fault left at the very next sweep", async () => {
  const world = { reads: 0 };
  const rows = rowPlace({
    now: () => 1_000,
    everyMs: ROWS_READ_EVERY_MS,
    rewrite: () => {
      world.reads += 1;
      if (world.reads === 1) throw new Error("the disk is full");
      return new Set();
    },
  });
  await expect(rows.sweep(DUE)).rejects.toThrow("the disk is full");
  await rows.sweep(DUE);
  await rows.sweep(DUE);
  expect(world.reads).toBe(2);
});

it("deletes at once, whatever the last sweep read, and answers whose words changed", async () => {
  const { world, rows } = place(ROWS_READ_EVERY_MS, [new Set(), new Set(["t-1"]), undefined]);
  await rows.sweep(DUE);
  expect(await rows.delete(DUE, true)).toEqual(new Set(["t-1"]));
  expect(await rows.delete(DUE, true)).toEqual(new Set());
  expect(world.reads).toBe(3);
});
