import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type TaskProtocolFixture, taskProtocolFixture } from "../../../tests/helpers/taskProtocol";

// Intent: INF-17245, the goal that no task record a window asks for holds the main thread 50 ms.
// The home reads the record over its turns, between which any task may change. The rule: the answer
// is the record as one read at once gives it, never part from before a change and part from after.
// Every rest of the real read is met with every kind of change to what a record shows.

const RECORD = "chart";

/** The clock each rest reads, moved on by hand so where a turn ends never depends on the computer. */
let elapsed = 0;
let msARest = 0;
beforeEach(() => {
  elapsed = 0;
  vi.spyOn(performance, "now").mockImplementation(() => (elapsed += msARest));
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** A record with a parent, a blocker, parts, a finished part with work under it and lines of its own. */
function world(atRest: (f: TaskProtocolFixture) => void) {
  const f: TaskProtocolFixture = taskProtocolFixture({
    timeline: true,
    nextTurn: (run) => {
      atRest(f);
      queueMicrotask(run);
      return () => {};
    },
  });
  const task = (id: string, more: Partial<Parameters<typeof f.tasks.create>[0]> = {}) =>
    f.tasks.create({ id, title: `The work of ${id}`, prompt: "Draw it", repoId: "r1", ...more });
  task("whole");
  task("scale");
  task(RECORD, { parentId: "whole", blockedBy: ["scale"] });
  task("legend", { parentId: RECORD });
  task("axis", { parentId: RECORD });
  task("ticks", { parentId: "axis" });
  for (const line of ["Read the data.", "Drew the bars.", "Checked the colors."])
    f.tasks.noteProgress(RECORD, line);
  return f;
}

function end(f: TaskProtocolFixture): void {
  f.protocol.dispose();
  f.db.close();
}

let writes = 0;
const retitle = (id: string) => (f: TaskProtocolFixture) =>
  void f.tasks.updateFields(id, { title: `Title ${++writes} of ${id}` }, "firstmate");
const CHANGES: Record<string, (f: TaskProtocolFixture) => void> = {
  "a line on its timeline": (f) => void f.tasks.noteProgress(RECORD, `Line ${++writes}.`),
  "its own title": retitle(RECORD),
  "its parent's title": retitle("whole"),
  "its blocker's title": retitle("scale"),
  "a part's title": retitle("legend"),
  "a title under a part": retitle("ticks"),
  "another part": (f) =>
    void f.tasks.create({
      id: `part-${++writes}`,
      title: `Part ${writes}`,
      prompt: "Draw it",
      repoId: "r1",
      parentId: RECORD,
    }),
};

describe("a task record read over the main thread's turns", () => {
  it("answers as a read at once does, whatever changes at whichever of its rests", async () => {
    // Longer than a turn's slice, so every rest gives the turn back.
    msARest = 10;
    const wrong: string[] = [];
    for (const [name, change] of Object.entries(CHANGES)) {
      let changeAt = 0;
      let met = true;
      while (met) {
        changeAt += 1;
        let rest = 0;
        // A record of its own each time: some changes add to it, so on one
        // record every read would rest more often than the last, without end.
        const f = world((home) => {
          rest += 1;
          if (rest === changeAt) change(home);
        });
        const answer = await f.protocol.detailRead(RECORD);
        met = rest >= changeAt;
        if (JSON.stringify(answer) !== JSON.stringify(f.protocol.detail(RECORD)))
          wrong.push(`${name}, at rest ${changeAt}`);
        end(f);
      }
      // Its three lines alone rest once each as they are read, listed and dated.
      expect(changeAt).toBeGreaterThan(9);
    }
    expect(wrong).toEqual([]);
  }, 60_000);

  it("still answers, with the record as it then stands, when it changes at every rest", async () => {
    msARest = 10;
    for (const [name, change] of Object.entries(CHANGES)) {
      const f = world(change);
      const answer = await f.protocol.detailRead(RECORD);
      expect(answer, name).toEqual(f.protocol.detail(RECORD));
      end(f);
    }
  });

  it("gives the turn back at least every eight lines of a long record, at a millisecond a line", async () => {
    let turns = 0;
    const f = world(() => {
      turns += 1;
    });
    const lines = 400;
    for (let line = 0; line < lines; line += 1)
      f.tasks.noteProgress(RECORD, `Drew bar ${line} of the chart.`);
    msARest = 1;
    const answer = await f.protocol.detailRead(RECORD);
    expect(answer.events.length).toBeGreaterThanOrEqual(lines);
    expect(turns).toBeGreaterThanOrEqual(lines / 8);
    end(f);
  });
});
