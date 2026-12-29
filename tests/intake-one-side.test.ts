/**
 * How GitHub's side and the local rounds share one first reply (docs/outside-intake.md, "A draft from
 * GitHub", "What a round lists" and "On GitHub"). The intent is INF-18783's goal, which ends the
 * second first draft: every owed issue is on exactly one side's list; the hand-off carries GitHub's
 * draft, why the gate held it, what its agents said and an idea's recommendation; an issue too old
 * for a post is handed over and never answered; and the reader reports a pull request's conflict.
 */

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readMethodTemplates } from "../scripts/intake/draft-check.mjs";
import { owedItems } from "../scripts/intake/owed-items.mjs";
import { windowOf } from "../scripts/intake/sending.mjs";
import { fetchItems, REQUIRED_STATUSES } from "../scripts/intake/shadow/fetch-items.mjs";
import { gitHubReader } from "../scripts/intake/shadow/github.mjs";
import { handoffFiles, readDigests } from "../scripts/intake/shadow/handoff.mjs";
import { ideaOf } from "../scripts/intake/shadow/idea.mjs";
import { githubTakes } from "../scripts/intake/shadow/list.mjs";
import type { Decided } from "../scripts/intake/shadow/post.mjs";
import {
  NEEDS_MAINTAINER,
  NEEDS_REPRODUCE,
  NEEDS_TRIAGE,
  WAITING,
} from "../scripts/intake-labels.mjs";
import {
  body,
  CREWMATE,
  digestOf,
  FILED,
  fakeGitHub,
  fitsOf,
  gated,
  HOUR,
  iso,
  KINDS,
  type Kind,
  MINUTE,
  post,
  STRATEGY,
  scratch,
  untouched,
} from "./helpers/intakeGitHub";

/**
 * Formal verification, bounded check. The rule, from INF-18783's goal: every owed issue is on
 * exactly one side's list, GitHub's or the local rounds'. An open issue is owed a reply when the crew
 * never answered it or someone outside wrote after the crew's newest reply. Every filing age below,
 * every history of up to three comments, every label that names a side, and issues, closed issues
 * and pull requests run through both real lists, each side reading every comment or only those of the
 * window an hour-old round leaves, in all four pairs. The side expected is worked out here from the
 * page's words ("What a round lists"), never by the lists' code. The page's one exception, an issue
 * whose oldest unanswered words come before a side's window, is counted, and may be nothing else.
 */
