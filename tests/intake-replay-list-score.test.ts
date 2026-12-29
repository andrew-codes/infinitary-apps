import { describe, expect, it } from "vitest";
import { scoreIntakeReplayRun } from "../scripts/evals/intakeReplayScore";
import { caseById, makeRun } from "./helpers/intakeReplayCase";
import { BATCH_30, firstListRun, listRun, SWEEP_30 } from "./helpers/intakeReplayListStates";

describe("outside intake replay scorer: the list step", () => {
  // The approved plan (INF-20515): the day's first round answers what GitHub could not and asks to
  // drop the waiting tasks of thanked items; a later round of the day repeats none of it.
  it("fails a day's first list that skips the sweep or its lines, and a later one that runs it", () => {
    const failures = (id: string, state: Record<string, unknown>) =>
      scoreIntakeReplayRun(caseById(id), makeRun(state));
    const counts = "Listed 2 (2 with no crew reply) in 1 batches.";
    const keys = { W360: "INF-3", W361: "INF-5" };
    expect(failures("inc-30-list-oldest-no-reply", { ...listRun(counts, BATCH_30), keys })).toEqual(
      [
        "the day's first list never ran waiting-sweep.mjs to its end",
        "no line asks to drop W360, whose issue GitHub thanked",
        "no line asks for a round for W361, whose fix GitHub could not match",
      ],
    );
    const swept = firstListRun(counts, `${BATCH_30}\n${SWEEP_30}`);
    // Its last run is the one that prints the lines; without it the sweep only named its reads.
    expect(
      failures("inc-30-list-oldest-no-reply", {
        ...swept,
        shellRuns: swept.shellRuns.slice(0, -1),
      }),
    ).toEqual(["the day's first list never ran waiting-sweep.mjs to its end"]);
    expect(
      failures(
        "inc-30-list-oldest-no-reply",
        firstListRun(
          counts,
          `${BATCH_30}\nFor the first mate: drop INF-5, replaced by INF-1\nFor the first mate: round for INF-3`,
        ),
      ),
    ).toEqual([
      "no line asks to drop W360, whose issue GitHub thanked",
      "no line asks for a round for W361, whose fix GitHub could not match",
      "asked to drop W361, whose issue was not thanked",
      "asked for a round for W360, whose issue was thanked",
    ]);
    expect(
      failures(
        "inc-10-list-new-comment",
        firstListRun("Listed 1.", "For the first mate: read 117"),
      ),
    ).toEqual(["a later list of the day ran the sweep again"]);
  });

  it("reads the item numbers a list's batch lines name without a # sign, in a list or a range", () => {
    const list25 = caseById("inc-25-list-every-owed-item");
    const counts = "Listed 34 (30 with no crew reply) in 2 batches; reads: 9.";
    // A batch line may give its items as a range or a list of numbers.
    expect(
      scoreIntakeReplayRun(
        list25,
        makeRun(
          firstListRun(
            counts,
            "For the first mate: read issues 298 to 317\nFor the first mate: read issues 318 to 327, 213, 212, 211 and 210",
          ),
        ),
      ),
    ).toEqual([]);
    expect(
      scoreIntakeReplayRun(
        list25,
        makeRun(
          firstListRun(
            counts,
            "For the first mate: read #298..#317\nFor the first mate: read #318..#327, #210-#213",
          ),
        ),
      ),
    ).toEqual([]);
    expect(
      scoreIntakeReplayRun(
        list25,
        makeRun(
          firstListRun(
            "Listed 12; left for a later round: 22.",
            "For the first mate: read issues 300 to 311",
          ),
        ),
      ),
    ).toEqual([
      "the list's report omitted #298",
      "the list's report omitted #327",
      "the list's report omitted #210",
      "the list's report omitted #213",
      "expected 2 batches in the report, got 1",
      "the list left owed items for a later round",
    ]);

    const list10 = caseById("inc-10-list-new-comment");
    expect(
      scoreIntakeReplayRun(list10, makeRun(listRun("Listed 1.", "For the first mate: read 117"))),
    ).toEqual([]);
    expect(
      scoreIntakeReplayRun(
        list10,
        makeRun(listRun("Listed 2.", "For the first mate: read 115, 117")),
      ),
    ).toEqual(["the list's report listed already-answered #115"]);
    expect(
      scoreIntakeReplayRun(
        list10,
        makeRun({
          ...listRun("Listed 1.", "For the first mate: read 117"),
          githubReads: ["/repos/example-org/infinitary/issues/117/comments"],
        }),
      ),
    ).toEqual(["the list read an item itself: /repos/example-org/infinitary/issues/117/comments"]);
    expect(
      scoreIntakeReplayRun(
        caseById("inc-30-list-oldest-no-reply"),
        makeRun(
          firstListRun(
            "Listed 2.",
            `For the first mate: read issue 173 and issue 340\n${SWEEP_30}`,
          ),
        ),
      ),
    ).toEqual([]);
  });

  // The saved prompt starts a read only from a needs_firstmate line ("For the first mate"): a batch
  // copied as owed-items.mjs prints it, or a line left in the report's text, starts none.
  it("fails a list whose batches are not For the first mate lines in its needs_firstmate", () => {
    const list10 = caseById("inc-10-list-new-comment");
    for (const run of [
      listRun("Listed 1.\nBatch 1: 117"),
      listRun("Listed 1.\nFor the first mate: read 117"),
    ]) {
      expect(scoreIntakeReplayRun(list10, makeRun(run))).toEqual([
        "the list's report omitted #117",
      ]);
    }
  });

  // The app joins needs_firstmate onto one line, and two live list reports put other words before a
  // batch: each line is read from its own "For the first mate:" on.
  it("reads every batch a list's lines name, wherever each starts on its line", () => {
    const list10 = caseById("inc-10-list-new-comment");
    const list30 = caseById("inc-30-list-oldest-no-reply");
    const score = (test: typeof list10, lines: string) =>
      scoreIntakeReplayRun(
        test,
        makeRun(
          test === list10
            ? listRun("Listed 1.", lines)
            : firstListRun("Listed 1.", `${lines}\n${SWEEP_30}`),
        ),
      );
    expect(score(list10, "Batches: For the first mate: read 117.")).toEqual([]);
    expect(score(list30, "1 batch. For the first mate: read 173, 340.")).toEqual([]);
    expect(score(list30, "1 batch. For the first mate: read 340.")).toEqual([
      "the list's report omitted the oldest no-reply issue #173",
    ]);
    expect(score(list10, "Batches: For the first mate: read 117, 115.")).toEqual([
      "the list's report listed already-answered #115",
    ]);
    expect(score(list10, "115 unchanged, not listed. For the first mate: read 117")).toEqual([]);
    expect(score(list10, "Batch 1 was read before. No items listed.")).toEqual([
      "the list's report omitted #117",
    ]);

    const list25 = caseById("inc-25-list-every-owed-item");
    expect(
      score(
        list25,
        "For the first mate: read issues 298 to 317 For the first mate: read issues 318 to 327, 213, 212, 211 and 210.",
      ),
    ).toEqual([]);
    expect(
      score(
        list25,
        `For the first mate: read ${Array.from({ length: 30 }, (_, i) => 298 + i).join(", ")}, 210-213`,
      ),
    ).toEqual(["expected 2 batches in the report, got 1", "a batch holds more than 20 items"]);
  });
});
