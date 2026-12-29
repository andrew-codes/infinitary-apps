import type {
  PanelReleaseFact,
  PanelTaskAsk,
  PanelTaskAsks,
  PanelTaskBoard,
  PanelTaskRow,
} from "@infinitary/contracts";
import { describe, expect, it } from "vitest";
import { type AskLine, askLinesOf, askPageOf, boardAsksOf } from "./boardAsks";

/**
 * The task board's Your asks rows (./boardAsks.ts; INF-16976's approved
 * plan, part 1: "Closed tasks fold into one 'N done' line that Enter opens;
 * a merged task not in effect keeps its own line", "Project chip and tag
 * keep an ask when one task passes; Find also matches its words", "ten asks
 * a page"). The view's drawing and keys in the running app are
 * tests/e2e/task-board-asks.spec.ts's.
 */

function task(overrides: Partial<PanelTaskRow> & { id: string }): PanelTaskRow {
  return {
    key: overrides.id.toUpperCase(),
    projectId: "proj-fm",
    parentId: null,
    kind: "work",
    title: `Task ${overrides.id}`,
    goal: null,
    priority: 2,
    status: "open",
    activity: null,
    closedReason: null,
    startPolicy: "on-request",
    flags: { blocked: false, held: false, needsYou: false, ready: true },
    blockedBy: [],
    children: { total: 0, closed: 0 },
    assignee: null,
    model: null,
    repo: null,
    outcomeSummary: null,
    waitingCardId: null,
    createdAt: 0,
    updatedAt: 1,
    startedAt: null,
    closedAt: null,
    ...overrides,
  };
}

const done = (id: string, closedAt: number, reason = "finished") =>
  task({ id, status: "done", closedReason: reason, closedAt });

const board = (tasks: PanelTaskRow[]): PanelTaskBoard => ({ seq: 1, at: 1, projects: [], tasks });

const ask = (id: string, at: number, taskIds: string[], words = `Ask ${id}`): PanelTaskAsk => ({
  id,
  at,
  words,
  taskIds,
});

const read = (
  asks: PanelTaskAsk[],
  releases: Record<string, PanelReleaseFact> = {},
  tasks: PanelTaskRow[] = [],
): PanelTaskAsks => ({ seq: 1, at: 1, asks, tasks, releases });

const noFilter = { query: "", projectId: null };

const lineIds = (lines: AskLine[]) =>
  lines.map((line) => (line.kind === "task" ? line.task.id : `${line.count} done`));

