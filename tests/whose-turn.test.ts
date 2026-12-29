/**
 * Whose turn an open outside issue or pull request is (docs/outside-intake.md, "Whose turn it is").
 * The intent is the approved plan's part for this rule: the turn comes from what happened and never
 * from a label, so a failed, late or overlapping run of an event's script is corrected, an item with
 * no turn label gets one, and a second pass changes nothing.
 */

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { noteFailedChecks } from "../scripts/failed-checks.mjs";
import { turnReader } from "../scripts/intake/turn-facts.mjs";
import { labelChanges, type Turn, turnOfLabels } from "../scripts/intake/whose-turn.mjs";
import { syncWaiting } from "../scripts/intake-labels.mjs";
import { applyMark } from "../scripts/triage-mark.mjs";
import { MOST_CHANGES, recheckTurns, type TurnIndex } from "../scripts/turn-labels.mjs";
import { AUTHOR, CREWMATE_LINE, MAINTAINER, NUMBER, TurnWorld } from "./helpers/turnWorld";

/** What a set of labels says, typed from the page's own table and never taken from the code under test. */
const said = (labels: Iterable<string>): Turn | null => {
  const on = new Set(labels);
  if (on.has("waiting on author")) return "author";
  for (const ours of ["needs triage", "accepted", "needs reproduce", "needs maintainer"])
    if (on.has(ours)) return "us";
  return on.has("pr-welcome") ? "anyone" : null;
};

const summary = () => {
  const page: string[] = [];
  return {
    page,
    core: {
      info: () => undefined,
      setFailed: (why: string) => void page.push(`FAILED ${why}`),
      summary: { addRaw: (text: string) => void page.push(text), write: async () => undefined },
    },
  };
};
type Client = ReturnType<TurnWorld["client"]>;
const recheck = (world: TurnWorld, github: unknown = world.client(), options = {}) =>
  recheckTurns({
    github,
    context: { repo: { owner: "infinitary-labs", repo: "infinitary-apps" } },
    core: summary().core,
    crewmateLine: CREWMATE_LINE,
    now: () => Date.parse(world.now),
    ...options,
  });

/**
 * Whose turn it is by the page's own words, kept event by event and never read from a label or from
 * the rule: `asked` while a request for the author stands, `requiredFails` and `namedFailing` about
 * the newest version alone.
 */
type Expected = {
  requiredFails: boolean;
  /** The failed-check note names a check of the newest version, and no answer of the crew's since took it on. */
  namedFailing: boolean;
  asked: boolean;
  welcome: boolean;
};
const turnOf = (now: Expected) =>
  now.requiredFails || now.namedFailing || now.asked ? "author" : now.welcome ? "anyone" : "us";

type Event = {
  name: string;
  /** Makes the event happen and answers the run of the script GitHub starts for it. */
  happen: (world: TurnWorld) => (github: Client) => Promise<unknown>;
  expect: (now: Expected, world: TurnWorld) => void;
};
const mark = (disposition: string) =>
  `${CREWMATE_LINE}\n\nRead.\n\n<!-- infinitary-triage v1 disposition=${disposition} -->`;
const says = (who: typeof AUTHOR, body: string) => (world: TurnWorld) => {
  const context = world.commentEvent(world.comment(who, body));
  return (github: Client) => applyMark({ github, context, core: summary().core });
};
const synced =
  (sender: typeof AUTHOR, change: (world: TurnWorld) => void) => (world: TurnWorld) => {
    change(world);
    return (github: Client) => syncWaiting({ github, context: world.pullEvent(sender) });
  };
const ciEnds = (conclusion: "success" | "failure") => (world: TurnWorld) => {
  const context = world.runEvent(world.finishCi(conclusion));
  return (github: Client) => noteFailedChecks({ github, context, core: summary().core });
};
const edits = (world: TurnWorld) => {
  world.edits.push({ at: world.now, by: AUTHOR });
};
const reopens = (world: TurnWorld) => {
  world.timeline.push({ type: "ReopenedEvent", at: world.now, by: AUTHOR });
};
const newVersion = (now: Expected, requiredFails: boolean) =>
  Object.assign(now, { requiredFails, namedFailing: false, asked: false });
