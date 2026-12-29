import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readMethodTemplates } from "../scripts/intake/draft-check.mjs";
import {
  isComplete,
  outsideIssueWork,
  readOutsideIssueLines,
  type Work,
} from "../scripts/intake/outside-issue.mjs";
import {
  appOfPaths,
  type Out,
  publicRelease,
  readStore,
  type Store,
} from "../scripts/intake/public-release.mjs";
import { readThanksSetting, SETTING_FILE } from "../scripts/intake/sending.mjs";
import {
  type Candidate,
  candidates,
  type Item,
  judge,
  thankAll,
} from "../scripts/intake/thank-yous.mjs";

/**
 * GitHub's thank-yous for shipped outside work (docs/outside-intake.md, "Thanked on GitHub"), from
 * the approved plan's words: a commit on main names its issue, "Outside-issue: #N", plus "1 of 2"
 * when more must ship; a run posts once as the workflow's bot, rereads the item just before, and
 * skips one someone outside wrote on after our last reply, one closed as not planned and one labeled
 * released or declined; a phone fix waits until its store offers it; a setting turns it off.
 */

const repository = "infinitary-labs/infinitary-apps";
const project = { owner: "infinitary-labs", repo: "infinitary-apps" };
const BOT = "github-actions[bot]";
const MAINTAINER = "maintainer-1";
const REPORTER = "octo-reporter";
const CREWMATE = readMethodTemplates().crewmateLine;
const HOUR = 3_600_000;
const FILED = Date.parse("2026-12-20T10:00:00Z");
const MERGED = FILED + 24 * HOUR;
const RELEASED_AT = FILED + 30 * HOUR;
const iso = (ms: number) => new Date(ms).toISOString();
const canWrite = async (login: string) => login === MAINTAINER;

const line = (part: number | null = null, of: number | null = null) => ({
  part,
  of,
  app: null,
  commit: "a".repeat(40),
  committedAt: iso(MERGED),
});
const whole: Work = { lines: [line()], broken: false };
const half: Work = { lines: [line(1, 2)], broken: false };
const release = {
  name: "v0.8.23-alpha.278",
  url: `https://github.com/${repository}/releases/tag/v0.8.23-alpha.278`,
  prerelease: true,
  publishedAt: iso(RELEASED_AT),
};
const out: Out = { release };

type Said = { login: string; type: string; body: string; at: number };
type Thing = {
  number: number;
  pull: boolean;
  merged: boolean;
  author: string;
  state: string;
  reason: string | null;
  labels: Set<string>;
  comments: Said[];
  everReleased: boolean;
  /** When someone opened it again. */
  reopened: number[];
};
const thing = (over: Partial<Thing> = {}): Thing => ({
  number: 412,
  pull: false,
  merged: false,
  author: REPORTER,
  state: "open",
  reason: null,
  labels: new Set(["bug"]),
  comments: [],
  everReleased: false,
  reopened: [],
  ...over,
});
const crewSays = (at: number, mark?: string, login = MAINTAINER): Said => ({
  login,
  type: login === BOT ? "Bot" : "User",
  body: `${CREWMATE}\n\nThank you.${mark ? `\n\n<!-- infinitary-triage v1 disposition=${mark} -->` : ""}`,
  at,
});
const reporterSays = (at: number): Said => ({
  login: REPORTER,
  type: "User",
  body: "It still happens.",
  at,
});