describe("Your asks' rows", () => {
  it("keeps open work and a merge not yet in your app on lines of their own and folds the rest into one done line", () => {
    const tasks = [
      task({ id: "plan", status: "done", closedReason: "finished", closedAt: 50 }),
      task({ id: "hours", status: "active", activity: "running", createdAt: 10 }),
      task({ id: "clock", status: "open", startPolicy: "when-ready", createdAt: 20 }),
      done("setup", 60, "merged"),
      done("lasting", 70, "merged"),
    ];
    const answer = read([ask("a1", 100, ["plan", "hours", "clock", "setup", "lasting"])], {
      setup: { kind: "build", holds: true, version: "0.8.21-alpha.247", lacking: [] },
      lasting: { kind: "build", holds: false, version: "0.8.21-alpha.247", lacking: [] },
    });

    const [row] = boardAsksOf(answer, board(tasks), noFilter);

    expect(row?.done).toBe(3);
    expect(lineIds(row?.lines ?? [])).toEqual(["hours", "clock", "lasting", "2 done"]);
    const lasting = row?.lines.find((line) => line.kind === "task" && line.task.id === "lasting");
    expect(lasting?.kind === "task" && lasting.release).toBe(
      "Not in your app yet · you run 0.8.21-alpha.247",
    );
    const fold = row?.lines.at(-1);
    expect(fold?.kind === "done" && fold.keys).toBe("SETUP, PLAN");

    const [opened] = boardAsksOf(answer, board(tasks), noFilter, new Set(["a1"]));
    expect(lineIds(opened?.lines ?? [])).toEqual([
      "hours",
      "clock",
      "lasting",
      "2 done",
      "setup",
      "plan",
    ]);
  });

  it("words each release fact", () => {
    const tasks = [
      done("a", 1, "merged"),
      done("b", 2, "merged"),
      done("c", 3, "landed"),
      done("d", 4, "merged"),
    ];
    const answer = read([ask("x", 1, ["a", "b", "c", "d"])], {
      a: { kind: "build", holds: true, version: "0.9.0", lacking: ["MacBook Pro (2)"] },
      b: { kind: "tag", tag: "v1.4.0" },
      c: { kind: "tag", tag: null },
      d: { kind: "build", holds: true, version: "0.9.0", lacking: [] },
    });

    const [row] = boardAsksOf(answer, board(tasks), noFilter, new Set(["x"]));
    const release = (id: string) =>
      row?.lines.find((line) => line.kind === "task" && line.task.id === id);

    expect(release("a")).toMatchObject({ release: "In your app · not yet on MacBook Pro (2)" });
    expect(release("b")).toMatchObject({ release: "In v1.4.0" });
    expect(release("c")).toMatchObject({ release: "Not in a release yet" });
    expect(release("d")).toMatchObject({ release: "In your app" });
  });

  it("keeps an ask when one of its tasks passes the project chip or the tag, and Find matches its words", () => {
    const tasks = [
      task({ id: "fm", projectId: "proj-fm", tags: [{ id: "tag-ui", name: "ui", by: "captain" }] }),
      task({ id: "web", projectId: "proj-web" }),
    ] as PanelTaskRow[];
    const answer = read([
      ask("both", 2, ["fm", "web"], "Make the export button bigger"),
      ask("web-only", 1, ["web"], "Refresh the landing page"),
    ]);

    const ids = (filter: Parameters<typeof boardAsksOf>[2]) =>
      boardAsksOf(answer, board(tasks), filter).map((row) => row.ask.id);

    expect(ids({ query: "", projectId: "proj-fm" })).toEqual(["both"]);
    expect(ids({ query: "", projectId: "proj-web" })).toEqual(["both", "web-only"]);
    expect(ids({ query: "", projectId: null, tag: "tag-ui" })).toEqual(["both"]);
    expect(ids({ query: "export button", projectId: null })).toEqual(["both"]);
    expect(ids({ query: "TASK WEB", projectId: null })).toEqual(["both", "web-only"]);
    expect(ids({ query: "nothing like this", projectId: null })).toEqual([]);
  });

  // Review of the view: a message the home cut ends in an ellipsis, so its
  // two lines never stop mid-word with no sign more was written.
  it("ends a cut message's words in an ellipsis and leaves a whole one as written", () => {
    const tasks = [task({ id: "long" }), task({ id: "short" })];
    const rows = boardAsksOf(
      read([
        { ...ask("long", 2, ["long"], "Please tidy the settings page"), cut: true },
        ask("short", 1, ["short"], "Rename the export button"),
      ]),
      board(tasks),
      noFilter,
    );

    expect(rows.map((row) => row.words)).toEqual([
      "Please tidy the settings page…",
      "Rename the export button",
    ]);
  });

  it("lists newest first, ten asks a page, and a page past the end shows the last", () => {
    const tasks = Array.from({ length: 23 }, (_, i) => task({ id: `t${i}` }));
    const asks = tasks.map((t, i) => ask(`a${i}`, i, [t.id]));
    const rows = boardAsksOf(read(asks), board(tasks), noFilter);

    expect(rows[0]?.ask.id).toBe("a22");
    const second = askPageOf(rows, 1);
    expect(second).toMatchObject({ page: 1, pages: 3, first: 11, last: 20, total: 23 });
    expect(askPageOf(rows, 9)).toMatchObject({ page: 2, first: 21, last: 23 });
    expect(askLinesOf(askPageOf(rows, 2)).map((line) => line.id)).toEqual([
      "a2:t2",
      "a1:t1",
      "a0:t0",
    ]);
  });

  it("draws kept work the board no longer lists from the read's own rows", () => {
    const off = done("old", 1, "merged");
    const answer = read(
      [ask("kept", 1, ["old"])],
      { old: { kind: "build", holds: false, version: "0.9.0", lacking: [] } },
      [off],
    );

    const [row] = boardAsksOf(answer, board([]), noFilter);

    expect(lineIds(row?.lines ?? [])).toEqual(["old"]);
  });

  // Formal verification, bounded check. The rule, from the plan's words:
  // "each task of an ask's own work shows once under it - on a line of its
  // own while it is open or merged but not yet in your app, else counted in
  // the one done fold, which lists it once when opened". Every ask of one
  // to three tasks, each in one of eight states, with its fold closed and open.
  it("shows each task of an ask once, on its own line or in its fold, for every ask of up to three tasks", () => {
    type State = {
      name: string;
      row: (id: string) => PanelTaskRow;
      fact?: PanelReleaseFact;
      own: boolean;
    };
    const states: State[] = [
      { name: "backlog", row: (id) => task({ id }), own: true },
      { name: "queued", row: (id) => task({ id, startPolicy: "when-ready" }), own: true },
      {
        name: "working",
        row: (id) => task({ id, status: "active", activity: "running" }),
        own: true,
      },
      { name: "finished", row: (id) => done(id, 5), own: false },
      {
        name: "merged-in-app",
        row: (id) => done(id, 5, "merged"),
        fact: { kind: "build", holds: true, version: "1", lacking: [] },
        own: false,
      },
      {
        name: "merged-not-in-app",
        row: (id) => done(id, 5, "merged"),
        fact: { kind: "build", holds: false, version: "1", lacking: [] },
        own: true,
      },
      {
        name: "merged-tag",
        row: (id) => done(id, 5, "merged"),
        fact: { kind: "tag", tag: "v1" },
        own: false,
      },
      { name: "merged-unread", row: (id) => done(id, 5, "merged"), own: false },
    ];
    let cases = 0;
    for (let size = 1; size <= 3; size += 1) {
      const combos: State[][] = [[]];
      for (let n = 0; n < size; n += 1) {
        const next: State[][] = [];
        for (const combo of combos) for (const state of states) next.push([...combo, state]);
        combos.splice(0, combos.length, ...next);
      }
      for (const combo of combos) {
        const ids = combo.map((_, i) => `t${i}`);
        const rows = combo.map((state, i) => state.row(ids[i] as string));
        const releases: Record<string, PanelReleaseFact> = {};
        combo.forEach((state, i) => {
          if (state.fact) releases[ids[i] as string] = state.fact;
        });
        const answer = read([ask("a", 1, ids)], releases);
        const ownIds = ids.filter((_, i) => combo[i]?.own).sort();
        const foldedIds = ids.filter((_, i) => !combo[i]?.own).sort();
        for (const open of [false, true]) {
          cases += 1;
          const [row] = boardAsksOf(
            answer,
            board(rows),
            noFilter,
            open ? new Set(["a"]) : new Set(),
          );
          const lines = row?.lines ?? [];
          const taskLines = lines.filter((line) => line.kind === "task");
          const folds = lines.filter((line) => line.kind === "done");
          expect(
            taskLines
              .filter((line) => !line.folded)
              .map((line) => line.task.id)
              .sort(),
            combo.map((s) => s.name).join(","),
          ).toEqual(ownIds);
          expect(folds.length).toBe(foldedIds.length > 0 ? 1 : 0);
          if (foldedIds.length > 0) expect(folds[0]?.count).toBe(foldedIds.length);
          expect(
            taskLines
              .filter((line) => line.folded)
              .map((line) => line.task.id)
              .sort(),
          ).toEqual(open ? foldedIds : []);
        }
      }
    }
    expect(cases).toBe(2 * (8 + 64 + 512));
  });
});
