import type { ReleaseFact } from "@shared/taskAsks";
import { afterEach, describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { AskBoard } from "../orchestrator/askBoard";
import { AskEnding } from "../orchestrator/askEnding";
import { startHomeAsks } from "../orchestrator/homeAsks";
import { seedProject } from "../workspace/seedProject";
import type { ReadFact, ReleaseWant } from "./releaseFacts";
import { seedTask } from "./seedTask";
import { TaskProtocol } from "./taskProtocol";
import { TaskService } from "./taskService";

/**
 * The core read behind the task board's Your asks (INF-16976's approved
 * plan, part 1, "asks-board"; docs/task-board.md, "Your asks"), over a real
 * task record, the open work list's rule (`AskEnding.ownWorkOf`) and the
 * board's own rows. The release facts are given as a project's git would
 * answer them; their reading from git is releaseFacts.integration.test.ts's.
 */

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 20, 12);

function fixture() {
  const clock = { t: NOW - 20 * DAY };
  const now = () => clock.t;
  const db = freshDatabase();
  seedProject(db, { id: "shop", name: "shop", path: "/projects/shop", delivery: "direct-pr" });
  const tasks = new TaskService({ db, strict: true, now });
  const ending = new AskEnding({
    tasks,
    openCards: () => [],
    storedCard: () => undefined,
    shownAt: () => 0,
    seenCards: () => [],
  });
  const protocol = new TaskProtocol({
    tasks,
    repos: { get: () => undefined },
    cards: { listOpen: () => [], snapshot: () => [] },
    coalesceMs: 1,
    broadcastEvent: () => {},
    emit: () => {},
    now,
  });
  const facts = new Map<string, ReleaseFact>();
  /** When a merge's change took effect, where git reads a later time than its close. */
  const effects = new Map<string, number>();
  const wanted: ReleaseWant[][] = [];
  /** What happens at each of a build's next turns, one a turn, as the core does meanwhile. */
  const atTurns: (() => void)[] = [];
  /** The catch-up builds the read asked to run later. */
  const laters: (() => void)[] = [];
  const moved: number[] = [];
  const asks = new AskBoard({
    tasks,
    ending,
    board: () => protocol.boardRead(),
    views: (ids) => protocol.viewsOf(ids),
    facts: {
      read: (wants) => {
        wanted.push([...wants]);
        const known = new Map<string, ReadFact>();
        for (const want of wants) {
          const fact = facts.get(want.taskId);
          const effectSince = effects.get(want.taskId);
          if (fact) known.set(want.taskId, { fact, ...(effectSince ? { effectSince } : {}) });
        }
        return known;
      },
    },
    folder: () => "/projects/shop",
    now,
    moved: (seq) => moved.push(seq),
    later: (run) => {
      laters.push(run);
      return () => {};
    },
    // A turn ends before the core does anything else, as setImmediate does.
    turn: async () => {
      await new Promise<void>((resolve) => setImmediate(resolve));
      atTurns.shift()?.();
    },
  });
  /** A message at `at` that started `taskId` as its own work, or tied it with `tie`. */
  const message = (id: string, text: string, taskId: string, tie = false) => {
    tasks.capture.openAsk({ id, text, at: clock.t });
    tasks.capture.attachAsk(id, taskId, "tool:spawn_crewmate", true, tie);
    tasks.capture.closeAsk(id, "closed");
  };
  const work = (id: string, title: string) => {
    clock.t += 60_000;
    return seedTask(tasks, { id, title, status: "running", repoId: "shop" });
  };
  const merge = (id: string, sha: string) => {
    seedDelivery(tasks, id, { mergedSha: sha });
    tasks.close(id, { status: "done", reason: "merged", actor: "host" });
  };
  const read = () => {
    // Each read builds again: past the build throttle.
    clock.t += 3_000;
    return asks.read();
  };
  return {
    db,
    tasks,
    clock,
    message,
    work,
    merge,
    facts,
    effects,
    wanted,
    read,
    protocol,
    ending,
    asks,
    atTurns,
    laters,
    moved,
  };
}

let opened: ReturnType<typeof fixture> | undefined;
function open(): ReturnType<typeof fixture> {
  opened = fixture();
  return opened;
}
afterEach(() => {
  opened?.protocol.dispose();
  opened?.db.close();
  opened = undefined;
});

