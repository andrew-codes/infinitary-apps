import { describe, expect, it } from "vitest";
import { readForCaller } from "./fixtures/read-recorder/helper.ts";
import { whileLoading } from "./fixtures/read-recorder/importer.ts";

// Intent: INF-17597. The ledger said tests/helpers/adherenceRule.ts read 411 files, because
// tests/input-adherence.test.ts calls it while loading, so a change to any of them ran every
// test importing that helper. The stacks here are Vitest's own.
const inThisTest = readForCaller();

const SELF = "tests/read-recorder.test.ts";
const HELPER = "tests/fixtures/read-recorder/helper.ts";

describe("who a read made while loading is credited to", () => {
  it("credits the test that called a helper as it loaded, not the helper", () => {
    expect(inThisTest.modules).toContain(HELPER);
    expect(inThisTest.loaders).toEqual([SELF]);
  });

  it("credits the module being evaluated and the modules that loaded it, not the helper", () => {
    expect(whileLoading.modules).toContain(HELPER);
    expect(whileLoading.loaders).toEqual([
      "tests/fixtures/read-recorder/loaded.ts",
      "tests/fixtures/read-recorder/importer.ts",
      SELF,
    ]);
  });
});
