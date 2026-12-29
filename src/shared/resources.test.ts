import { describe, expect, it } from "vitest";
import { inLanguage } from "./i18n/current";
import { macBookResourcesView } from "./macBookResourceReading";
import { panelComputerResources, taskResourceWords, validMemoryUsedBytes } from "./resources";

describe("panelComputerResources", () => {
  it("gives a panel installed memory, the figure and pressure, and no raw counts", () => {
    const projected = panelComputerResources(macBookResourcesView);
    const fresh = projected.computers[0]?.reading;
    expect(fresh).toEqual({
      status: "fresh",
      ageMs: 40,
      memoryUsedBytes: 16_436_215_808,
      observation: {
        status: "sampled",
        epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
        sequence: 1,
        sampleMs: 250,
        cpu: { logicalCpus: 10, idleFraction: 0.4 },
        memory: { totalBytes: 25_769_803_776, memoryPressure: "normal" },
      },
    });
    expect(projected.computers[1]?.reading).toEqual({ status: "unknown", reason: "stale" });
  });

  it("omits the figure when the reading has none, rather than reporting zero", () => {
    const first = macBookResourcesView.computers[0];
    if (first?.reading.status !== "fresh") throw new Error("fixture");
    const { memoryUsedBytes: _dropped, ...reading } = first.reading;
    const projected = panelComputerResources({
      computers: [{ ...first, reading }],
    });
    const fresh = projected.computers[0]?.reading;
    expect(fresh?.status).toBe("fresh");
    expect(fresh && "memoryUsedBytes" in fresh).toBe(false);
  });
});

describe("validMemoryUsedBytes", () => {
  it("accepts a figure up to installed memory and refuses one past it", () => {
    expect(validMemoryUsedBytes(100, undefined)).toBe(true);
    expect(validMemoryUsedBytes(100, 100)).toBe(true);
    expect(validMemoryUsedBytes(100, 101)).toBe(false);
  });
});

// INF-1621: the real new Use row exposed "1 processes"; numeric readouts keep singular units singular.
describe("task resource words", () => {
  it("renders one process and processor distinctly from plural counts", () => {
    const residentBytes = 48_807_936;
    expect(taskResourceWords({ cpuCores: 1, residentBytes, processCount: 1 })).toMatch(
      /^1\.00 processor · .* · 1 process$/,
    );
    expect(taskResourceWords({ cpuCores: 0, residentBytes, processCount: 2 })).toMatch(
      /^0\.00 processors · .* · 2 processes$/,
    );
  });

  // Intent (INF-17525): "the values under a task record's Load and Cost labels
  // read in the window's language from the catalog". The large share
  // is the Mac mini reading src/core/placed/resourcePressure.test.ts holds.
  it("words a share in the window's language, with its own decimals and plural forms", () => {
    const large = { cpuCores: 1.62, residentBytes: 41_613_053_133, processCount: 977 };
    const small = { residentBytes: 46_137_344, processCount: 1 };
    const words = (tag: string) =>
      inLanguage(tag, () => [taskResourceWords(large), taskResourceWords(small)]);
    expect(words("en")).toEqual([
      "1.62 processors · 38.76 GB resident · 977 processes",
      "Processor use unavailable · 44.0 MB resident · 1 process",
    ]);
    expect(words("de")).toEqual([
      "1,62 Prozessoren · 38,76 GB im Speicher · 977 Prozesse",
      "Prozessorauslastung nicht verfügbar · 44,0 MB im Speicher · 1 Prozess",
    ]);
    expect(words("ru")).toEqual([
      "1,62 процессора · 38,76\u00a0ГБ в памяти · 977 процессов",
      "Нагрузка на процессор недоступна · 44,0\u00a0МБ в памяти · 1 процесс",
    ]);
  });
});