/**
 * Whether the note labeled the newest version before the newest request and still names a check, as
 * docs/public-ci.md, "The failed-check note", says of a pass that takes the label off after a
 * request. A pass after a note that named nothing by then answers no request.
 */
const noteLabeledBeforeAsk = (world: TurnWorld) => {
  const note = world.comments.findIndex((each) =>
    each.body.startsWith(`<!-- failed-checks sha=${world.head.sha} labeled=yes waits=author`),
  );
  const ask = world.comments.findLastIndex((each) =>
    /disposition=(needs-info|changes-requested)/.test(each.body),
  );
  return note >= 0 && note < ask;
};

const COMMENT: Event = {
  name: "the author comments",
  happen: says(AUTHOR, "It is there now."),
  expect: (now) => {
    now.asked = false;
  },
};
const ACCEPT: Event = {
  name: "the crew accepts it",
  happen: says(MAINTAINER, mark("accepted")),
  expect: (now) => Object.assign(now, { asked: false, namedFailing: false, welcome: false }),
};
const PULL_EVENTS: Event[] = [
  COMMENT,
  ACCEPT,
  {
    name: "the author edits it",
    happen: synced(AUTHOR, edits),
    expect: (now) => {
      now.asked = false;
    },
  },
  {
    name: "the author reopens it",
    happen: synced(AUTHOR, reopens),
    expect: (now) => {
      now.asked = false;
    },
  },
  {
    name: "the author pushes a passing version",
    happen: synced(AUTHOR, (world) => world.push("success")),
    expect: (now) => newVersion(now, false),
  },
  {
    name: "the author pushes a version whose required check fails",
    happen: synced(AUTHOR, (world) => world.push("failure")),
    expect: (now) => newVersion(now, true),
  },
  {
    name: "a maintainer reruns the required check and it passes",
    happen: synced(MAINTAINER, (world) => {
      world.head.states[1] = "success";
    }),
    expect: (now) => {
      now.requiredFails = false;
    },
  },
  {
    name: "the crew asks for changes",
    happen: says(MAINTAINER, mark("changes-requested")),
    expect: (now) => {
      now.asked = true;
    },
  },
  {
    name: "ci fails",
    happen: ciEnds("failure"),
    expect: (now) => {
      now.namedFailing = true;
    },
  },
  {
    name: "ci passes",
    happen: ciEnds("success"),
    expect: (now, world) => {
      if (noteLabeledBeforeAsk(world)) now.asked = false;
      now.namedFailing = false;
    },
  },
  {
    name: "the crew pushes an update",
    happen: synced(MAINTAINER, (world) => {
      world.comment(
        MAINTAINER,
        `Brought up to date.\n<!-- infinitary-crew-update v1 from=${world.head.sha} to=${world.nextSha()} -->`,
      );
      world.push("success");
    }),
    expect: (now) => newVersion(now, false),
  },
];
const ISSUE_EVENTS: Event[] = [
  COMMENT,
  ACCEPT,
  {
    name: "the author edits it",
    // An edit of an issue starts none of the label scripts.
    happen: (world) => {
      edits(world);
      return async () => undefined;
    },
    expect: (now) => {
      now.asked = false;
    },
  },
  {
    name: "the author reopens it",
    // Nor does a reopening of an issue.
    happen: (world) => {
      reopens(world);
      return async () => undefined;
    },
    expect: (now) => {
      now.asked = false;
    },
  },
  {
    name: "the crew asks for facts",
    happen: says(MAINTAINER, mark("needs-info")),
    expect: (now) => Object.assign(now, { asked: true, welcome: false }),
  },
  {
    name: "the crew welcomes a pull request",
    happen: says(MAINTAINER, mark("pr-welcome")),
    expect: (now) => Object.assign(now, { asked: false, welcome: true }),
  },
];

/** How an event's run went: as it should, its label writes lost, or its label writes made only after the next event's run. */
const RUNS = ["whole", "lost", "overlapped"] as const;
type RunKind = (typeof RUNS)[number];

