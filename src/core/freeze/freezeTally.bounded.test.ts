import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { freezeWake } from "./freezeRecorder";
import {
  type FreezeLocation,
  FreezeTally,
  SUMMARY_LOCATIONS_MAX,
  TALLY_SOURCE,
  type VersionSummary,
  type VersionTally,
} from "./freezeTally";

// INF-17426 read one saved freeze report of 13.46 million characters, with 6,500 locations.
// INF-17439's ask: the report "keeps a bounded number of call locations, and the freeze tally is
// saved without building one text of the whole file each time". Rules, from those words,
// docs/freeze-recorder.md and INF-3044's ask that a summary "cover all" of a version's freezes:
//
// 1. A saved tally reads back as exactly what it held.
// 2. A summary's listed locations and the totals of the ones it leaves out add up to the
//    version's stalls, and no location left out has more time than a listed one.

/**
 * Put before the tally thread's own code: keeps the length of the longest
 * text the thread makes whole or hands to a file.
 */
const WATCH_TEXTS = `{
  const fs = require("node:fs");
  const { longest } = require("node:worker_threads").workerData;
  const saw = (text) => {
    if (text?.length > longest[0]) longest[0] = text.length;
    return text;
  };
  const { join } = Array.prototype;
  const { stringify } = JSON;
  Array.prototype.join = function (by) { return saw(join.call(this, by)); };
  JSON.stringify = (...given) => saw(stringify(...given));
  for (const name of ["writeFileSync", "writeSync", "appendFileSync"]) {
    const write = fs[name];
    fs[name] = (file, text, ...rest) => write(file, saw(text), ...rest);
  }
  const { writevSync } = fs;
  fs.writevSync = (file, texts, ...rest) => { texts.forEach(saw); return writevSync(file, texts, ...rest); };
}\n`;

const AT = "2026-12-24T09:30:00.000Z";
const NEXT = "0.8.21-alpha.258";

function locationOf(place: number, stallMs: number, depth: number): FreezeLocation {
  return {
    frames: Array.from({ length: depth }, (_, frame) => ({
      name: `presentationRefresh${frame}`,
      file: "file:///Applications/out/main/index.js",
      line: 40_000 + frame,
      column: place,
    })),
    stalls: 1 + (place % 3),
    stallMs,
    cpuMs: Math.floor(stallMs / 2),
    gcMs: 0,
    longestMs: stallMs,
    firstAt: AT,
    lastAt: AT,
    waited: 0,
    late: 0,
  };
}

const sumOf = (locations: FreezeLocation[], name: "stalls" | "stallMs" | "cpuMs") =>
  locations.reduce((sum, location) => sum + location[name], 0);

function versionOf(version: string, locations: FreezeLocation[]): VersionTally {
  return {
    version,
    runs: 1,
    runningMs: 60_000,
    stalls: sumOf(locations, "stalls"),
    stallMs: sumOf(locations, "stallMs"),
    cpuMs: sumOf(locations, "cpuMs"),
    interrupted: 1,
    locations,
    example: { incidentId: `fz-${version}`, status: "interrupted", at: AT },
  };
}

/** A tally file as an earlier app version left it: one line of JSON. */
function savedTally(versions: VersionTally[]): string {
  const path = join(scratchDir("infinitary-freeze-tally-bounded-"), "freeze-tally.json");
  writeFileSync(path, JSON.stringify({ versions }));
  return path;
}

async function summariesOf(path: string): Promise<VersionSummary[]> {
  const next = new FreezeTally(path, NEXT);
  try {
    return await next.takeEarlier();
  } finally {
    await next.stop();
  }
}

