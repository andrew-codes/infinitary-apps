import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  appScreenEdits,
  chooseRequest,
  GENERATED_CONTRACT,
  MAC_TESTS,
  partReach,
  reachedParts,
  requestedParts,
  requestJobs,
  requestPasses,
  swiftFunctions,
  UI_TESTS,
} from "../scripts/affected-phone";
import { phoneSwiftFiles } from "../scripts/phone-owner-witnesses";
import { devicePartNames, PHONE_PARTS } from "../scripts/phone-test-plan";

// DOP-535's approved plan, near-phone-checks: "every part whose test code the change edits, on each device its row names
// and with its repeat rounds"; "every part owned by an edited file that fewer than 50 of the 64 parts own"; for a file
// nearly every part owns, "one iPhone pass of a core set instead of every part"; and "Unreadable changes keep today's
// full coverage".
describe("the parts near a change", () => {
  const { tests, production } = phoneSwiftFiles(fileURLToPath(new URL("..", import.meta.url)));
  const every = PHONE_PARTS.map(({ name }) => name);
  const app = "ios/Infinitary/InfinitaryApp/";
  const shared = `${app}PhoneStyle.swift`;
  const requested = (paths: string[], generated?: Parameters<typeof partReach>[5]) =>
    requestedParts(
      paths,
      partReach(paths, "", [], () => undefined, PHONE_PARTS, generated),
    );
  // One line changed inside a part's own test, in the real file that declares it.
  const editTest = (row: (typeof PHONE_PARTS)[number]) => {
    const [path, text] =
      "suite" in row
        ? ([`${MAC_TESTS}${row.suite}.swift`, ""] as const)
        : [...tests].find(([, source]) => source.includes(`func ${row.test}(`))!;
    const source = text || readFileSync(path, "utf8");
    const test = swiftFunctions(source)!.find(({ name }) =>
      "suite" in row ? name.startsWith("test") : name === row.test,
    )!;
    const line = source.split("\n")[test.start - 1]!;
    const diff = `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -${test.start} +${test.start} @@\n-${line}\n+${line} \n`;
    return { path, diff, source };
  };

  it("adds a nearby file's own parts to the core set a shared file runs", () => {
    // PhoneTakeOver.swift belongs to the take-over part alone.
    const parts = requested([
      shared,
      "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneTakeOver.swift",
    ]).map(({ part }) => part);
    expect(parts).toContain("take-over");
    expect(parts).toHaveLength(9);
  });

  it("runs a core part that only a shared screen file reaches on the iPhone alone", () => {
    const reach = partReach([shared], "", [], () => undefined);
    const parts = requestedParts([shared], reach).map(({ part }) => part);
    const plan = chooseRequest(parts, reach, { screens: true });
    expect([plan.devices, plan.ipadParts, plan.duoParts]).toEqual([["iphone"], [], []]);
    expect(requestPasses(plan)).toEqual(
      parts.map((part) => ({ part, device: "iphone", round: 1 })),
    );
  });

  it("keeps every part for an unowned file or a generated change it could not place, beside a shared file", () => {
    for (const each of [
      requested([shared, `${app}PhoneNobodyOwns.swift`]),
      requested([shared, GENERATED_CONTRACT], new Map([[GENERATED_CONTRACT, undefined]])),
    ]) {
      expect(each.map(({ part }) => part)).toEqual(every);
      const plan = chooseRequest(every, each, { screens: true });
      expect([plan.ipadParts, plan.duoParts]).toEqual([
        devicePartNames("ipad"),
        devicePartNames("duo"),
      ]);
    }
  });

  it("counts every part a shared edit reaches when it asks which earlier passes still stand", () => {
    const reach = partReach([shared], "", [], () => undefined);
    expect(reachedParts([shared], reach).map(({ part }) => part)).toEqual(every);
  });

  it("keeps a part whose test the whole change edits when a shared file changed since its last pass", () => {
    const reach = partReach([shared], "", [], () => undefined);
    const parts = requestedParts([shared], reach, ["cards-share"]);
    const plan = chooseRequest(
      parts.map(({ part }) => part),
      parts,
      { screens: true },
    );
    expect(requestPasses(plan).filter(({ part }) => part === "cards-share")).toEqual([
      { part: "cards-share", device: "ipad", round: 1 },
      { part: "cards-share", device: "iphone", round: 1 },
    ]);
  });

  // Formal verification, bounded: a part whose test the change edits is never left out. Every part's own test, edited
  // beside each of four sets of changed files, through the chooser's real steps to the dealt passes.
  it("never leaves out a part whose test the change edits, on any device its row names", () => {
    // Alone, beside a shared screen, beside a shared file that is no screen, and beside every production file at once.
    const transport = "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PinnedTransport.swift";
    const beside = [[], [shared], [transport], [...production.keys()]];
    for (const row of PHONE_PARTS) {
      const { path, diff, source } = editTest(row);
      const expected = [
        ...["iphone 1", "iphone 2", "iphone 3"],
        ...("devices" in row ? row.devices : []).map((device) => `${device} 1`),
      ].sort();
      for (const files of beside) {
        const paths = [path, ...files];
        const reach = partReach(paths, diff, path.startsWith(UI_TESTS) ? [path] : [], () => source);
        const kept = requestedParts(paths, reach);
        const plan = chooseRequest(
          kept.map(({ part }) => part),
          kept,
          { screens: appScreenEdits(paths).length > 0 },
        );
        const passes = requestJobs(plan, {}).flatMap((job) => job.passes);
        expect(
          passes
            .filter(({ part }) => part === row.name)
            .map(({ device, round }) => `${device} ${round}`)
            .sort(),
          `${row.name} beside ${files.length} files, ${files[0]}`,
        ).toEqual(expected);
      }
    }
  });
});