/** Plays events in order, each with its run, and answers the item with the turn it should end on. */
async function play(kind: "issue" | "pull", steps: readonly { event: Event; run: RunKind }[]) {
  const world = new TurnWorld(kind);
  const now: Expected = { requiredFails: false, namedFailing: false, asked: false, welcome: false };
  let held: (() => void)[] = [];
  for (const { event, run } of steps) {
    world.tick();
    const script = event.happen(world);
    event.expect(now, world);
    const mine: (() => void)[] = [];
    await script(world.client(run === "whole" ? undefined : mine));
    for (const write of held) write();
    held = run === "overlapped" ? mine : [];
  }
  for (const write of held) write();
  world.tick();
  return { world, expected: turnOf(now) };
}

/** Every order of `steps` from none to `most` long. */
function* orders<T>(
  steps: readonly T[],
  most: number,
  so: readonly T[] = [],
): Generator<readonly T[]> {
  yield so;
  if (so.length < most) for (const step of steps) yield* orders(steps, most, [...so, step]);
}

/** The longest order with every kind of run, and the longest with every run whole. */
const LONGEST = 3;
const LONGEST_WHOLE = 4;
const story = (steps: readonly { event: Event; run: RunKind }[]) =>
  steps.map(({ event, run }) => `${event.name} (${run})`).join(", then ");

describe("whose turn it is, bounded: every order of up to three events with each run whole, lost or overlapped, and of four with whole runs", () => {
  // Rule, from the page: whatever order the events came in and whatever became of their runs, one
  // recheck leaves the labels saying whose turn it is, and a second writes no label.
  it.each([
    ["issue", ISSUE_EVENTS],
    ["pull", PULL_EVENTS],
  ] as const)(
    "holds for every %s, and the events' own scripts alone leave some wrong",
    async (kind, events) => {
      const steps = events.flatMap((event) => RUNS.map((run) => ({ event, run })));
      const wrong: string[] = [];
      const before = { whole: 0, lostOrOverlapped: 0 };
      let cases = 0;
      const whole = steps.filter(({ run }) => run === "whole");
      const longer = [...orders(whole, LONGEST_WHOLE)].filter((order) => order.length > LONGEST);
      for (const order of [...orders(steps, LONGEST), ...longer]) {
        cases++;
        const { world, expected } = await play(kind, order);
        if (said(world.labels) !== expected)
          before[order.every(({ run }) => run === "whole") ? "whole" : "lostOrOverlapped"]++;
        await recheck(world);
        const after = said(world.labels);
        if (after !== expected) wrong.push(`${story(order)}: ${after}, not ${expected}`);
        const writes = world.labelWrites;
        await recheck(world);
        if (world.labelWrites !== writes) wrong.push(`${story(order)}: a second recheck wrote`);
      }
      expect(wrong.slice(0, 5), `${wrong.length} of ${cases}`).toEqual([]);
      const each = events.length * RUNS.length;
      expect(cases).toBe(1 + each + each ** 2 + each ** 3 + events.length ** 4);
      expect(before.whole).toBeGreaterThan(0);
      expect(before.lostOrOverlapped).toBeGreaterThan(0);
    },
    60_000,
  );

  it.each([
    ["issue", ISSUE_EVENTS],
    ["pull", PULL_EVENTS],
  ] as const)(
    "is right one recheck after an event ran over a recheck of an %s",
    async (kind, events) => {
      const steps = events.flatMap((event) => RUNS.map((run) => ({ event, run })));
      for (const first of steps)
        for (const during of events) {
          const { world } = await play(kind, [first]);
          const late: (() => void)[] = [];
          await recheck(world, world.client(late));
          const now = await play(kind, [first, { event: during, run: "whole" }]);
          world.tick();
          await during.happen(world)(world.client());
          for (const write of late) write();
          await recheck(world);
          expect(said(world.labels), story([first, { event: during, run: "whole" }])).toBe(
            now.expected,
          );
        }
    },
  );
});

