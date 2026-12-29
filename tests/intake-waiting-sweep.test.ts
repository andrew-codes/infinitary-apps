import { describe, expect, it } from "vitest";
import type { Work } from "../scripts/intake/outside-issue.mjs";
import type { ShippedIn } from "../scripts/intake/public-release.mjs";
import { sweep } from "../scripts/intake/waiting-sweep.mjs";

/**
 * What the day's first round asks for (docs/outside-intake.md, "Thanked on GitHub"), from the
 * approved plan: it "answers what GitHub could not, such as a merged fix with no line, and asks the
 * first mate to drop waiting tasks whose item is labeled released"; and from the report it covers, a
 * waiting task filed with no tag to wait for must not wait for good.
 */

const NOW = Date.parse("2026-12-27T20:00:00Z");
const repo = "infinitary-labs/infinitary-apps";
const GO = "Waiting for the first mate’s go · since Dec 27, 10:46 AM";
const task = (key: string, title: string, waiting = GO, status = "open") => ({
  key,
  status,
  title,
  waiting,
});
const work = (over: Partial<Work["lines"][number]>[], broken = false): Work => ({
  lines: over.map((each) => ({
    part: null,
    of: null,
    app: null,
    commit: "a".repeat(40),
    committedAt: "2026-12-27T08:00:00Z",
    ...each,
  })),
  broken,
});
const asks = (
  tasks: ReturnType<typeof task>[],
  {
    closed = [] as number[],
    open = [] as number[],
    lines = new Map<number, Work>(),
    appOf = (line: Work["lines"][number]): ShippedIn => line.app ?? "desktop",
  } = {},
) =>
  sweep(
    {
      "sweep-waiting-1": { tasks },
      "sweep-released-1": {
        items: [
          ...closed.map((number) => ({ number, state: "closed" })),
          ...open.map((number) => ({ number, state: "open" })),
        ],
      },
    },
    { repo, now: NOW, work: lines, appOf },
  );

describe("the day's first round", () => {
  it("drops the waiting task of a thanked item, and never one that also holds another", () => {
    const tasks = [
      task("INF-1", "Wait on issue #2134 and reply when its work ends"),
      task(
        "INF-2",
        "Reply on pull request #1897 when its release ships",
        "Waiting for a tag holding INF-9",
      ),
      task("INF-3", "Wait on issue #2134 and issue #2135", "Waiting for INF-9"),
      task("INF-4", "Wait on issue #2136 and reply when its work ends", "Waiting for INF-9"),
      task("INF-5", "Wait on issue #1897 and reply when its work ends", GO, "running"),
    ];
    // #2136 was thanked and reopened since, so its work goes on.
    expect(asks(tasks, { closed: [2134, 1897], open: [2136] })).toEqual({
      drop: ["INF-1", "INF-2"],
      rounds: [],
      unnamed: [],
    });
  });

  it("asks for a round on each finished one GitHub does not answer, and leaves it the rest", () => {
    const tasks = [
      task("INF-1", "Wait on issue #1 and reply when its work ends"),
      task("INF-2", "Wait on issue #2 and reply when its work ends"),
      task("INF-3", "Wait on issue #3 and reply when its work ends"),
      task("INF-4", "Wait on issue #4 and reply when its work ends"),
      task("INF-5", "Wait on issue #5 and reply when its work ends"),
      task("INF-6", "Wait on issue #6 and reply when its work ends"),
      task(
        "INF-7",
        "Wait on issue #7 and reply when its work ends",
        "Waiting for INF-20614 (not started)",
      ),
      task("INF-8", "Tell the reporter how their request ended"),
    ];
    const lines = new Map([
      [2, work([{}])],
      [3, work([{ part: 1, of: 2 }])],
      [4, work([{ committedAt: "2026-12-20T08:00:00Z" }])],
      [5, work([{}], true)],
      // The App Store can take weeks to offer the version that holds it.
      [6, work([{ app: "iPhone", committedAt: "2026-12-01T08:00:00Z" }])],
    ]);
    expect(asks(tasks, { lines })).toEqual({
      drop: [],
      rounds: [["INF-1", "INF-3", "INF-4", "INF-5", "INF-8"]],
      unnamed: ["INF-8"],
    });
  });

  it("takes Android work itself, and leaves iPhone work to GitHub though its line names no app", () => {
    const old = "2026-12-01T08:00:00Z";
    const ios = "b".repeat(40);
    const lines = new Map([
      [1, work([{ app: "Android" }])],
      [
        2,
        work([
          { part: 1, of: 2, app: "iPhone" },
          { part: 2, of: 2, app: "Android" },
        ]),
      ],
      [3, work([{ commit: ios, committedAt: old }])],
      [4, work([{ committedAt: old }])],
    ]);
    const tasks = [1, 2, 3, 4].map((n) => task(`INF-${n}`, `Wait on issue #${n}`));
    const appOf = (line: Work["lines"][number]): ShippedIn =>
      line.app ?? (line.commit === ios ? "iPhone" : "desktop");
    expect(asks(tasks, { lines, appOf }).rounds).toEqual([["INF-1", "INF-2", "INF-4"]]);
  });

  it("passes over a task the search found by some of the words alone", () => {
    const found = (key: string, title: string, snippet: string) => ({
      ...task(key, title),
      match: { in: "goal", snippet },
    });
    const tasks = [
      found("INF-1", "Wait on issue #1", 'docs/outside-intake.md, "When the work ends", says.'),
      found("INF-2", "Fix issue #2 before its release ends", "when a run ends, the work goes on"),
      found("INF-3", "Fix issue #3 before its release ends", "when a run ends, the work goes on"),
    ];
    expect(asks(tasks, { closed: [2] })).toEqual({ drop: [], rounds: [["INF-1"]], unnamed: [] });
  });

  it("splits a backlog into rounds of 20", () => {
    const tasks = Array.from({ length: 41 }, (_, i) =>
      task(`INF-${i + 1}`, `Wait on issue #${i + 1}`),
    );
    expect(asks(tasks).rounds?.map((keys) => keys.length)).toEqual([20, 20, 1]);
  });

  it("asks for each page before it answers, and refuses a refused or missing list", () => {
    const first = { tasks: [], next: "eyJza2lwIjo0OH0" };
    const at = (answers: Parameters<typeof sweep>[0]) =>
      sweep(answers, { repo, now: NOW, work: new Map() }).reads?.map(({ file, command }) => [
        file,
        command,
      ]);
    expect(at({ "sweep-waiting-1": first })).toEqual([
      ["sweep-waiting-2", "infinitary-task-axi tasks --next eyJza2lwIjo0OH0 --limit 100"],
    ]);
    const page = Array.from({ length: 100 }, (_, i) => ({ number: i + 1, state: "closed" }));
    expect(at({ "sweep-waiting-1": { tasks: [] }, "sweep-released-1": { items: page } })).toEqual([
      [
        "sweep-released-2",
        "infinitary-forge-axi read --path '/repos/infinitary-labs/infinitary-apps/issues?labels=released&state=closed&since=2026-11-27T00:00:00Z&per_page=100&page=2' --fields number --fields state",
      ],
    ]);
    expect(() => at({ "sweep-waiting-1": { result: "Read again." } })).toThrow("read it again");
  });
});
