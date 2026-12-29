import { describe, expect, it } from "vitest";
import { type GraphicsCalls, readGraphicsBusy, readGraphicsTimes } from "./macGraphics";

// INF-17878's approved plan: "A Mac that does not answer shows no graphics figure, never 0". Apple
// documents none of the driver's values, and the system's calls end the process when handed a value
// of another type, so a macOS update that reshapes one must read as no answer (independent review of
// INF-17900). Fixture: the driver's entries as `ioreg` printed them on a Mac mini.
type Entry = Record<string, unknown>;

const chip = (): Entry => ({
  PerformanceStatistics: { "Device Utilization %": 21, "Renderer Utilization %": 20 },
});
const windowServer = (): Entry => ({
  AppUsage: [{ API: "Metal", accumulatedGPUTime: 803_802_990_375 }],
  IOUserClientCreator: "pid 199, WindowServer",
});
const idle = (): Entry => ({ AppUsage: [], IOUserClientCreator: "pid 228, runningboardd" });

const KINDS = { dictionary: 18, array: 19, number: 22, text: 7 };
function kindOf(value: unknown): number {
  if (typeof value === "string") return KINDS.text;
  if (typeof value === "number") return KINDS.number;
  return Array.isArray(value) ? KINDS.array : KINDS.dictionary;
}
/** Throws where the system's own call would end the process. */
function needs(value: unknown, kind: keyof typeof KINDS): void {
  if (kindOf(value) !== KINDS[kind]) throw new Error(`The process ends: not a ${kind}.`);
}

/** The system's calls over these entries, and how many entries and values the reader still holds. */
function system(statistics: Entry, connections: Entry[]) {
  const CHIP = 1;
  const ITERATOR = 2;
  const FIRST = 3;
  let at = 0;
  let held = 0;
  const calls: GraphicsCalls = {
    matching: (name) => name,
    service: () => {
      held += 1;
      return CHIP;
    },
    children: (_entry, _plane, iterator) => {
      held += 1;
      iterator[0] = ITERATOR;
      return 0;
    },
    next: () => {
      if (at >= connections.length) return 0;
      held += 1;
      return FIRST + at++;
    },
    valid: () => true,
    reset: () => {
      at = 0;
    },
    release: () => {
      held -= 1;
      return 0;
    },
    conforms: () => true,
    property: (entry, key) => {
      const value = (entry === CHIP ? statistics : connections[entry - FIRST])?.[String(key)];
      if (value === undefined) return null;
      held += 1;
      return value;
    },
    free: () => {
      held -= 1;
    },
    typeOf: kindOf,
    kinds: KINDS,
    inDictionary: (dictionary, key) => {
      needs(dictionary, "dictionary");
      return (dictionary as Entry)[String(key)] ?? null;
    },
    count: (array) => {
      needs(array, "array");
      return (array as unknown[]).length;
    },
    inArray: (array, index) => {
      needs(array, "array");
      return (array as unknown[])[index];
    },
    number: (number, _type, out) => {
      needs(number, "number");
      out[0] = number as number;
      return true;
    },
    text: (text, out) => {
      needs(text, "text");
      out.write(`${text}\0`);
      return true;
    },
    keys: {
      statistics: "PerformanceStatistics",
      busy: "Device Utilization %",
      usage: "AppUsage",
      time: "accumulatedGPUTime",
      creator: "IOUserClientCreator",
    },
  };
  return { calls, held: () => held };
}

describe("the graphics driver's values", () => {
  it("read as the chip's use and each program's time, 0 for a connection that has drawn nothing", () => {
    const { calls, held } = system(chip(), [windowServer(), idle(), windowServer()]);
    expect(readGraphicsBusy(calls)).toBe(0.21);
    const times = readGraphicsTimes(calls);
    expect([...(times?.keys() ?? [])]).toEqual([199, 228]);
    expect(times?.get(199)).toBeCloseTo(1_607_605.98075);
    expect(times?.get(228)).toBe(0);
    expect(held()).toBe(0);
  });

  it.each<[string, Entry]>([
    ["no statistics", {}],
    ["statistics that are text", { PerformanceStatistics: "21" }],
    ["statistics that are a list", { PerformanceStatistics: [21] }],
    ["statistics without the figure", { PerformanceStatistics: { "Renderer Utilization %": 20 } }],
    ["a figure that is text", { PerformanceStatistics: { "Device Utilization %": "21" } }],
  ])("are no answer, never 0, with %s", (_name, statistics) => {
    const { calls, held } = system(statistics, []);
    expect(readGraphicsBusy(calls)).toBeUndefined();
    expect(held()).toBe(0);
  });

  it.each<[string, Entry]>([
    ["no usage list", { AppUsage: undefined }],
    ["usage that is text", { AppUsage: "803802990375" }],
    ["usage that is one entry", { AppUsage: { accumulatedGPUTime: 803_802_990_375 } }],
    ["usage that lists numbers", { AppUsage: [803_802_990_375] }],
    ["usage without its time", { AppUsage: [{ API: "Metal" }] }],
    ["a time that is text", { AppUsage: [{ accumulatedGPUTime: "803802990375" }] }],
    ["no program", { IOUserClientCreator: undefined }],
    ["a program that is a number", { IOUserClientCreator: 199 }],
    ["a program written another way", { IOUserClientCreator: "WindowServer (199)" }],
  ])("are no answer, never 0, from a connection with %s", (_name, reshaped) => {
    const { calls, held } = system(chip(), [idle(), { ...windowServer(), ...reshaped }]);
    expect(readGraphicsTimes(calls)).toBeUndefined();
    expect(held()).toBe(0);
  });
});