describe("the facts, read from what GitHub answers", () => {
  const read = (world: TurnWorld, github: unknown = world.client()) =>
    turnReader({
      github,
      owner: "infinitary-labs",
      repo: "infinitary-apps",
      crewmateLine: CREWMATE_LINE,
    }).one(NUMBER);
  const BOT = { login: "github-actions[bot]", id: 41898282, type: "Bot" };
  const asks = mark("needs-info");

  it("counts a mark from an account that can write or a crew reply of GitHub's side, and from nobody else", async () => {
    const marksFrom = async (user: typeof AUTHOR, body: string) => {
      const world = new TurnWorld("issue");
      world.comment(user, body);
      return (await read(world))!.facts.marks!.map((each) => each.disposition);
    };
    expect(await marksFrom(MAINTAINER, asks)).toEqual(["needs-info"]);
    expect(await marksFrom(BOT, asks)).toEqual(["needs-info"]);
    // GitHub names a workflow's comments by one account, whatever workflow wrote them.
    expect(await marksFrom(BOT, asks.replace(CREWMATE_LINE, "A check's note."))).toEqual([]);
    expect(await marksFrom(AUTHOR, asks)).toEqual([]);
    expect(await marksFrom({ login: "drive-by", id: 55555, type: "User" }, asks)).toEqual([]);
  });

  /** The turn a recheck leaves the labels saying, a minute after `answer` followed a request. */
  const turnAfter = async (kind: "issue" | "pull", answer: (world: TurnWorld) => void) => {
    const world = new TurnWorld(kind);
    world.tick();
    const words = world.comment(AUTHOR, "It fails on every start.");
    world.tick();
    world.comment(MAINTAINER, mark(kind === "pull" ? "changes-requested" : "needs-info"));
    expect(words.edits).toEqual([]);
    world.tick();
    answer(world);
    await recheck(world);
    return said(world.labels);
  };
  const editedBy = (text: Pick<TurnWorld, "edits">, world: TurnWorld, by: typeof AUTHOR) =>
    void text.edits.push({ at: world.now, by });

  it.each([
    ["the description", (world: TurnWorld): Pick<TurnWorld, "edits"> => world],
    ["a comment of theirs", (world: TurnWorld) => world.comments[0]!],
  ])(
    "takes the author's edit of %s for an answer, a maintainer's later edit or not, and a maintainer's alone for none",
    async (_, textOf) => {
      const by = (...editors: (typeof AUTHOR)[]) =>
        turnAfter("issue", (world) => {
          for (const editor of editors) {
            editedBy(textOf(world), world, editor);
            world.tick();
          }
        });
      expect(await by(AUTHOR)).toBe("us");
      expect(await by(AUTHOR, MAINTAINER)).toBe("us");
      expect(await by(MAINTAINER)).toBe("author");
    },
  );

  it("takes the author's new title for an answer, and a maintainer's for none", async () => {
    const renamed = (by: typeof AUTHOR) => (world: TurnWorld) =>
      void world.timeline.push({ type: "RenamedTitleEvent", at: world.now, by });
    for (const kind of ["issue", "pull"] as const) {
      expect(await turnAfter(kind, renamed(AUTHOR)), kind).toBe("us");
      expect(await turnAfter(kind, renamed(MAINTAINER)), kind).toBe("author");
    }
  });

  it("takes a force push back to a version older than the request for an answer", async () => {
    // The version arrived before the request, so only the force push itself says when it came back.
    const pushedBack = (world: TurnWorld) =>
      void world.timeline.push({ type: "HeadRefForcePushedEvent", at: world.now, by: AUTHOR });
    expect(await turnAfter("pull", () => undefined)).toBe("author");
    expect(await turnAfter("pull", pushedBack)).toBe("us");
  });

  it("reads back past an item's newest hundred comments", async () => {
    const world = new TurnWorld("issue");
    const older = { ...world.node().comments };
    world.comment(MAINTAINER, asks);
    older.nodes = world.node().comments.nodes;
    world.comments.length = 0;
    const github = world.client();
    const queries: string[] = [];
    const paged = {
      ...github,
      graphql: async (query: string) => {
        queries.push(query);
        const answer = await github.graphql(query);
        const item = answer.repository!.issueOrPullRequest!;
        item.comments = query.includes('before: "cursor-1"')
          ? older
          : {
              ...item.comments,
              pageInfo: { hasPreviousPage: true, startCursor: "cursor-1" as never },
            };
        return answer;
      },
    };
    expect((await read(world, paged))!.facts.marks!.map((each) => each.disposition)).toEqual([
      "needs-info",
    ]);
    expect(queries.length).toBe(2);
  });

  it("answers for no pull request from the project's own branches, and none based on the registry", async () => {
    const world = new TurnWorld("pull");
    const node = world.node();
    for (const change of [{ isCrossRepository: false }, { baseRefName: "registry" }]) {
      const github = {
        ...world.client(),
        graphql: async () => ({ repository: { issueOrPullRequest: { ...node, ...change } } }),
      };
      expect(await read(world, github)).toBeNull();
    }
  });
});