/** One item on a GitHub in memory. `fail` answers each write by name: `lost` never lands, `unheard` lands and throws. */
function gitHubWith(
  item: Thing,
  {
    now = () => RELEASED_AT + HOUR,
    fail = (_write: string): "lost" | "unheard" | null => null,
  } = {},
) {
  const write = (name: string, land: () => void) => {
    const how = fail(name);
    if (how !== "lost") land();
    if (how) throw new Error("no answer");
  };
  const github = {
    rest: {
      issues: {
        createComment: async ({ body }: { body: string }) =>
          write("comment", () => item.comments.push({ login: BOT, type: "Bot", body, at: now() })),
        addLabels: async ({ labels }: { labels: string[] }) =>
          write("label", () => {
            for (const name of labels) item.labels.add(name);
            if (labels.includes("released")) item.everReleased = true;
          }),
        removeLabel: async ({ name }: { name: string }) =>
          write("unlabel", () => item.labels.delete(name)),
        update: async ({ state, state_reason }: { state: string; state_reason?: string }) =>
          write("close", () => Object.assign(item, { state, reason: state_reason ?? null })),
      },
    },
  };
  const gh = {
    read: async () => ({
      state: item.state,
      state_reason: item.reason,
      created_at: iso(FILED),
      user: { login: item.author, type: "User" },
      labels: [...item.labels].map((name) => ({ name })),
      ...(item.pull ? { pull_request: { merged_at: item.merged ? iso(MERGED) : null } } : {}),
    }),
    readAll: async (path: string) =>
      path.includes("/events")
        ? [
            ...(item.everReleased ? [{ event: "labeled", label: { name: "released" } }] : []),
            ...item.reopened.map((at) => ({ event: "reopened", created_at: iso(at) })),
          ]
        : item.comments.map((c) => ({
            created_at: iso(c.at),
            user: { login: c.login, type: c.type },
            body: c.body,
          })),
  };
  return { github, gh };
}

const run = (
  api: ReturnType<typeof gitHubWith>,
  {
    items = [{ number: 412, work: whole, out }] as Candidate[],
    on = async () => true,
    preview = false,
  } = {},
) =>
  thankAll({
    ...api,
    ...project,
    items,
    canWrite,
    preview,
    mainSetting: on,
    pause: async () => {},
  });
const thanks = (item: Thing) =>
  item.comments.filter((c) => c.body.includes("disposition=released")).length;

describe("the line a commit names its outside issue with", () => {
  it("reads every form the page gives, and holds an issue whose line has a slip", () => {
    const message = [
      "fix(cards): keep a table's last column",
      "",
      "- A wide table scrolls.",
      "",
      "Outside-issue: #412",
      "Outside-issue: #7 1 of 2",
      "Outside-issue: #8 2 of 3 on iPhone",
      "Outside-issue: #9 on Android",
      "outside-issue: #10",
      "Outside-issue: #11 3 of 2",
      "Outside-issue: #12, #13",
      "It answers Outside-issue: #14 as well.",
      "Co-authored-by: Ada <ada@example.com>",
    ].join("\r\n");
    expect(readOutsideIssueLines(message)).toEqual({
      lines: [
        { number: 412, part: null, of: null, app: null },
        { number: 7, part: 1, of: 2, app: null },
        { number: 8, part: 2, of: 3, app: "iPhone" },
        { number: 9, part: null, of: null, app: "Android" },
      ],
      broken: [10, 11, 12, 13],
    });
  });

  // Formal verification, bounded: every total up to 5 and every set of its parts that merged.
  it("counts an issue's work whole only when no part is missing", () => {
    let cases = 0;
    for (let total = 1; total <= 5; total++)
      for (let merged = 0; merged < 2 ** total; merged++) {
        const parts = Array.from({ length: total }, (_, i) => i + 1).filter(
          (k) => merged & (1 << (k - 1)),
        );
        // A plan that grew leaves earlier lines naming a smaller total.
        for (const earlier of [total, Math.max(1, total - 1)]) {
          const lines = parts.map((part) => ({
            part,
            of: part === parts.at(-1) ? total : Math.max(part, earlier),
          }));
          const missing = total - parts.length;
          expect(isComplete(lines), JSON.stringify({ total, lines })).toBe(missing === 0);
          cases++;
        }
      }
    expect(cases).toBe(124);
  });
});