describe("a tally with thousands of locations", () => {
  const manyLocations = () =>
    Array.from({ length: 6_500 }, (_, place) => locationOf(place, 50 + ((place * 37) % 6_500), 20));

  it("saves a report of its 200 locations with the most time, under a million characters", async () => {
    const locations = manyLocations();
    // The size INF-17426 read: about 2,070 characters a location.
    expect(JSON.stringify(locations).length).toBeGreaterThan(13_000_000);
    const [summary] = await summariesOf(savedTally([versionOf("0.8.21-alpha.257", locations)]));
    if (!summary) throw new Error("no summary");
    expect(summary.locations).toHaveLength(200);
    expect(summary.otherLocations?.locations).toBe(6_300);
    const report = JSON.stringify(freezeWake(summary, { id: "infinitary", name: "infinitary" }));
    expect(report.length).toBeLessThan(1_000_000);
  });

  it("is written with no text longer than one location", async () => {
    const locations = manyLocations();
    const path = savedTally([versionOf(NEXT, locations)]);
    const longestSeen = new Int32Array(new SharedArrayBuffer(4));
    const thread = new Worker(WATCH_TEXTS + TALLY_SOURCE, {
      eval: true,
      workerData: {
        path,
        current: NEXT,
        stopped: new Int32Array(new SharedArrayBuffer(4)),
        longest: longestSeen,
      },
    });
    const ended = once(thread, "exit");
    thread.postMessage({ ran: 60_000 });
    thread.postMessage({ stop: true });
    await ended;
    const saved = JSON.parse(readFileSync(path, "utf8"));
    expect(saved.versions[0].runningMs).toBe(120_000);
    const longest = Math.max(...locations.map((location) => JSON.stringify(location).length));
    expect(longestSeen[0]).toBeGreaterThan(0);
    // The location, the comma before it and its newline.
    expect(longestSeen[0]).toBeLessThanOrEqual(longest + 2);
  });
});

// Bounded check: every tally of one to three versions with zero to two locations each.
it("reads back a saved tally as exactly what it held", async () => {
  const names = ['say "}]},"', "line\nbreak\u2028", "жду"];
  const shapes: number[][] = [];
  for (let first = 0; first <= 2; first += 1) {
    shapes.push([first]);
    for (let second = 0; second <= 2; second += 1) {
      shapes.push([first, second]);
      for (let third = 0; third <= 2; third += 1) shapes.push([first, second, third]);
    }
  }
  expect(shapes).toHaveLength(39);
  for (const shape of shapes) {
    const versions = shape.map((count, place) => {
      const locations = Array.from({ length: count }, (_, index) => {
        // Its second location has no frames, as a stall with none captured does.
        const location = locationOf(index, 80 + index, index === 0 ? 2 : 0);
        for (const frame of location.frames) frame.name = names[place] ?? "";
        return location;
      });
      return versionOf(place === 0 ? NEXT : `0.8.21-alpha.${place}`, locations);
    });
    const path = savedTally(versions);
    const tally = new FreezeTally(path, NEXT);
    tally.ran(1_000);
    await tally.stop();
    const [current, ...earlier] = versions;
    expect(JSON.parse(readFileSync(path, "utf8")), shape.join(", ")).toEqual({
      versions: [{ ...current, runningMs: 61_000 }, ...earlier],
    });
  }
});

// Bounded check: every number of locations from none to twice the bound, in one tally.
it("lists the locations with the most time and accounts for every other", async () => {
  const versions = Array.from({ length: 2 * SUMMARY_LOCATIONS_MAX + 1 }, (_, count) =>
    versionOf(
      `0.8.20-alpha.${count}`,
      // Out of order, with ties.
      Array.from({ length: count }, (_, place) => locationOf(place, 50 + ((place * 37) % 150), 1)),
    ),
  );
  const summaries = await summariesOf(savedTally(versions));
  expect(summaries).toHaveLength(versions.length);
  for (const [count, { locations, otherLocations, ...summary }] of summaries.entries()) {
    const held = versions[count]?.locations ?? [];
    const listed = Math.min(count, SUMMARY_LOCATIONS_MAX);
    const most = held.map((location) => location.stallMs).sort((a, b) => b - a);
    expect(
      locations.map((location) => location.stallMs),
      `${count} locations`,
    ).toEqual(most.slice(0, listed));
    expect(otherLocations !== undefined, `${count} locations`).toBe(count > listed);
    expect(locations.length + (otherLocations?.locations ?? 0)).toBe(count);
    for (const name of ["stalls", "stallMs", "cpuMs"] as const)
      expect(sumOf(locations, name) + (otherLocations?.[name] ?? 0), `${count}, ${name}`).toBe(
        summary[name],
      );
  }
});