describe("the labels", () => {
  it("say a turn after one correction from any set of them, and keep every other label", () => {
    // Bounded check: every set of the intake labels, toward every turn.
    const all = [
      "needs triage",
      "waiting on author",
      "accepted",
      "needs reproduce",
      "needs maintainer",
      "pr-welcome",
      "bug",
    ];
    for (let subset = 0; subset < 2 ** all.length; subset++)
      for (const turn of ["us", "author", "anyone"] as const) {
        const labels = all.filter((_, at) => subset & (2 ** at));
        const { add, remove } = labelChanges(labels, turn);
        const after = [...labels.filter((name) => !remove.includes(name)), ...add];
        expect(turnOfLabels(labels), labels.join(", ")).toBe(said(labels));
        const what = `${labels.join(", ")} toward ${turn}`;
        expect(said(after), what).toBe(turn);
        expect(after.includes("bug"), what).toBe(labels.includes("bug"));
        if (labels.includes("pr-welcome")) expect(after.includes("pr-welcome"), what).toBe(true);
        if (said(labels) === turn) expect([...add, ...remove], what).toEqual([]);
      }
  });
});

describe("a recheck of every open item", () => {
  const dirs: string[] = [];
  afterEach(() => {
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
  });
  /** An item that waits on its author by its last reply, and carries no turn label. */
  const unlabeled = () => {
    const world = new TurnWorld("issue");
    world.comment(MAINTAINER, mark("needs-info"));
    world.labels.clear();
    world.tick();
    return world;
  };
  /** GitHub's answers for `count` copies of an item, numbered from 1; a write to a number in `refuses` fails. */
  const many = (world: TurnWorld, count: number, refuses: number[] = []) => {
    const github = world.client();
    const wrote: number[] = [];
    const node = (number: number) => ({ ...world.node(), number });
    const nodes = Array.from({ length: count }, (_, at) => node(at + 1));
    return {
      wrote,
      github: {
        ...github,
        graphql: async (query: string) => {
          const one = query.match(/issueOrPullRequest\(number: (\d+)\)/);
          const page = { pageInfo: { hasNextPage: false, endCursor: null }, nodes };
          return {
            rateLimit: { cost: 2, remaining: 870 },
            repository: one
              ? { issueOrPullRequest: node(Number(one[1])) }
              : { issues: page, pullRequests: { ...page, nodes: [] } },
          };
        },
        rest: {
          ...github.rest,
          issues: {
            ...github.rest.issues,
            addLabels: async ({ issue_number }: { issue_number: number }) => {
              if (refuses.includes(issue_number)) throw new Error("Server Error");
              wrote.push(issue_number);
              return { data: {} };
            },
          },
        },
      },
    };
  };

  it("shows what it would correct and writes no label in a dry run", async () => {
    const world = unlabeled();
    const { page, core } = summary();
    expect((await recheck(world, world.client(), { dryRun: true, core })).corrected).toEqual([
      { number: NUMBER, to: "author" },
    ]);
    expect(world.labelWrites).toBe(0);
    expect(page.join("\n")).toContain(
      "Labels it would correct, in a run that writes nothing: 1: #50 (author)",
    );
  });

  it("counts each side with the item waiting longest, and saves the index the round's list reads", async () => {
    const world = unlabeled();
    const dir = mkdtempSync(join(tmpdir(), "whose-turn-"));
    dirs.push(dir);
    const { page, core } = summary();
    const now = Date.parse("2026-12-27T15:00:00Z");
    await recheck(world, world.client(), {
      core,
      now: () => now,
      indexPath: join(dir, "turns.json"),
    });
    // The request was made as the item was filed, 7 days before.
    expect(page.join("\n")).toContain(
      "| Us | 0 | none |\n| Its author | 1 | #50, 7 days |\n| Anyone | 0 | none |",
    );
    const index = JSON.parse(readFileSync(join(dir, "turns.json"), "utf8")) as TurnIndex;
    expect(index).toEqual({
      readAt: "2026-12-27T15:00:00.000Z",
      items: [
        {
          number: NUMBER,
          turn: "author",
          why: "asked",
          since: "2026-12-20T15:00:00.000Z",
          head: null,
          actAt: null,
        },
      ],
    });
  });

  it("goes on past an item GitHub refuses, and fails the run at its end", async () => {
    const { github, wrote } = many(unlabeled(), 3, [2]);
    const { page, core } = summary();
    const done = await recheck(unlabeled(), github, { core });
    expect(wrote).toEqual([1, 3]);
    expect(done.failed).toEqual([2]);
    expect(page.join("\n")).toContain("FAILED 1 items");
  });

  it("goes on past an item GitHub refuses to read, names it, and still saves the index of the rest", async () => {
    const world = unlabeled();
    const { github, wrote } = many(world, 3);
    const graphql = async (query: string) => {
      const answer = await github.graphql(query);
      const nodes = answer.repository.issues?.nodes ?? [];
      // Its author may be a writer, so it alone needs the read GitHub refuses.
      if (nodes[1])
        Object.assign(nodes[1], {
          authorAssociation: "CONTRIBUTOR",
          author: { __typename: "User", login: "renamed-away" },
        });
      return answer;
    };
    const allowed = github.rest.repos.getCollaboratorPermissionLevel;
    const repos = {
      ...github.rest.repos,
      getCollaboratorPermissionLevel: async (params: { username: string }) => {
        if (params.username === "renamed-away") throw new Error("Not Found");
        return allowed(params);
      },
    };
    const dir = mkdtempSync(join(tmpdir(), "whose-turn-"));
    dirs.push(dir);
    const indexPath = join(dir, "turns.json");
    const { page, core } = summary();
    const refusing = { ...github, graphql, rest: { ...github.rest, repos } };
    const done = await recheck(world, refusing, { core, indexPath });
    expect(wrote).toEqual([1, 3]);
    expect(done.failed).toEqual([2]);
    expect(page.join("\n")).toContain("Not read or written: #2.");
    expect(page.join("\n")).toContain("FAILED 1 items");
    const index = JSON.parse(readFileSync(indexPath, "utf8")) as TurnIndex;
    expect(index.items.map((item) => item.number)).toEqual([1, 3]);
  });

  it("reads an item whose author deleted their account, asking GitHub nothing about no login", async () => {
    const { github, wrote } = many(unlabeled(), 1);
    const world = unlabeled();
    const ghost = {
      ...world.node(),
      number: 1,
      author: null,
      comments: {
        ...world.node().comments,
        nodes: [
          ...world.node().comments.nodes,
          { ...world.node().comments.nodes[0]!, author: null },
        ],
      },
    };
    const asked: string[] = [];
    const repos = {
      ...github.rest.repos,
      getCollaboratorPermissionLevel: async (params: { username: string }) => {
        asked.push(params.username);
        return github.rest.repos.getCollaboratorPermissionLevel(params);
      },
    };
    const graphql = async (query: string) =>
      query.includes("issueOrPullRequest")
        ? { repository: { issueOrPullRequest: ghost } }
        : {
            rateLimit: { cost: 1, remaining: 900 },
            repository: {
              issues: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [ghost] },
              pullRequests: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
            },
          };
    const done = await recheck(world, { ...github, graphql, rest: { ...github.rest, repos } });
    expect(done.failed).toEqual([]);
    expect(wrote).toEqual([1]);
    expect(asked).toEqual([MAINTAINER.login]);
  });

  it("relabels no more than its cap in a run, and says how many it left", async () => {
    const { github, wrote } = many(unlabeled(), MOST_CHANGES + 5);
    expect((await recheck(unlabeled(), github)).left).toBe(5);
    expect(wrote.length).toBe(MOST_CHANGES);
  });
});