describe("whether an item is thanked", () => {
  // Formal verification, bounded: every combination of the facts below, on the code that decides.
  it("writes on no item the page rules out, and thanks every other whose whole work is out", () => {
    const marks = [null, "accepted", "pr-welcome", "declined"];
    const talks: Item["comments"][] = [[]];
    const crew = (at: number, mark: string | null) => ({ crew: true, at, mark });
    const outsider = (at: number) => ({ crew: false, at, mark: null });
    for (const mark of marks) {
      talks.push([crew(1, mark)], [crew(1, mark), outsider(2)], [outsider(1), crew(2, mark)]);
      // Written in the same second, which came last cannot be told.
      talks.push([crew(1, mark), outsider(1)]);
    }
    talks.push([outsider(1)]);
    const states = [
      ["open", null],
      ["closed", "completed"],
      ["closed", "not_planned"],
      ["closed", "duplicate"],
    ] as const;
    const works: Work[] = [
      whole,
      half,
      { lines: [line(1, 2), line(2, 2)], broken: false },
      { lines: [line()], broken: true },
      { lines: [], broken: false },
    ];
    const yes = [true, false];
    let cases = 0;
    let wrote = 0;
    for (const kind of ["issue", "pull"] as const)
      for (const merged of yes)
        for (const outside of yes)
          for (const locked of yes)
            for (const [state, stateReason] of states)
              for (const label of ["bug", "released", "declined", "pr-welcome", "registry listing"])
                for (const comments of talks)
                  for (const work of works)
                    for (const held of yes) {
                      const item: Item = {
                        number: 412,
                        kind,
                        author: REPORTER,
                        outside,
                        state,
                        stateReason,
                        locked,
                        merged,
                        createdAt: FILED,
                        labels: [label],
                        comments,
                      };
                      const step = judge({ item, work, out: held ? out : { waits: "a release" } });
                      const outsideLast =
                        comments.length > 0 &&
                        comments.some(
                          (c) =>
                            !c.crew && comments.every((other) => !other.crew || other.at <= c.at),
                        );
                      const ruledOut =
                        !outside ||
                        locked ||
                        (kind === "pull" && !merged) ||
                        ["released", "declined", "registry listing"].includes(label) ||
                        stateReason === "not_planned" ||
                        stateReason === "duplicate" ||
                        outsideLast ||
                        comments.some((c) => c.mark === "declined");
                      const shipped = held && !work.broken && [whole, works[2]].includes(work);
                      const partTold =
                        held &&
                        work === half &&
                        kind === "issue" &&
                        state === "open" &&
                        label === "pr-welcome" &&
                        comments.some((c) => c.mark === "pr-welcome");
                      const expected = ruledOut
                        ? "nothing"
                        : shipped
                          ? "thank"
                          : partTold
                            ? "part"
                            : "nothing";
                      const did = step.do === "thank" || step.do === "part" ? step.do : "nothing";
                      if (did !== expected)
                        expect.fail(
                          `${JSON.stringify({ item, work, held })}: ${did}, not ${expected}`,
                        );
                      cases++;
                      if (did !== "nothing") wrote++;
                    }
    expect(cases).toBe(2 * 2 * 2 * 2 * 4 * 5 * 18 * 5 * 2);
    expect(wrote).toBeGreaterThan(0);
  });

  it("leaves to a round work that is older than the issue, and an answer given since the release", () => {
    const item = (comments: Item["comments"]): Item => ({
      number: 412,
      kind: "issue",
      author: REPORTER,
      outside: true,
      state: "open",
      stateReason: null,
      locked: false,
      merged: false,
      createdAt: FILED,
      labels: [],
      comments,
    });
    const old = { lines: [{ ...line(), committedAt: iso(FILED - HOUR) }], broken: false };
    expect(judge({ item: item([]), work: old, out }).do).toBe("round");
    const answered = { crew: true, at: RELEASED_AT + HOUR, mark: "answered" };
    expect(judge({ item: item([answered]), work: whole, out }).do).toBe("skip");
  });
});

