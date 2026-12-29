import { describe, expect, it } from "vitest";
import real from "../../tests/fixtures/batches/batch-checks-3211.json";
import { checkKinds, namedCheck, redChecks, shortCheckNames } from "./checkNames";

// Intent: the approved plan for the captain's ask about a held batch's wall of 63 check names:
// the failed checks by a short name, the rest by kind with counts. The names are that batch's own.
describe("the names of a held batch's checks", () => {
  const all = [...real.failed, ...real.cancelled];
  const short = shortCheckNames(all);

  it("says each check by what tells it apart", () => {
    expect(real.failed.map((name) => short.get(name))).toEqual([
      "Code checks and build (Linux)",
      "Batch stopped because the code checks failed",
    ]);
  });

  it("groups 61 cancelled checks into 15 kinds, the largest first", () => {
    const kinds = checkKinds(real.cancelled, short);
    expect(kinds).toHaveLength(15);
    expect(kinds.reduce((sum, kind) => sum + kind.members.length, 0)).toBe(61);
    const sizes = kinds.map((kind) => kind.members.length);
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
    const journeys = kinds.find((kind) =>
      kind.members.some((it) => it.label === "Mac; group 2/13"),
    );
    expect(journeys?.kind).toBe("Desktop journeys");
    // In the order a person counts, not the order letters sort.
    const mac = journeys?.members.filter((it) => it.label.startsWith("Mac; group"));
    expect(mac?.map((it) => it.label)).toEqual(
      Array.from({ length: 13 }, (_, at) => `Mac; group ${at + 1}/13`),
    );
  });

  it("names the check that failed first, and how many came after it", () => {
    expect(namedCheck(redChecks(all, real.cancelled, real.failed[0]))).toEqual({
      check: "Code checks and build (Linux)",
      whole: real.failed[0],
      more: 1,
    });
  });

  it("gives a list of five names a row each, whatever their brackets", () => {
    const five = [1, 2, 3, 4, 5].map((at) => `Unit tests (Linux; group ${at}/6)`);
    expect(checkKinds(five).map((kind) => kind.kind)).toEqual(five);
    expect(checkKinds([...five, "Unit tests (Linux; group 6/6)"])).toMatchObject([
      { kind: "Unit tests", members: { length: 6 } },
    ]);
  });

  // Intent: INF-9564 approved plan part 1: a failed check shows the part after its last " / ".
  it("shows a lone check's job name after the last ' / '", () => {
    const alone = (name: string) => shortCheckNames([name]).get(name);
    expect(alone("Batch checks / Integration tests (Linux; group 2/2)")).toBe(
      "Integration tests (Linux; group 2/2)",
    );
    expect(alone("CI / Batch / Unit tests")).toBe("Unit tests");
    expect(alone("unit-tests")).toBe("unit-tests");
    // Its own path says which words repeat, so it reads as it does in the whole list.
    expect(alone(real.failed[0] ?? "")).toBe("Code checks and build (Linux)");
  });

  it("keeps two checks apart that share a last part", () => {
    const names = ["ci / test", "nightly / test", "ci / lint"];
    expect([...shortCheckNames(names).values()]).toEqual(["ci / test", "nightly / test", "lint"]);
  });
});