describe("Your asks' read (tasks.asks)", () => {
  // Plan: "each followed captain message whose own work holds a task the
  // board lists (askCoverage, the open work list's rule, tied tasks left out)".
  it("lists followed messages whose own work the board lists, newest first, tied work and taken-back messages left out", async () => {
    const h = open();
    h.work("t-dark", "Add a dark theme");
    h.message("a-dark", "Add a dark theme to settings", "t-dark");
    h.work("t-tied", "Fix the footer");
    h.message("a-tied", "How is the footer going?", "t-tied", true);
    h.work("t-back", "Rename the export button");
    h.message("a-back", "Rename the export button", "t-back");
    h.tasks.capture.takeBack("a-back");
    h.work("t-drop", "Try a new font");
    h.message("a-drop", "Try a new font", "t-drop");
    h.tasks.close("t-drop", { status: "dropped", reason: "cancelled", actor: "host" });
    h.work("t-old", "Old answered question");
    h.message("a-old", "What did we ship in May?", "t-old");
    h.tasks.close("t-old", { status: "done", reason: "finished", actor: "host" });
    h.clock.t += 8 * DAY;
    // A message whose open work is a decision waiting on you is listed too.
    h.clock.t += 60_000;
    seedTask(h.tasks, {
      id: "t-pick",
      kind: "decision",
      title: "Which export format?",
      status: "queued",
      gate: { kind: "captain", ref: "card-pick" },
    });
    h.message("a-pick", "Export the report, whichever format you think", "t-pick");
    h.work("t-new", "Sort the backlog by age");
    h.message("a-new", "Sort the backlog by age", "t-new");
    h.work("t-both", "Write the release note");
    h.tasks.capture.attachAsk("a-new", "t-both", "tool:spawn_crewmate", true);

    const answer = await h.read();

    expect(answer.asks.map((ask) => ask.id)).toEqual(["a-new", "a-pick", "a-dark"]);
    expect(answer.asks[0]?.taskIds.sort()).toEqual(["t-both", "t-new"]);
    expect(answer.asks[2]).toMatchObject({
      words: "Add a dark theme to settings",
      taskIds: ["t-dark"],
    });
    expect(answer.asks[2]?.cut).toBeUndefined();
    expect(answer.tasks).toEqual([]);
  });

  // Plan: "Each ask carries its sent time, its words cut at 280 characters".
  it("cuts a message's words at 280 characters and says so", async () => {
    const h = open();
    const words = `Please ${"tidy the settings page ".repeat(20)}`.trim();
    expect(words.length).toBeGreaterThan(400);
    h.work("t-long", "Tidy settings");
    h.message("a-long", words, "t-long");

    const [ask] = (await h.read()).asks;

    expect(ask?.cut).toBe(true);
    expect(ask?.words.length).toBeLessThanOrEqual(280);
    expect(words.startsWith(ask?.words.replace(/…$/, "").trimEnd() ?? "-")).toBe(true);
  });

  // Plan: "The read carries at most the 200 newest asks."
  it("carries the 200 newest of 205 qualifying messages", async () => {
    const h = open();
    for (let i = 0; i < 205; i += 1) {
      h.work(`t-${i}`, `Work ${i}`);
      h.message(`a-${i}`, `Ask ${i}`, `t-${i}`);
    }

    const answer = await h.read();

    expect(answer.asks).toHaveLength(200);
    expect(answer.asks[0]?.id).toBe("a-204");
    expect(answer.asks.at(-1)?.id).toBe("a-5");
  });

  // The captain's keep answer on the plan: "Until seven days after its work
  // is closed and in effect".
  it("keeps a message until seven days after its merged work is closed and in the home's build", async () => {
    const h = open();
    // Past the 30 days a merge the board no longer lists is asked about.
    h.clock.t = NOW - 31 * DAY;
    h.work("t-old", "Merged last month, not in the app yet");
    h.message("a-old", "Ship the backup fix", "t-old");
    h.merge("t-old", "9".repeat(40));
    h.facts.set("t-old", { kind: "build", holds: false, version: "0.8.21", lacking: [] });
    h.clock.t = NOW - 9 * DAY;
    h.work("t-live", "Shipped last week");
    h.message("a-live", "Ship the export fix", "t-live");
    h.merge("t-live", "a".repeat(40));
    h.facts.set("t-live", { kind: "build", holds: true, version: "0.8.21", lacking: [] });
    h.work("t-wait", "Merged, not in the app yet");
    h.message("a-wait", "Ship the import fix", "t-wait");
    h.merge("t-wait", "b".repeat(40));
    h.facts.set("t-wait", { kind: "build", holds: false, version: "0.8.21", lacking: [] });
    h.clock.t = NOW - 3 * DAY;
    h.work("t-recent", "Shipped three days ago");
    h.message("a-recent", "Ship the sync fix", "t-recent");
    h.merge("t-recent", "c".repeat(40));
    h.facts.set("t-recent", { kind: "build", holds: true, version: "0.8.21", lacking: [] });
    h.clock.t = NOW;

    const answer = await h.read();

    expect(answer.asks.map((ask) => ask.id)).toEqual(["a-recent", "a-wait"]);
    // The board no longer lists the waiting merge: its row rides the answer.
    expect(answer.tasks.map((task) => task.id)).toEqual(["t-wait"]);
    expect(answer.releases).toEqual({
      "t-wait": { kind: "build", holds: false, version: "0.8.21", lacking: [] },
      "t-recent": { kind: "build", holds: true, version: "0.8.21", lacking: [] },
    });
    // Off-board merges ask when their change took effect; listed ones do not.
    const wants = h.wanted.at(-1) ?? [];
    expect(wants.find((want) => want.taskId === "t-wait")).toMatchObject({
      commit: "b".repeat(40),
      folder: "/projects/shop",
      since: true,
    });
    expect(wants.find((want) => want.taskId === "t-recent")?.since).toBeUndefined();
  });

  // Same answer: the seven days count from when the change took effect, which
  // for a merge the home ran late is after its close.
  it("counts a merge's seven days from when its change took effect, not from its close", async () => {
    const h = open();
    h.clock.t = NOW - 9 * DAY;
    h.work("t-late", "Took effect three days ago");
    h.message("a-late", "Ship the search fix", "t-late");
    h.merge("t-late", "d".repeat(40));
    h.work("t-gone", "Took effect eight days ago");
    h.message("a-gone", "Ship the print fix", "t-gone");
    h.merge("t-gone", "e".repeat(40));
    for (const id of ["t-late", "t-gone"]) {
      h.facts.set(id, { kind: "build", holds: true, version: "0.8.21", lacking: [] });
    }
    h.effects.set("t-late", NOW - 3 * DAY);
    h.effects.set("t-gone", NOW - 8 * DAY);
    h.clock.t = NOW;

    expect((await h.read()).asks.map((ask) => ask.id)).toEqual(["a-late"]);
  });

  // Review of the build that walks a slice a turn: a change that lands
  // while a build walks reaches the answer through one more build.
  it("builds once more after a read that came while a build walked, and announces the change", async () => {
    const h = open();
    h.work("t-dark", "Add a dark theme");
    h.message("a-dark", "Add a dark theme to settings", "t-dark");
    h.clock.t = NOW;
    let joined: Promise<unknown> | undefined;
    h.atTurns.push(() => {
      // After the board was read: new work for a new message, and a read.
      h.work("t-print", "Fix printing");
      h.message("a-print", "Printing cuts the last page", "t-print");
      joined = h.asks.read();
    });
    const first = await h.read();
    await joined;
    expect(first.asks.map((ask) => ask.id)).toEqual(["a-dark"]);
    expect(h.laters).toHaveLength(1);
    h.clock.t += 3_000;
    h.laters.shift()?.();
    await expect.poll(() => h.moved.length).toBe(1);
    const next = await h.asks.read();
    expect(next.seq).toBe(h.moved[0]);
    expect(next.asks.map((ask) => ask.id)).toEqual(["a-print", "a-dark"]);
  });

  it("stops a build at its next turn once the home disposed of it", async () => {
    const h = open();
    h.work("t-dark", "Add a dark theme");
    h.message("a-dark", "Add a dark theme to settings", "t-dark");
    h.atTurns.push(() => h.asks.dispose());
    await expect(h.read()).rejects.toThrow();
    expect(h.moved).toEqual([]);
  });

  // A home's first board built in one turn holds the main thread past the
  // freeze recorder's 50 ms line.
  it("waits for a home's first board a page a turn", async () => {
    const h = open();
    for (const name of ["dark", "print", "search", "export", "footer"]) {
      h.work(`t-${name}`, `Fix the ${name}`);
      h.message(`a-${name}`, `Please fix the ${name}`, `t-${name}`);
    }
    let boardTurns = 0;
    const protocol = new TaskProtocol({
      tasks: h.tasks,
      repos: { get: () => undefined },
      cards: { listOpen: () => [], snapshot: () => [] },
      broadcastEvent: () => {},
      emit: () => {},
      now: () => h.clock.t,
      boardPage: 2,
      nextTurn: (run) => {
        const turn = setImmediate(() => {
          boardTurns += 1;
          run();
        });
        return () => clearImmediate(turn);
      },
    });
    const home = startHomeAsks({
      tasks: h.tasks,
      taskProtocol: protocol,
      supervisor: {
        askEnding: h.ending,
        inPlaceWork: {
          tagWaits: {
            reader: {
              firstTag: async () => ({ tag: null }),
              firstHoldingAt: async () => undefined,
            },
          },
        },
      },
      repos: { get: () => undefined },
      sourceLocation: {
        isPackaged: true,
        resourcesPath: "/no-app",
        appPath: "/no-app",
        version: "0.8.21",
        computer: "Mac mini",
      },
      starter: null,
      devices: { list: () => [] },
      work: { version: () => undefined },
      ticker: { register: () => () => {}, now: () => h.clock.t },
      broadcast: () => {},
    });
    const answer = await home.board.read();
    home.stop();
    protocol.dispose();
    expect(answer.asks).toHaveLength(5);
    // Five rows, two a page: three turns read them and three more view them.
    expect(boardTurns).toBeGreaterThanOrEqual(6);
  });

  it("ends quietly when the home closes its record while the board is awaited", async () => {
    const h = open();
    h.work("t-dark", "Add a dark theme");
    const refreshed = h.asks.refresh();
    h.asks.dispose();
    h.protocol.dispose();
    h.db.close();
    opened = undefined;
    await expect(refreshed).resolves.toBeUndefined();
    expect(h.moved).toEqual([]);
  });
});