describe("the reply", () => {
  it("is the page's thank-you, closes the issue and labels it, once", async () => {
    const item = thing({ comments: [crewSays(FILED + HOUR, "accepted")] });
    item.labels.add("needs triage");
    const api = gitHubWith(item);
    expect(await run(api)).toEqual([
      { number: 412, outcome: "thanked", failed: false, release: release.name },
    ]);
    expect(item.comments.at(-1)?.body).toBe(
      [
        "_Written by an Infinitary crewmate, an AI agent working for this project's maintainer._",
        `Thank you, @octo-reporter, for this report. The work it led to shipped in [v0.8.23-alpha.278](https://github.com/${repository}/releases/tag/v0.8.23-alpha.278). That is an alpha release; an alpha release is usually promoted to stable within a day.`,
        "<!-- infinitary-triage v1 disposition=released -->",
      ].join("\n\n"),
    );
    expect([item.state, item.reason, [...item.labels]]).toEqual([
      "closed",
      "completed",
      ["bug", "released"],
    ]);
    expect((await run(api))[0]?.outcome).toBe("skip");
    expect(thanks(item)).toBe(1);
  });

  it("thanks a merged outside pull request and leaves its state alone", async () => {
    const item = thing({ pull: true, merged: true, state: "closed" });
    await run(gitHubWith(item));
    expect(item.comments[0]?.body).toContain(
      "Thank you, @octo-reporter, for this pull request. It shipped in [v0.8.23-alpha.278]",
    );
    expect([item.state, item.labels.has("released")]).toEqual(["closed", true]);
  });

  it("tells a welcomed issue once that part of it shipped, and keeps it open", async () => {
    const item = thing({ comments: [crewSays(FILED + HOUR, "pr-welcome")] });
    item.labels.add("pr-welcome");
    const api = gitHubWith(item);
    const items = [{ number: 412, work: half, out }];
    expect((await run(api, { items }))[0]?.outcome).toBe("told part shipped");
    expect(item.comments.at(-1)?.body).toContain(
      "A pull request for the rest is still welcome, so this issue stays open.",
    );
    // A second part in a later release sends no second one.
    const later = { release: { ...release, publishedAt: iso(RELEASED_AT + 48 * HOUR) } };
    const more = { lines: [line(1, 3), line(2, 3)], broken: false };
    expect((await run(api, { items: [{ number: 412, work: more, out: later }] }))[0]?.outcome).toBe(
      "wait",
    );
    expect([item.comments.length, item.state, item.labels.has("released")]).toEqual([
      2,
      "open",
      false,
    ]);
  });

  // Formal verification, bounded: every order of up to four of these events, then two clean runs.
  // That a thanked issue ends closed is the approved plan's own point: open issues are what it cuts.
  it("reaches an item at most once and leaves it closed, whatever fails and whoever acts between runs", async () => {
    const events = [
      "clean run",
      "post lost",
      "post unheard",
      "label lost",
      "close lost",
      "reporter writes",
      "crew replies",
      "label taken off",
      "reopened",
    ] as const;
    type Event = (typeof events)[number];
    const sequences: Event[][] = [[]];
    for (let from = 0, length = 0; length < 4; length++) {
      const end = sequences.length;
      for (; from < end; from++) for (const e of events) sequences.push([...sequences[from]!, e]);
    }
    expect(sequences).toHaveLength(1 + 9 + 81 + 729 + 6561);
    for (const sequence of sequences) {
      const item = thing();
      let clock = RELEASED_AT;
      let failing: Record<string, "lost" | "unheard"> = {};
      const api = gitHubWith(item, {
        now: () => (clock += HOUR),
        fail: (write) => failing[write] ?? null,
      });
      const fails: Partial<Record<Event, typeof failing>> = {
        "clean run": {},
        "post lost": { comment: "lost" },
        "post unheard": { comment: "unheard" },
        "label lost": { label: "lost" },
        "close lost": { close: "lost" },
      };
      for (const event of [...sequence, "clean run", "clean run"] as Event[]) {
        clock += HOUR;
        if (fails[event]) {
          failing = fails[event];
          await run(api);
        } else if (event === "reporter writes") item.comments.push(reporterSays(clock));
        else if (event === "crew replies") item.comments.push(crewSays(clock));
        else if (event === "label taken off") item.labels.delete("released");
        else if (item.state === "closed") {
          item.state = "open";
          item.reopened.push(clock);
        }
        if (thanks(item) > 1) expect.fail(`thanked twice: ${sequence.join(", ")}`);
      }
      const wrote = sequence.includes("reporter writes");
      if (!wrote && thanks(item) !== 1) expect.fail(`never thanked: ${sequence.join(", ")}`);
      if (!wrote && !sequence.includes("label taken off") && !item.labels.has("released"))
        expect.fail(`never labeled: ${sequence.join(", ")}`);
      // Only a person's reopening leaves it open, and no later run closes it on them.
      const open = item.reopened.length > 0;
      if (!wrote && (item.state === "open") !== open)
        expect.fail(`${item.state} at the end: ${sequence.join(", ")}`);
    }
  }, 60_000);

  it("rereads the item just before it writes", async () => {
    const item = thing();
    const api = gitHubWith(item);
    // The reporter writes after the finder listed the item and before its turn.
    const items = [{ number: 412, work: whole, out }];
    item.comments.push(reporterSays(RELEASED_AT + HOUR));
    expect((await run(api, { items }))[0]?.outcome).toBe("skip");
    expect(thanks(item)).toBe(0);
  });

  it("writes nothing in a preview, with main's setting off, or when it cannot be read", async () => {
    const item = thing();
    const api = gitHubWith(item, {
      fail: () => {
        throw new Error("a write");
      },
    });
    const outcomes = [
      await run(api, { preview: true }),
      await run(api, { on: async () => false }),
      await run(api, { on: () => Promise.reject(new Error("503")) }),
    ].map(([first]) => first?.outcome);
    expect(outcomes).toEqual(["would thank", "skip", "left"]);
    expect(item.comments).toEqual([]);
  });

  it("is off when main's setting line is off, reworded or gone", () => {
    const on = readFileSync(join(process.cwd(), SETTING_FILE), "utf8").replace(
      /^export const GITHUB_THANKS = \w+;$/m,
      "export const GITHUB_THANKS = true;",
    );
    expect(readThanksSetting(on)).toBe(true);
    for (const line of [
      "export const GITHUB_THANKS = false;",
      "export let GITHUB_THANKS = true;",
      "",
    ])
      expect(readThanksSetting(on.replace("export const GITHUB_THANKS = true;", line)), line).toBe(
        false,
      );
  });
});