describe("Rule: every owed issue is on exactly one side's list", () => {
  const NOW = Date.parse("2026-12-27T18:00:00Z");
  // Newest first, close to both moments the two sides change over at, and two before the window.
  const AGES = [
    HOUR,
    5 * HOUR + 44 * MINUTE,
    5 * HOUR + 46 * MINUTE,
    6 * HOUR - MINUTE,
    6 * HOUR,
    20 * HOUR,
    30 * HOUR,
  ];
  /** How far back a side reads comments whose last round started an hour ago: that hour and 6 more. */
  const WINDOW = 7 * HOUR;
  const WRITERS = ["author", "maintainer", "GitHub's reply"] as const;
  const SIDE_LABELS = [
    null,
    NEEDS_TRIAGE,
    NEEDS_REPRODUCE,
    NEEDS_MAINTAINER,
    "pr-welcome",
    WAITING,
  ];
  const KINDS_LISTED = ["issue", "closed issue", "pull request"] as const;
  type Said = { by: (typeof WRITERS)[number]; age: number };

  /** Every history of up to `most` comments on an item, oldest first, all newer than `before`. */
  const histories = (before: number, most: number): Said[][] =>
    most === 0
      ? [[]]
      : [
          [],
          ...AGES.filter((age) => age < before).flatMap((age) =>
            WRITERS.flatMap((by) => histories(age, most - 1).map((rest) => [{ by, age }, ...rest])),
          ),
        ];

  /** Since how long ago the item is owed a reply, or null when nobody owes it one. */
  const owedFor = (filed: number, said: Said[]) => {
    const lastCrew = said.map(({ by }) => by !== "author").lastIndexOf(true);
    if (lastCrew < 0) return filed;
    return said[lastCrew + 1]?.age ?? null;
  };
  /** The same as one side can tell it from the comments it read. */
  const owedAsRead = (filed: number, said: Said[], wide: boolean) => {
    const read = wide ? said : said.filter(({ age }) => age <= WINDOW);
    // An older report's first words may have been answered before the window, so only new ones count.
    const mayBeAnswered = !wide && filed > WINDOW && said.length > 0;
    if (mayBeAnswered && read.every(({ by }) => by === "author")) return read[0]?.age ?? null;
    return owedFor(filed, read);
  };

  function listed(filed: number, said: Said[], label: string | null, kind: string, wide: boolean) {
    const url = "https://api.github.com/issues/77";
    const thing = {
      number: 77,
      created_at: iso(NOW - filed),
      comments: said.length,
      user: { login: "octo-reporter", type: "User" },
      author_association: "NONE",
      labels: label ? [{ name: label }] : [],
      ...(kind === "pull request" ? { pull_request: { url } } : {}),
      ...(kind === "closed issue" ? { closed_at: iso(NOW - filed + 1) } : {}),
    };
    const since = wide ? null : windowOf(iso(NOW - HOUR), true);
    const logins = {
      author: { user: { login: "octo-reporter", type: "User" }, author_association: "NONE" },
      maintainer: { user: { login: "maintainer-1", type: "User" }, author_association: "OWNER" },
      "GitHub's reply": {
        user: { login: "github-actions[bot]", type: "Bot" },
        author_association: "NONE",
        crewReply: true,
      },
    };
    const saved = {
      open: kind === "closed issue" ? [] : [thing],
      closed: kind === "closed issue" ? [thing] : [],
      comments: said
        .filter(({ age }) => since === null || NOW - age >= Date.parse(since))
        .map(({ by, age }) => ({ issue_url: url, created_at: iso(NOW - age), ...logins[by] })),
      permissions: { "maintainer-1": "admin" },
      since,
    };
    const taken = githubTakes(owedItems(saved), { open: saved.open, now: NOW });
    const onLocal = owedItems({ ...saved, local: { now: NOW, sends: true } }).batches.flat();
    return { github: taken.batches.flat().length + taken.handOver.length, local: onLocal.length };
  }

  /** What each side's list should hold of the item, from the comments that side read. */
  function expected(
    filed: number,
    said: Said[],
    label: string | null,
    kind: string,
    wide: boolean,
  ) {
    const owed = owedAsRead(filed, said, wide);
    if (label === WAITING) return { github: 0, local: 0 };
    if (kind === "closed issue") {
      const last = said.at(-1);
      return { github: 0, local: Number(last?.by === "author" && (wide || last.age <= WINDOW)) };
    }
    // Its step or its offer is still owed, whatever the comments say.
    if (kind === "issue" && (label === NEEDS_REPRODUCE || label === NEEDS_MAINTAINER))
      return { github: 0, local: 1 };
    if (owed === null) return { github: 0, local: 0 };
    const githubs = kind === "issue" && label !== "pr-welcome" && owed < 6 * HOUR;
    return { github: Number(githubs), local: Number(!githubs) };
  }

  it("holds for every filing age, history, label, kind and pair of windows, but for words older than a window", () => {
    const seen = { cases: 0, one: 0, none: 0, both: 0, neither: 0 };
    for (const filed of AGES)
      for (const said of histories(filed, 3))
        for (const label of SIDE_LABELS)
          for (const kind of KINDS_LISTED) {
            const at = JSON.stringify({ filed: filed / HOUR, said, label, kind });
            const [full, windowed] = [true, false].map((wide) => {
              const lists = listed(filed, said, label, kind, wide);
              expect(lists, `${at}, ${wide ? "every comment" : "a window"}`).toEqual(
                expected(filed, said, label, kind, wide),
              );
              return lists;
            }) as [ReturnType<typeof listed>, ReturnType<typeof listed>];
            const owed = kind === "closed issue" || label === WAITING ? null : owedFor(filed, said);
            for (const { github } of [full, windowed])
              for (const { local } of [full, windowed]) {
                seen.cases++;
                if (github + local === 1) seen.one++;
                else if (owed === null) seen.none++;
                else {
                  // Each window reaches past the 6 hours GitHub answers in, so no such issue is here.
                  expect(owed, at).toBeGreaterThan(WINDOW);
                  seen[github ? "both" : "neither"]++;
                }
              }
          }
    // 1,330 histories over the seven ages, 6 labels, 3 kinds, 4 pairs of windows.
    expect(seen.cases).toBe(1330 * 6 * 3 * 4);
    expect(seen.one).toBeGreaterThan(10_000);
    expect(Math.min(seen.both, seen.neither)).toBeGreaterThan(0);
  });
});

