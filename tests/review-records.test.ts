import { describe, expect, it } from "vitest";
import {
  reviewedWording,
  sentenceFingerprints,
  unrecordedWording,
  wordingFile,
} from "../scripts/generate-review-fingerprints.ts";
import { generatedJson, parseRecords, recordLine, reviewed } from "../scripts/review-records.ts";

// INF-17300's part batch-fingerprints: "the batch only recomputes values for
// text whose changes each passed that check" - on a change's own branch, a
// text edited without a recorded re-read still fails, and a batch writes a
// fingerprint only when every change to the text recorded it.

const base = ["one", "two", "three", "four"];
type Who = "a" | "b";
const FATES = ["kept", "a edits", "b edits", "a removes", "b removes"] as const;
/** Whether a change recorded its final words, never recorded, or edited again after recording. */
const RECORDS = ["recorded", "never", "edited after"] as const;

describe("a batch writes a fingerprint only for words each change recorded", () => {
  it("in every case of two changes over four lines", () => {
    let cases = 0;
    for (let shape = 0; shape < FATES.length ** base.length; shape += 1) {
      const fates = base.map(
        (_, at) => FATES[Math.floor(shape / FATES.length ** at) % FATES.length],
      );
      const apply = (who: Who | "both", words: string) =>
        base
          .flatMap((line, at) => {
            const [by, what] = (fates[at] ?? "").split(" ");
            if (!what || (who !== "both" && by !== who)) return [line];
            return what === "removes" ? [] : [`${line} ${words} by ${by}`];
          })
          .join("\n");
      for (const a of RECORDS) {
        for (const b of RECORDS) {
          const records = (["a", "b"] as const).flatMap((who) => {
            const how = who === "a" ? a : b;
            if (how === "never" || !fates.some((fate) => fate?.startsWith(who))) return [];
            const read = apply(who, how === "recorded" ? "reworded" : "drafted");
            return parseRecords([recordLine("text", base.join("\n"), read)]);
          });
          // A removal reads the same in a draft, so editing after a record only shows in reworded lines.
          const unread = (who: Who, how: (typeof RECORDS)[number]) =>
            (how === "never" && fates.some((fate) => fate?.startsWith(who))) ||
            (how === "edited after" && fates.includes(`${who} edits`));
          const changed = fates.some((fate) => fate !== "kept");
          const expected = changed && !unread("a", a) && !unread("b", b);
          expect(
            reviewed("text", base.join("\n"), apply("both", "reworded"), records),
            `${fates.join(", ")}; a ${a}, b ${b}`,
          ).toBe(expected);
          cases += 1;
        }
      }
    }
    expect(cases).toBe(5 ** 4 * 9);
  });

  it("in every order of four lines, beside another change that adds one", () => {
    const orders = (lines: string[]): string[][] =>
      lines.length < 2
        ? [lines]
        : lines.flatMap((first) =>
            orders(lines.filter((line) => line !== first)).map((rest) => [first, ...rest]),
          );
    const text = (lines: readonly string[]) => lines.join("\n");
    const read = (lines: readonly string[]) => recordLine("text", text(base), text(lines));
    let cases = 0;
    for (const order of orders(base)) {
      const moved = text(order) !== text(base);
      for (let spot = 0; spot <= base.length; spot += 1) {
        const combined = [...order.slice(0, spot), "added", ...order.slice(spot)];
        const added = [...base.slice(0, spot), "added", ...base.slice(spot)];
        // A's record reads its move, reads only an edit made before it, or is absent.
        const records = {
          moved: [read(order)],
          "edited before moving": [read(["one reworded", ...base.slice(1)])],
          never: [],
        };
        for (const [a, mine] of Object.entries(records)) {
          for (const b of ["recorded", "never"]) {
            const lines = [...mine, ...(b === "recorded" ? [read(added)] : [])];
            expect(
              reviewed("text", text(base), text(combined), parseRecords(lines)),
              `${order.join(" ")}, added at ${spot}; a ${a}, b ${b}`,
            ).toBe(b === "recorded" && (!moved || a === "moved"));
            cases += 1;
          }
        }
      }
    }
    expect(cases).toBe(24 * 5 * 3 * 2);
  });

  it("takes two changes that each moved lines of their own, from the two records", () => {
    const records = parseRecords(
      [
        ["two", "one", "three", "four"],
        ["one", "two", "four", "three"],
      ].map((lines) => recordLine("text", base.join("\n"), lines.join("\n"))),
    );
    expect(reviewed("text", base.join("\n"), "two\none\nfour\nthree", records)).toBe(true);
  });

  it("takes words nothing changed only from a record that read exactly them", () => {
    const now = base.join("\n");
    expect(reviewed("text", now, now, parseRecords([recordLine("text", now, now)]))).toBe(true);
    expect(reviewed("text", now, now, parseRecords([recordLine("text", "old", "old")]))).toBe(
      false,
    );
    expect(reviewed("text", now, now, parseRecords([recordLine("another", now, now)]))).toBe(false);
  });
});

describe("the served card texts' fingerprints", () => {
  const before = { CARD_AUTHORING: "Lead with the answer. Draw it.", HANDOFF: "File the build." };
  const mine = { ...before, CARD_AUTHORING: "Lead with the answer first. Draw it." };
  const theirs = { ...before, CARD_AUTHORING: "Lead with the answer. Draw it plainly." };
  const now = { ...before, CARD_AUTHORING: "Lead with the answer first. Draw it plainly." };
  const main = {
    CARD_AUTHORING: sentenceFingerprints(before.CARD_AUTHORING),
    HANDOFF: sentenceFingerprints(before.HANDOFF),
  };
  const had = wordingFile(mine);
  const record = (changed: typeof before) =>
    parseRecords([
      recordLine(
        "CARD_AUTHORING",
        main.CARD_AUTHORING.join("\n"),
        sentenceFingerprints(changed.CARD_AUTHORING).join("\n"),
      ),
    ]);

  it("are written for two changes' combined words when both recorded theirs", () => {
    const records = [...record(mine), ...record(theirs)];
    expect(reviewedWording(had, main, now, records)).toEqual({
      values: wordingFile(now),
      held: [],
    });
    expect(unrecordedWording(main, now, records)).toEqual([]);
  });

  it("leave a just-recorded file as it is written, so the batch commits nothing over it", () => {
    const written = reviewedWording(wordingFile(mine), main, mine, record(mine));
    expect(generatedJson(written.values)).toBe(generatedJson(wordingFile(mine)));
  });

  it("stay as they were when a change to the words recorded nothing", () => {
    expect(reviewedWording(had, main, now, record(mine))).toEqual({
      values: had,
      held: ["CARD_AUTHORING"],
    });
    expect(unrecordedWording(main, now, record(mine))).toEqual(["CARD_AUTHORING"]);
  });
});