describe("where work reaches people", () => {
  it("is read from the App Store's own answer, and a listing with no version is none", async () => {
    const answer = (results: unknown[]) =>
      (async () => new Response(JSON.stringify({ results }))) as typeof fetch;
    // As the lookup answered on 2026-12-27, trimmed to what is read.
    const live = { version: "0.29.0", currentVersionReleaseDate: "2026-12-15T18:28:38Z" };
    expect(await readStore(answer([live]))).toEqual({
      version: "0.29.0",
      releasedAt: "2026-12-15T18:28:38Z",
    });
    expect(await readStore(answer([]))).toBeNull();
    await expect(
      readStore((async () => new Response("", { status: 503 })) as typeof fetch),
    ).rejects.toThrow("503");
  });

  it("goes by a change's files when its line names no app", () => {
    expect(appOfPaths(["ios/App.swift", "docs/ios.md", "tests/a.test.ts"])).toBe("iPhone");
    expect(appOfPaths(["ios/App.swift", "android/App.kt"])).toBe("iPhone");
    expect(appOfPaths(["android/App.kt", "release-notes/changes/a.json"])).toBe("Android");
    expect(appOfPaths(["ios/App.swift", "src/shared/a.ts"])).toBe("desktop");
    expect(appOfPaths(["docs/ios.md"])).toBe("desktop");
  });
});