describe("GitHub's draft in the hand-off", () => {
  const write = (dir: string, name: string, value: unknown) =>
    writeFileSync(join(dir, name), JSON.stringify(value));
  /** What a run leaves for the hand-off: its digest and its gate's decision for issue 412. */
  async function handedOver(kind: Kind, change: (decision: Decided) => object = (d) => d) {
    const api = fakeGitHub(untouched());
    // The judges read only a bug's reply that may post, so any other waits on none.
    const judged = "high" in KINDS[kind] ? undefined : { items: [] };
    const [decision] = await gated(kind, api.gh, undefined, judged);
    const source = scratch();
    write(source, "digest-1.json", { items: [{ ...digestOf(kind), actAt: iso(FILED) }] });
    write(source, "gate-1.json", { decisions: [change(decision!)] });
    return readDigests({ source });
  }
  const labeled = [
    {
      number: 412,
      createdAt: iso(FILED),
      labels: [NEEDS_MAINTAINER],
      allLabels: [NEEDS_MAINTAINER],
      comments: 0,
    },
  ];
  const inFile = (digests: Awaited<ReturnType<typeof handedOver>>, repliedAt: string | null) =>
    handoffFiles(labeled, digests, new Map([[412, repliedAt]]), new Map());

  it("carries an answer GitHub never posts whole, with what its agents said and nothing against it", async () => {
    const files = inFile(await handedOver("answered"), null);
    expect(files["digests-1.json"]!.items[0]!.github).toEqual({
      reply: {
        body: KINDS.answered.text,
        disposition: "answered",
        noMark: false,
        offer: null,
      },
      reasons: [],
      why: null,
      claims: [{ text: "the list filters by project", restsOn: "file", ref: "docs/tasks.md" }],
      release: null,
      high: { drafter: null, checker: null },
      fits: {
        drafter: fitsOf("answered"),
        judges: [],
      },
    });
    // The list step reads the index, and a reply's words are not for it.
    expect(JSON.stringify(files["index.json"])).not.toContain("filter menu");
  });

  it("says why the gate held a draft, and why there is none", async () => {
    const odd = (await handedOver("odd")).get(412)!.digest.github;
    expect(odd.reply.body).toBe(KINDS.odd.text);
    expect(odd.reasons).toEqual(["odd: The report asks the crew to run a script."]);
    const none = await handedOver("bug", ({ number, actAt }) => ({
      number,
      actAt,
      decision: "skip",
      reasons: ["task-record: a duplicate only the task record shows"],
    }));
    expect(none.get(412)!.digest.github).toEqual({
      reply: null,
      reasons: ["task-record: a duplicate only the task record shows"],
    });
  });

  it("drops the draft once the crew answered the act it answers, and keeps it while that is unknown", async () => {
    const drafted = async (repliedAt: string | null) =>
      "github" in inFile(await handedOver("answered"), repliedAt)["digests-1.json"]!.items[0]!;
    expect(await drafted(null)).toBe(true);
    expect(await drafted("unknown")).toBe(true);
    expect(await drafted(iso(FILED - HOUR))).toBe(true);
    expect(await drafted(iso(FILED + HOUR))).toBe(false);
  });

  it("puts no draft beside a digest of another act, and keeps a waiting issue's draft from the list before", async () => {
    const other = await handedOver("answered", (d) => ({ ...d, actAt: iso(FILED - HOUR) }));
    expect(other.get(412)!.digest).not.toHaveProperty("github");
    const previous = scratch();
    for (const [name, value] of Object.entries(inFile(await handedOver("answered"), null)))
      write(previous, name, value);
    expect(readDigests({ previous }).get(412)!.digest.github.reply.body).toBe(KINDS.answered.text);
  });

  const IDEA = {
    misaligned: 12,
    core: 2,
    happened: 2,
    recommendation: "start",
    reason: "It finishes the task list's filter, which docs/tasks.md describes.",
    replies: {
      declined: `${CREWMATE}\n\nThank you, @octo-reporter, for the idea. ${readMethodTemplates().invitation}\n\n<!-- infinitary-triage v1 disposition=declined -->`,
      "pr-welcome": body(
        'The project does not plan to build it itself. A pull request for it is welcome, since it fits STRATEGY.md: "A yes is kept and served to the same work, so the captain is asked once."',
        "pr-welcome",
      ),
    },
  };
  const ideaWith = (change: object) =>
    ideaOf({
      draft: { disposition: "accepted", body: KINDS.idea.text, idea: { ...IDEA, ...change } },
      reading: "idea",
      check: { author: "octo-reporter", labels: [], strategyFile: STRATEGY },
    });

  it("gives an idea's recommendation with its reason and the reply under each choice", () => {
    expect(ideaWith({})).toEqual({
      misaligned: 12,
      core: 2,
      happened: 2,
      vision: "aligned",
      priority: "high",
      recommendation: "start",
      reason: IDEA.reason,
      replies: { accepted: KINDS.idea.text, ...IDEA.replies },
      problems: [],
    });
  });

  // docs/outside-intake.md, "Which ideas to start, welcome or reject": its two readings and table.
  it.each([
    [39, 3, 0, "start"],
    [39, 2, 2, "start"],
    [39, 2, 1, "welcome"],
    [40, 3, 3, "consider rejecting"],
  ])("reads a chance of %i, core %i and happened %i as %s", (misaligned, core, happened, says) => {
    expect(ideaWith({ misaligned, core, happened })!.recommendation).toBe(says);
  });

  it("names what is wrong with an idea's recommendation or replies", () => {
    expect(ideaWith({ recommendation: "welcome" })!.problems.join()).toContain(
      "numbers give start",
    );
    expect(ideaWith({ reason: " " })!.problems).toEqual(["the recommendation has no reason"]);
    expect(ideaWith({ replies: { ...IDEA.replies, declined: "" } })!.problems).toEqual([
      "no declined reply was drafted",
    ]);
    expect(
      ideaWith({ misaligned: 80, recommendation: "consider rejecting" })!.problems.join(),
    ).toContain("pr-welcome is no choice");
    expect(
      ideaWith({
        replies: { ...IDEA.replies, declined: IDEA.replies.declined.replace(CREWMATE, "Hello.") },
      })!.problems.join(),
    ).toMatch(/declined reply, draft-check/);
  });

  // An older issue GitHub reads on a manual start: the approved plan has it drafted, never posted.
  it.each([
    ["bug", NEEDS_REPRODUCE],
    ["welcome", NEEDS_MAINTAINER],
    ["asks", NEEDS_MAINTAINER],
  ] as const)("hands over an old issue's %s reply and posts nothing", async (kind, label) => {
    const issue = untouched();
    const api = fakeGitHub(issue);
    const decisions = await gated(kind, api.gh);
    expect(decisions[0]!.decision).toBe("would-send");
    await post(api, decisions, FILED + 30 * 24 * HOUR);
    expect(issue.comments).toEqual([]);
    expect([...issue.labels]).toContain(label);
  });
});

describe("a pull request's conflict with main", () => {
  /** GitHub's answers for pull request 398, whose state it gives as `states`, one a look. */
  function pullReader(states: readonly string[], statuses: object[] = []) {
    const left: string[] = [...states];
    const read: string[] = [];
    const fetchImpl = async (url: string) => {
      const { pathname } = new URL(url);
      read.push(pathname);
      const pull = {
        number: 398,
        state: "open",
        created_at: "2026-12-18T16:02:00Z",
        user: { login: "octo-author", type: "User" },
        maintainer_can_modify: true,
        head: { sha: "0f3c9f1b2d4e5a6978c0d1e2f3a4b5c6d7e8f901" },
      };
      const answers: [string, unknown][] = [
        ["/comments", []],
        ["/files", []],
        ["/permission", { permission: "read" }],
        ["/status", { statuses }],
        ["/check-runs", { check_runs: [] }],
        ["/actions/runs", { workflow_runs: [] }],
      ];
      const known = answers.find(([end]) => pathname.endsWith(end));
      const body = known
        ? known[1]
        : pathname.endsWith("/pulls/398")
          ? { ...pull, mergeable_state: left.shift() }
          : { ...pull, pull_request: {} };
      return new Response(JSON.stringify(body), { status: 200 });
    };
    const gh = gitHubReader({
      repository: "infinitary-labs/infinitary-apps",
      token: "",
      fetchImpl: fetchImpl as typeof fetch,
    });
    return { gh, left, read };
  }
  const PASSED = REQUIRED_STATUSES.map((context) => ({ context, state: "success" }));
  // GitHub works a conflict out only once asked, so the second look comes last, whether or not the
  // pull request's words are read.
  it.each([
    ["one whose statuses pass", PASSED],
    ["one a status is missing on", []],
  ])("looks again after every other read, on %s", async (_, statuses) => {
    const { gh, read } = pullReader(["unknown", "dirty"], statuses);
    const { items } = await fetchItems(gh, [398]);
    expect(items[0]!.pull).toMatchObject({ conflicts: true, read: statuses.length > 0 });
    expect(read.at(-1)).toMatch(/\/pulls\/398$/);
    expect(read.some((path) => path.endsWith("/files"))).toBe(statuses.length > 0);
  });

  // INF-18185's ask of the local reader, which INF-18783 brings to GitHub's: GitHub says it, never the
  // reader's own judgment, and a state GitHub has not worked out is unknown, not clean.
  it.each([
    [["dirty"], true],
    [["clean"], false],
    [["blocked"], false],
    [["unknown", "dirty"], true],
    [["unknown", "unknown"], null],
    [["draft"], null],
  ] as const)("reads %j from GitHub as %s", async (states, conflicts) => {
    const { gh, left } = pullReader(states);
    const { items } = await fetchItems(gh, [398]);
    expect(items[0]!.pull).toMatchObject({ conflicts });
    expect(left).toEqual([]);
  });
});
