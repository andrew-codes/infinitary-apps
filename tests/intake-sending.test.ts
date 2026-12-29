/**
 * What GitHub's side of intake posts and hands over (docs/outside-intake.md, "On GitHub" and "The
 * hand-off"). The intent is the approved plan's sending part (INF-16041): the gate's pass lets one
 * job post as the workflow's bot; GitHub answers only an issue with no crew reply yet; a bug with
 * steps gets the unmarked first reply and `needs reproduce`, every other issue it leaves gets
 * `needs maintainer`; and, by machine check, no reply posts unless the gate passed that exact text,
 * a labeled issue gets no bot reply, and two writers never answer one act. INF-18782's goal narrows
 * it: only a bug's three replies that leave it open post, main's setting is read just before the
 * first write, and with replies off the same bugs are handed over with no reply.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkDraft, renderBugWelcome } from "../scripts/intake/draft-check.mjs";
import { owedItems } from "../scripts/intake/owed-items.mjs";
import {
  GITHUB_HANDS_OVER,
  GITHUB_REPLIES,
  readSetting,
  SETTING_FILE,
} from "../scripts/intake/sending.mjs";
import { sinceFrom } from "../scripts/intake/shadow/cursor.mjs";
import {
  gateBatch,
  hashOf,
  JUDGES,
  newestOutsideAct,
  owesReply,
  readMetas,
} from "../scripts/intake/shadow/gate.mjs";
import type { GitHubReader } from "../scripts/intake/shadow/github.mjs";
import {
  handoffFiles,
  pullsNaming,
  readDigests,
  readLabeled,
  replyTimes,
} from "../scripts/intake/shadow/handoff.mjs";
import { githubTakes } from "../scripts/intake/shadow/list.mjs";
import { isOwnRun } from "../scripts/intake/shadow/newest-artifact.mjs";
import {
  type Decided,
  postReplies,
  readDecisions,
  settingOnMain,
} from "../scripts/intake/shadow/post.mjs";
import {
  LISTING_REPORT,
  NEEDS_MAINTAINER,
  NEEDS_REPRODUCE,
  NEEDS_TRIAGE,
  WAITING,
} from "../scripts/intake-labels.mjs";
import { applyMark, DISPOSITIONS, readMark } from "../scripts/triage-mark.mjs";
import { OUTSIDE_RUN, OWN_RUN } from "./helpers/intakeArtifacts";
import {
  BOTH_ON,
  body,
  CREWMATE,
  digestOf,
  FILED,
  fakeGitHub,
  fitsOf,
  gated,
  HANDS_OVER_ONLY,
  HOUR,
  iso,
  judgedAs,
  KINDS,
  type Kind,
  type Mention,
  MINUTE,
  post,
  project,
  readItems,
  STRATEGY,
  scratch,
  untouched,
} from "./helpers/intakeGitHub";

describe("what GitHub's side does with an issue the gate decided", () => {
  it.each([
    // The approved plan: every idea, question and closing reply goes to `needs maintainer`.
    [
      "answered",
      {
        labels: ["from-app", NEEDS_MAINTAINER, NEEDS_TRIAGE],
        state: "open",
        posted: false,
        owed: true,
      },
    ],
    [
      "bug",
      {
        labels: ["from-app", NEEDS_REPRODUCE, NEEDS_TRIAGE],
        state: "open",
        posted: true,
        owed: true,
      },
    ],
    ["welcome", { labels: ["from-app", "pr-welcome"], state: "open", posted: true, owed: false }],
    ["asks", { labels: ["from-app", WAITING], state: "open", posted: true, owed: false }],
    [
      "idea",
      {
        labels: ["from-app", NEEDS_MAINTAINER, NEEDS_TRIAGE],
        state: "open",
        posted: false,
        owed: true,
      },
    ],
    [
      "odd",
      {
        labels: ["from-app", NEEDS_MAINTAINER, NEEDS_TRIAGE],
        state: "open",
        posted: false,
        owed: true,
      },
    ],
  ] as const)(
    "settles %s with its reply, its mark's labels and its hand-off label, once",
    async (kind, want) => {
      const issue = untouched();
      const api = fakeGitHub(issue);
      const decisions = await gated(kind, api.gh);
      const first = await post(api, decisions);
      expect(first.owed).toBe(want.owed);
      expect([...issue.labels].sort()).toEqual([...want.labels].sort());
      expect(issue.state).toBe(want.state);
      expect(issue.comments.map((c) => c.body)).toEqual(want.posted ? [KINDS[kind].text] : []);
      // The same decisions again, as a rerun of the job would hand it, write nothing more.
      const before = api.writes.length;
      const again = await post(api, decisions);
      expect(api.writes.length).toBe(before);
      expect(again.owed).toBe(false);
    },
  );

  // The answer bar's hand-over half: with replies off the same issues reach the local rounds unanswered.
  it.each([
    ["bug", NEEDS_REPRODUCE],
    ["welcome", NEEDS_MAINTAINER],
    ["asks", NEEDS_MAINTAINER],
    ["idea", NEEDS_MAINTAINER],
    ["odd", NEEDS_MAINTAINER],
  ] as const)("only labels %s while bug replies are off", async (kind, label) => {
    const issue = untouched();
    const api = fakeGitHub(issue);
    const { owed } = await post(api, await gated(kind, api.gh), FILED + HOUR, HANDS_OVER_ONLY);
    expect(api.writes).toEqual([`+${label}`]);
    expect(owed).toBe(true);
  });

  it("puts the hand-off label on before the reply, so a stopped job leaves no answered bug unlisted", async () => {
    const api = fakeGitHub(untouched());
    await post(api, await gated("bug", api.gh));
    expect(api.writes).toEqual([`+${NEEDS_REPRODUCE}`, "comment"]);
  });

  it("never sends a comment twice, and hands the issue over when GitHub does not confirm it", async () => {
    const issue = untouched();
    let comments = 0;
    const api = fakeGitHub(issue, {
      before: async (write) => {
        if (write !== "comment") return;
        comments++;
        throw Object.assign(new Error("Bad gateway"), { status: 502 });
      },
    });
    const { outcomes, owed } = await post(api, await gated("welcome", api.gh));
    expect(comments).toBe(1);
    expect(owed).toBe(true);
    expect([...issue.labels]).toContain(NEEDS_MAINTAINER);
    expect(outcomes).toEqual([expect.objectContaining({ outcome: "post failed", failed: true })]);
  });

  it("stops writing once GitHub limits it, and says which items it left", async () => {
    const api = fakeGitHub(untouched(), {
      before: async () => {
        throw Object.assign(new Error("secondary rate limit"), { status: 403 });
      },
    });
    const [decision] = await gated("odd", api.gh);
    const { outcomes } = await post(api, [decision!, { ...decision!, number: 413 }]);
    expect(outcomes.map(({ number, outcome }) => `${number} ${outcome}`)).toEqual([
      "412 label failed",
      "413 left",
    ]);
  });

  // "On GitHub", step 6, and the review of the sending part: a limited reply still gets its label.
  it("hands over the issue whose reply GitHub limited, and writes nothing on the next one", async () => {
    const api = fakeGitHub(untouched(), {
      before: async (write) => {
        if (write === "comment")
          throw Object.assign(new Error("secondary rate limit"), { status: 403 });
      },
    });
    const [decision] = await gated("bug", api.gh);
    const { outcomes, owed } = await post(api, [decision!, { ...decision!, number: 413 }]);
    expect(api.writes).toEqual([
      `+${NEEDS_REPRODUCE}`,
      `+${NEEDS_MAINTAINER}`,
      `-${NEEDS_REPRODUCE}`,
    ]);
    expect(owed).toBe(true);
    expect(outcomes.map(({ number, outcome }) => `${number} ${outcome}`)).toEqual([
      "412 post failed",
      "413 left",
    ]);
  });

  // The review of the sending part: each new outside act gets an answer of its own.
  it("gives no reply and no label to an issue its author wrote on while the agents ran", async () => {
    for (const kind of Object.keys(KINDS) as Kind[]) {
      const issue = untouched();
      const api = fakeGitHub(issue);
      const read = await readItems(api.gh);
      issue.comments.push({
        login: "octo-reporter",
        type: "User",
        body: "It happens on 0.8.20 too.",
        at: FILED + MINUTE,
      });
      const decisions = await gated(kind, api.gh, read);
      expect(decisions[0]).toMatchObject({ decision: "unread", actAt: iso(FILED) });
      await post(api, decisions);
      expect(api.writes).toEqual([]);
    }
  });

  // "What a round reads": an issue a pull request says it closes gets no reply of its own.
  const naming: Mention = {
    number: 420,
    state: "open",
    pull: true,
    repo: "infinitary-labs/infinitary-apps",
  };
  it.each(["welcome", "bug", "asks"] as const)(
    "hands over %s with no reply when an open pull request names it, before the gate or after",
    async (kind) => {
      for (const when of ["before", "after"]) {
        const issue = untouched();
        const api = fakeGitHub(issue);
        if (when === "before") issue.mentions = [naming];
        const decisions = await gated(kind, api.gh);
        expect(decisions[0]!.decision).toBe(when === "before" ? "hold" : "would-send");
        issue.mentions = [naming];
        const { owed } = await post(api, decisions);
        expect(api.writes, when).toEqual([`+${NEEDS_MAINTAINER}`]);
        expect(owed).toBe(true);
      }
    },
  );

  it("still replies when only a closed pull request, an issue or another project names it", async () => {
    const issue = untouched();
    issue.mentions = [
      { ...naming, state: "closed" },
      { ...naming, pull: false },
      { ...naming, repo: "octo-reporter/fork" },
    ];
    const api = fakeGitHub(issue);
    await post(api, await gated("welcome", api.gh));
    expect(issue.comments.map((c) => c.body)).toEqual([KINDS.welcome.text]);
  });

  it("leaves alone what no agent finished, a pull request and an issue that waits on its author", async () => {
    const unfinished = gateBatch({
      batch: [412],
      digest: { items: [{ ...digestOf("bug"), actAt: iso(FILED) }] },
      drafts: null,
      answers: null,
      verdicts: null,
      metas: await readMetas(fakeGitHub(untouched()).gh, [412]),
      releases: [],
      strategyFile: STRATEGY,
    });
    expect(unfinished[0].action).toEqual({ post: false, label: null });
    for (const issue of [{ ...untouched(), pull: true }, untouched([WAITING, "bug"])]) {
      const api = fakeGitHub(issue);
      const decisions = await gated("answered", api.gh);
      expect(decisions[0]!.action).toEqual({ post: false, label: null });
      await post(api, [{ ...decisions[0]!, action: { post: true, label: null } }]);
      expect(api.writes).toEqual([]);
    }
  });

  // docs/public-ci.md, "The registry": its own workflows answer a report of a listing.
  it("neither answers nor hands over a report of a registry listing", async () => {
    const api = fakeGitHub(untouched([LISTING_REPORT]));
    const [decision] = await gated("answered", api.gh);
    expect(decision!.action).toEqual({ post: false, label: null });
    await post(api, [{ ...decision!, action: { post: true, label: null } }]);
    expect(api.writes).toEqual([]);

    const labels = [LISTING_REPORT, NEEDS_MAINTAINER].map((name) => ({ name }));
    const readAll = async () => [{ ...api.listed(), labels }];
    expect(await readLabeled({ readAll })).toEqual([]);
  });

  // The method's own rules for what a first reply may be ("What a round answers").
  it.each([
    [
      "a bug whose report gives no steps",
      "bug",
      { steps: [] },
      "the report gives no steps to reproduce",
    ],
    [
      "a bug marked accepted from reading it",
      "idea",
      { reading: "bug" },
      "never accepted from reading it",
    ],
    ["a question answered with no mark", "bug", { reading: "question" }, "carries no mark"],
  ] as const)("hands %s to the local round", async (_what, kind, change, reason) => {
    const api = fakeGitHub(untouched());
    const { text, disposition } = KINDS[kind];
    const [decision] = gateBatch({
      batch: [412],
      digest: { items: [{ ...digestOf(kind), actAt: iso(FILED), ...change }] },
      drafts: {
        drafts: [
          {
            number: 412,
            kind: "issue",
            author: "octo-reporter",
            body: text,
            noMark: disposition === null,
            disposition,
            offer: null,
            odd: [],
            fits: fitsOf(kind),
            claims: [{ text: "x", restsOn: "item", ref: "#412" }],
            release: null,
          },
        ],
      },
      answers: judgedAs(kind),
      verdicts: {
        verdicts: [
          {
            number: 412,
            odd: [],
            claims: [{ index: 0, text: "x", verdict: "reading", where: "#412" }],
          },
        ],
      },
      metas: await readMetas(api.gh, [412]),
      releases: [],
      strategyFile: STRATEGY,
    });
    expect(decision.reasons.join("\n")).toContain(reason);
    expect(decision.action).toEqual({ post: false, label: NEEDS_MAINTAINER });
  });

  it("reads each batch's decisions and the list's hand-overs, one for each issue", () => {
    const dir = scratch();
    mkdirSync(join(dir, "gates"));
    const listFile = join(dir, "list.json");
    writeFileSync(
      join(dir, "gates", "gate-1.json"),
      JSON.stringify({ decisions: [{ number: 412, decision: "hold", actAt: iso(FILED) }] }),
    );
    writeFileSync(
      listFile,
      JSON.stringify({
        handOver: [
          { number: 412, actAt: null },
          { number: 398, actAt: iso(FILED) },
        ],
      }),
    );
    expect(readDecisions({ dir: join(dir, "gates"), listFile })).toEqual([
      { number: 412, decision: "hold", actAt: iso(FILED) },
      {
        number: 398,
        actAt: iso(FILED),
        decision: "hand-over",
        action: { post: false, label: NEEDS_MAINTAINER },
      },
    ]);
  });
});

describe("what GitHub's side takes of the list", () => {
  const item = (number: number, age: number, extra: object = {}) => ({
    number,
    created_at: iso(FILED - age),
    comments: 0,
    user: { login: `reporter-${number}`, type: "User" },
    author_association: "NONE",
    labels: [{ name: NEEDS_TRIAGE }],
    ...extra,
  });

  it("takes issues with no crew reply until a local round may list them, labels later ones, and leaves pull requests, labeled and older issues", () => {
    const open = [
      item(1, HOUR),
      item(2, 5 * HOUR + 44 * MINUTE),
      item(3, 6 * HOUR),
      item(4, HOUR, { pull_request: { url: "https://api.github.com/pulls/4" } }),
      item(5, HOUR, { labels: [{ name: NEEDS_REPRODUCE }] }),
      item(6, 30 * HOUR, { comments: 2 }),
    ];
    const comments = [
      {
        issue_url: "https://api.github.com/issues/6",
        created_at: iso(FILED - 20 * HOUR),
        user: { login: "github-actions[bot]", type: "Bot" },
        crewReply: true,
      },
      {
        issue_url: "https://api.github.com/issues/6",
        created_at: iso(FILED - HOUR),
        user: { login: "reporter-6", type: "User" },
        author_association: "NONE",
      },
    ];
    const taken = githubTakes(owedItems({ open, comments }), { open, now: FILED });
    expect(taken.batches).toEqual([[2, 1]]);
    expect(taken.handOver).toEqual([{ number: 6, actAt: iso(FILED - HOUR) }]);
  });

  // The review of INF-17646's rule: a reply there may carry no mark, so a hand-off label would never come off.
  it("leaves an issue labeled pr-welcome to the local round, with no hand-off label from any run", async () => {
    const labels = [{ name: "bug" }, { name: "pr-welcome" }];
    const open = [item(8, 30 * HOUR, { labels, comments: 1 }), item(9, HOUR, { labels })];
    const comments = [
      {
        issue_url: "https://api.github.com/issues/8",
        created_at: iso(FILED - HOUR),
        user: { login: "reporter-8", type: "User" },
        author_association: "NONE",
      },
    ];
    const listing = { ...owedItems({ open, comments }), fresh: [9] };
    expect(listing.batches).toEqual([[8, 9]]);
    const taken = githubTakes(listing, { open, now: FILED });
    expect([taken.batches, taken.handOver]).toEqual([[], []]);

    // A run started by hand names its issues itself, so the post job meets one too.
    const issue = untouched(["bug", "pr-welcome"]);
    const api = fakeGitHub(issue);
    await post(api, await gated("odd", api.gh));
    expect([...issue.labels]).toEqual(["bug", "pr-welcome"]);
  });

  // INF-16041: GitHub answers an issue with no crew reply yet, whatever its author adds to it.
  it("still takes an unanswered issue whose author wrote on it after the kept window started", () => {
    const now = FILED;
    const open = [item(7, 2 * HOUR, { comments: 1 })];
    const cursor = { day: "2026-12-20", since: iso(now - HOUR), read: {} };
    const comments = [
      {
        issue_url: "https://api.github.com/issues/7",
        created_at: iso(now - MINUTE),
        user: { login: "reporter-7", type: "User" },
        author_association: "NONE",
      },
    ];
    const since = sinceFrom(cursor, now, true);
    const taken = githubTakes(owedItems({ open, comments, since }), { open, now });
    expect({ batches: taken.batches, handOver: taken.handOver }).toEqual({
      batches: [[7]],
      handOver: [],
    });
  });
});

/**
 * Formal verification, bounded checks. Each runs every case below its bound on the real gate, list
 * and posting code; only GitHub and the clock are stand-ins. The local round's own sender is an
 * agent, so its step here is the check its method names: read the issue again and answer only while
 * no crew reply came after the newest outside act.
 */
describe("Rule: no reply posts unless the gate passed that exact text", () => {
  it("holds for every kind of draft, every change to its text and every state of its recorded hash", async () => {
    let cases = 0;
    let posted = 0;
    const changes: ((text: string) => string)[] = [
      (text) => text,
      (text) => `${text} `,
      (text) => text.replace("Thank you", "Thank You"),
      (text) => text.replace("\n\n", "\r\n\r\n"),
      (text) => `${text}\n<!-- infinitary-triage v1 disposition=declined -->`,
      () => "",
    ];
    for (const kind of Object.keys(KINDS) as Kind[])
      for (const change of changes)
        for (const hash of ["recorded", "missing", "of the changed text's trimmed copy"])
          for (const claimed of ["would-send", "hold", "refused"])
            for (const forced of [false, true]) {
              const issue = untouched();
              const api = fakeGitHub(issue);
              const [decision] = await gated(kind, api.gh);
              const passed =
                decision!.decision === "would-send" && ["bug", "welcome", "asks"].includes(kind);
              const text = change(KINDS[kind].text);
              await post(api, [
                {
                  ...decision!,
                  body: text,
                  decision: claimed,
                  passed:
                    hash === "recorded"
                      ? decision!.passed
                      : hash === "missing"
                        ? undefined
                        : hashOf(`${text.trim()}!`),
                  action: forced ? { post: true, label: null } : decision!.action,
                },
              ]);
              const may =
                passed &&
                claimed === "would-send" &&
                hash === "recorded" &&
                text === KINDS[kind].text;
              const label = JSON.stringify({ kind, text: text.slice(-40), hash, claimed, forced });
              expect(
                issue.comments.map((c) => c.body),
                label,
              ).toEqual(may ? [KINDS[kind].text] : []);
              cases++;
              posted += issue.comments.length;
            }
    expect(cases).toBe(648);
    // The three kinds GitHub's side sends, unforced and forced.
    expect(posted).toBe(6);
  });
});

/**
 * Formal verification, bounded check. The rule, from the approved plan (INF-18717) and INF-18782's
 * goal: GitHub's side posts only the three bug replies that leave the issue open, the unmarked first
 * one, `pr-welcome` and `needs-info`, and never answers a security report. Every reading the reader
 * can give, with every answer a reply can carry, steps or none, and every pair of priorities the
 * drafter and the checker can give, runs on the real gate, posting code and triage mark, with every
 * agent agreeing on the reply; then once more with the gate's word forged, so the posting job alone
 * must refuse. The expected replies are typed from the rule.
 */
describe("Rule: GitHub's side posts only a bug's three replies that leave the issue open", () => {
  const READINGS = ["bug", "idea", "idea-number", "question", "security", "pull"];
  const MARKS = [null, ...Object.keys(DISPOSITIONS)];
  const PRIORITIES = ["no", "stopped", "security", "holding-up"];
  const OPEN_REPLIES = [null, "pr-welcome", "needs-info"];

  it("holds for every reading, reply, steps and pair of priorities, with the gate's word and without", async () => {
    let cases = 0;
    const posted = new Set<string>();
    const forged = new Set<string>();
    for (const reading of READINGS)
      for (const mark of MARKS)
        for (const steps of [[], ["Open the task list"]])
          for (const drafter of PRIORITIES)
            for (const checker of PRIORITIES)
              for (const forge of [false, true]) {
                const issue = untouched();
                const api = fakeGitHub(issue);
                const text =
                  mark === "pr-welcome"
                    ? renderBugWelcome({ author: "octo-reporter" })
                    : body("The maintainer's crew read it.", mark ?? undefined);
                const answer = mark ?? (reading === "bug" ? "bug-first" : "measure-first");
                const fits = [{ answer, why: "it fits", where: "docs/tasks.md:12" }];
                const claim = { text: "it says so", restsOn: "item", ref: "#412" };
                const [decision]: Decided[] = gateBatch({
                  batch: [412],
                  digest: {
                    items: [{ ...digestOf("bug"), reading, steps, actAt: iso(FILED) }],
                  },
                  drafts: {
                    drafts: [
                      {
                        number: 412,
                        kind: "issue",
                        author: "octo-reporter",
                        body: text,
                        noMark: mark === null,
                        disposition: mark,
                        offer: reading === "idea-number" ? "plan" : null,
                        odd: [],
                        fits,
                        high: drafter,
                        claims: [claim],
                        release: null,
                      },
                    ],
                  },
                  answers: {
                    items: Array.from({ length: JUDGES }, () => ({
                      number: 412,
                      answers: fits,
                      looked: ["docs/tasks.md"],
                      odd: [],
                    })),
                  },
                  verdicts: {
                    verdicts: [
                      {
                        number: 412,
                        odd: [],
                        high: checker,
                        claims: [{ index: 0, text: claim.text, verdict: "holds", where: "#412" }],
                      },
                    ],
                  },
                  metas: await readMetas(api.gh, [412], { pulls: true }),
                  releases: [],
                  strategyFile: STRATEGY,
                });
                const handed = forge
                  ? {
                      ...decision!,
                      decision: "would-send",
                      passed: hashOf(text),
                      action: { post: true, label: null },
                    }
                  : decision!;
                await post(api, [handed]);
                const label = JSON.stringify({ reading, mark, steps, drafter, checker, forge });
                cases++;
                if (!issue.comments.length) {
                  const owed = [NEEDS_MAINTAINER, NEEDS_REPRODUCE].some((l) => issue.labels.has(l));
                  expect(owed, label).toBe(true);
                  continue;
                }
                expect(reading, label).toBe("bug");
                expect(OPEN_REPLIES, label).toContain(readMark(issue.comments[0]!.body));
                expect(issue.state, label).toBe("open");
                (forge ? forged : posted).add(String(mark));
                if (forge) continue;
                // A report either reader finds a security problem is a person's to answer.
                expect([drafter, checker], label).not.toContain("security");
              }
    // 6 readings, 9 replies, steps or none, 16 pairs of priorities, twice.
    expect(cases).toBe(6 * 9 * 2 * 16 * 2);
    expect([...posted].sort()).toEqual(["needs-info", "null", "pr-welcome"]);
    expect([...forged].sort()).toEqual(["needs-info", "null", "pr-welcome"]);
  });
});

/**
 * Formal verification, bounded check. The rule, from INF-18782's goal: the posting job does only
 * what main's setting allows at its first write, so an old run started again with the setting off
 * posts nothing. Every kind of decision, every state of the two settings on main, a setting main no
 * longer holds or GitHub does not hand over, and both states of the run's own reply setting run on
 * the real reading, settling and posting code.
 */
describe("Rule: the posting job writes only what main's setting allows at its first write", () => {
  const source = readFileSync(SETTING_FILE, "utf8");
  const withSetting = (handsOver: boolean, replies: boolean) =>
    source
      .replace(/(GITHUB_HANDS_OVER) = \w+;/, `$1 = ${handsOver};`)
      .replace(/(GITHUB_REPLIES) = \w+;/, `$1 = ${replies};`);
  const MAIN = [
    ...[true, false].flatMap((handsOver) =>
      [true, false].map((replies) => ({
        name: `hands over ${handsOver}, replies ${replies}`,
        text: withSetting(handsOver, replies),
        handsOver,
        replies: handsOver && replies,
      })),
    ),
    {
      name: "a version with no such setting",
      text: "export const GITHUB_SENDS = true;",
      handsOver: false,
      replies: false,
    },
    { name: "not handed over", text: null, handsOver: false, replies: false },
  ];

  it("reads the settings this version holds as this version does", () => {
    expect(readSetting(source)).toEqual({ handsOver: GITHUB_HANDS_OVER, replies: GITHUB_REPLIES });
  });

  it("reads replies as on only while the local rounds are handed the rest", () => {
    expect(readSetting(withSetting(false, true))).toEqual({ handsOver: false, replies: false });
    expect(readSetting(withSetting(true, true))).toEqual({ handsOver: true, replies: true });
  });

  it("holds for every kind of decision, every state of main's setting and of the run's own", async () => {
    let cases = 0;
    let replied = 0;
    for (const main of MAIN)
      for (const own of [true, false])
        for (const kind of [
          ...(Object.keys(KINDS) as Kind[]),
          "handed over by the list",
        ] as const) {
          const issue = untouched();
          const order: string[] = [];
          const api = fakeGitHub(issue, { before: async (write) => void order.push(write) });
          const decisions: Decided[] =
            kind === "handed over by the list"
              ? [
                  {
                    number: 412,
                    actAt: iso(FILED),
                    decision: "hand-over",
                    action: { post: false, label: NEEDS_MAINTAINER },
                  },
                ]
              : await gated(kind, api.gh);
          const read = async (path: string) => {
            expect(path).toBe("/{repo}/contents/scripts/intake/sending.mjs?ref=main");
            order.push("main's setting");
            if (main.text === null) throw new Error("GitHub answered 502");
            return { content: Buffer.from(main.text).toString("base64") };
          };
          const { outcomes } = await postReplies({
            github: api.github,
            gh: api.gh,
            ...project,
            // Two items, so a setting that could not be read is seen to stop the second as well.
            decisions: [...decisions, { ...decisions[0]!, number: 413 }],
            mainSetting: () => settingOnMain({ read } as unknown as GitHubReader, { replies: own }),
            now: () => FILED + HOUR,
            pause: async () => {},
          });
          const label = JSON.stringify({ main: main.name, own, kind });
          expect(order[0], label).toBe("main's setting");
          expect(
            order.filter((step) => step === "main's setting"),
            label,
          ).toHaveLength(1);
          if (!main.handsOver) expect(api.writes, label).toEqual([]);
          else expect(api.writes.length, label).toBeGreaterThan(0);
          if (!(main.replies && own)) expect(issue.comments, label).toEqual([]);
          expect(
            outcomes.some((each) => each.failed),
            label,
          ).toBe(main.text === null);
          cases++;
          replied += issue.comments.length;
        }
    // 6 states on main, 2 of the run's own setting, 7 kinds of decision.
    expect(cases).toBe(6 * 2 * 7);
    // Both on: the three bug replies.
    expect(replied).toBe(3);
  });
});

describe("Rule: a labeled issue gets no bot reply, two writers never answer one act, and no reply hides a comment the agents never read", () => {
  const GITHUB = ["list", "agents", "gate", "read", "label", "comment", "mark"] as const;
  const LOCAL = ["local list", "local send"] as const;
  type GitHubStep = (typeof GITHUB)[number];
  type Slot = GitHubStep | (typeof LOCAL)[number] | "event";
  const EVENTS = [
    "none",
    "author writes",
    "labeled by hand",
    "maintainer answers",
    "closed",
  ] as const;
  // Just before GitHub stops posting, just after it, and once the local rounds may list the issue.
  const AGES = [5 * HOUR + 44 * MINUTE, 5 * HOUR + 46 * MINUTE, 6 * HOUR + MINUTE];

  /** Every way to merge the steps of the lists, each kept in its own order. */
  function merges(a: readonly Slot[], b: readonly Slot[]): Slot[][] {
    if (!a.length) return [[...b]];
    if (!b.length) return [[...a]];
    return [
      ...merges(a.slice(1), b).map((rest) => [a[0]!, ...rest]),
      ...merges(a, b.slice(1)).map((rest) => [b[0]!, ...rest]),
    ];
  }

  /**
   * Every non-decreasing age for the five moments that take time apart: GitHub's list, gate and
   * post, and two local steps. The agents' read decides nothing by the clock, so it shares the
   * moment before it.
   */
  function ages(count: number, from = 0): number[][] {
    if (count === 0) return [[]];
    return AGES.slice(from).flatMap((age, i) =>
      ages(count - 1, from + i).map((rest) => [age, ...rest]),
    );
  }

  async function run(kind: Kind, order: Slot[], event: (typeof EVENTS)[number], times: number[]) {
    const issue = untouched();
    let at = 0;
    let tick = 0;
    const now = () => FILED + at + tick++;
    const maintainer = (words: string) =>
      issue.comments.push({ login: "maintainer-1", type: "User", body: words, at: now() });
    let handOff = false;
    let labeledBefore = false;
    let locallyListed = false;
    let agentsRead = false;
    let postRead = false;
    let unreadWords = false;
    const pending = [...order];
    const moments = [...times];

    const outside: Record<string, () => Promise<void> | void> = {
      event: () => {
        if (event === "author writes") {
          unreadWords = agentsRead && !postRead;
          issue.comments.push({
            login: "octo-reporter",
            type: "User",
            body: "It happens on 0.8.20 too.",
            at: now(),
          });
        }
        if (event === "labeled by hand") issue.labels.add(NEEDS_MAINTAINER);
        if (event === "maintainer answers") maintainer("I will look at this myself.");
        if (event === "closed") issue.state = "closed";
      },
      "local list": () => {
        const open = issue.state === "open" ? [api.listed()] : [];
        // The list reads a workflow comment's first line where a label does not settle it.
        const comments = api
          .commentsOf()
          .map((c) => ({ ...c, crewReply: c.user.type === "Bot" && c.body.startsWith(CREWMATE) }));
        const listing = owedItems({
          open,
          comments,
          permissions: { "maintainer-1": "admin" },
          local: { now: now(), sends: true },
        });
        locallyListed = listing.batches.flat().includes(412);
      },
      "local send": async () => {
        const meta = (await readMetas(api.gh, [412]))[412]!;
        if (!locallyListed || meta.state !== "open" || !owesReply(meta)) return;
        maintainer(body("Which version did you see this on?", "accepted"));
        issue.labels.delete(NEEDS_MAINTAINER);
        issue.labels.delete(NEEDS_REPRODUCE);
      },
    };
    /** Runs what the order puts before one step of GitHub's side. */
    const upTo = async (step: GitHubStep) => {
      while (pending.length && pending[0] !== step) {
        const next = pending.shift()!;
        if (!(next in outside)) continue;
        if (next !== "event" && !handOff) at = moments.shift()!;
        await outside[next]!();
      }
      if (pending[0] === step) pending.shift();
    };
    const api = fakeGitHub(issue, {
      now,
      before: async (write) => {
        // The first write is the label or, with none to add, the comment.
        if (write === "comment") await upTo("comment");
        else if (issue.comments.some((c) => c.type === "Bot")) await upTo("mark");
        else await upTo("label");
      },
    });

    await upTo("list");
    at = moments.shift()!;
    const open = issue.state === "open" ? [api.listed()] : [];
    const comments = api.commentsOf();
    const taken = githubTakes(
      owedItems({ open, comments, permissions: { "maintainer-1": "admin" } }),
      { open, now: now() },
    );
    await upTo("agents");
    const read = taken.batches.flat().length ? await readItems(api.gh) : undefined;
    agentsRead = true;
    await upTo("gate");
    at = moments.shift()!;
    const decisions: Decided[] = taken.batches.flat().length
      ? await gated(kind, api.gh, read)
      : taken.handOver.map(({ number, actAt }) => ({
          number,
          actAt,
          decision: "hand-over",
          action: { post: false, label: NEEDS_MAINTAINER },
        }));
    await upTo("read");
    postRead = true;
    at = moments.shift()!;
    labeledBefore = [NEEDS_MAINTAINER, NEEDS_REPRODUCE].some((name) => issue.labels.has(name));
    const botBefore = issue.comments.filter((c) => c.type === "Bot").length;
    // From the read to the last write is one job's step for one issue: no moment of its own.
    handOff = true;
    await postReplies({
      github: api.github,
      gh: api.gh,
      ...project,
      decisions,
      mainSetting: async () => BOTH_ON,
      now,
      pause: async () => {},
    });
    const botPosts = issue.comments.filter((c) => c.type === "Bot").length - botBefore;
    handOff = false;
    while (pending.length) {
      const next = pending.shift()!;
      if (!(next in outside)) continue;
      if (next !== "event" && moments.length) at = Math.max(at, moments.shift()!);
      await outside[next]!();
    }
    return { issue, labeledBefore, botPosts, unreadWords };
  }

  const orders = merges(GITHUB, LOCAL);

  /**
   * An order in which a whole local round, from its list to its send, fits between GitHub's read
   * of an issue and the end of its reply, which its time limit keeps under two minutes.
   */
  const roundInsideOnePost = (order: Slot[]) =>
    order.indexOf("local list") > order.indexOf("read") &&
    order.indexOf("local send") < order.indexOf("comment");

  it.each(Object.keys(KINDS) as Kind[])(
    "holds for %s in every order of both sides' steps, one act of someone else's and every age",
    async (kind) => {
      let cases = 0;
      let bot = 0;
      let local = 0;
      let unread = 0;
      for (const order of orders) {
        if (roundInsideOnePost(order)) continue;
        for (const event of EVENTS)
          for (let place = 0; place <= (event === "none" ? 0 : order.length); place++) {
            const whole: Slot[] =
              event === "none" ? order : [...order.slice(0, place), "event", ...order.slice(place)];
            for (const times of ages(5)) {
              const { issue, labeledBefore, botPosts, unreadWords } = await run(
                kind,
                whole,
                event,
                times,
              );
              const label = `${whole.join(" > ")} (${event}) at ${times.map((t) => t / HOUR).join(", ")}`;
              if (labeledBefore) expect(botPosts, `labeled: ${label}`).toBe(0);
              if (unreadWords) expect(botPosts, `unread words: ${label}`).toBe(0);
              unread += Number(unreadWords);
              // Two replies of ours with nobody else's words between them answer one act.
              const writers = issue.comments.map((c) =>
                c.body.startsWith(CREWMATE) ? "ours" : "other",
              );
              expect(writers.join(" "), label).not.toContain("ours ours");
              cases++;
              bot += botPosts;
              local += issue.comments.filter(
                (c) => c.login === "maintainer-1" && c.body.startsWith(CREWMATE),
              ).length;
            }
          }
      }
      // 36 orders less the 3 the condition leaves out, 1 + 4 x 10 placed events, 21 rising ages.
      expect(cases).toBe(33 * 41 * 21);
      // The cases reach both writers, and words the agents never read.
      expect(unread).toBeGreaterThan(0);
      expect(bot > 0).toBe(["bug", "welcome", "asks"].includes(kind));
      expect(local).toBeGreaterThan(0);
    },
  );
});

/**
 * Formal verification, bounded check. The rule, from INF-17646's approved plan ("no bug hears it
 * twice"): one bug gets the pull-request-welcome reply at most once, and never once the crew
 * accepted it. Every order of up to 5 of the 6 steps below, 9,330 cases, runs on the real list,
 * gate, posting, draft check and triage mark, with every agent always saying the bug is not high
 * priority. The local sender is an agent, so its step is the check its method names ("The send
 * task", "Every write"): it reads labels, authors and times alone, never a reply's words. A mark is
 * applied before the next step, as triage-mark.yml does within a minute of the comment.
 */
describe("Rule: no bug hears the pull-request-welcome reply twice", () => {
  const STEPS = [
    "GitHub's side runs",
    "local welcome",
    "local welcome after the reproduce step",
    "local first reply",
    "author writes",
    "maintainer accepts",
  ] as const;
  type Step = (typeof STEPS)[number];
  const DISPOSITION_LABELS = ["accepted", "duplicate", "pr-welcome", "released", WAITING];
  const isWelcome = (text: string) => readMark(text) === "pr-welcome";

  async function run(order: readonly Step[]) {
    const issue = untouched([NEEDS_TRIAGE, "bug"]);
    let tick = 0;
    const now = () => FILED + ++tick * MINUTE;
    const api = fakeGitHub(issue, { now });
    const github = {
      rest: {
        ...api.github.rest,
        repos: {
          getCollaboratorPermissionLevel: async ({ username }: { username: string }) => ({
            data: { permission: username === "maintainer-1" ? "admin" : "read" },
          }),
        },
      },
    };
    const maintainer = async (text: string) => {
      issue.comments.push({ login: "maintainer-1", type: "User", body: text, at: now() });
      const payload = {
        issue: { ...api.listed(), user: { login: "octo-reporter", id: 1 } },
        comment: { user: { login: "maintainer-1", id: 2 }, body: text },
      };
      await applyMark({
        github,
        context: { repo: project, payload },
        core: { info: () => undefined },
      });
    };
    const facts = async () => (await readMetas(api.gh, [412]))[412]!;
    let onAccepted = 0;
    const welcome = async (reproducedOn?: string) => {
      const meta = await facts();
      const newest = Date.parse(newestOutsideAct(meta));
      const ours = issue.comments.filter((c) => c.body.startsWith(CREWMATE) && c.at > newest);
      const undecided = !DISPOSITION_LABELS.some((name) => issue.labels.has(name));
      const follows = ours.length === 1 && (issue.labels.has(NEEDS_TRIAGE) || undecided);
      if (meta.state !== "open" || !(owesReply(meta) || follows)) return;
      const draft = renderBugWelcome({ author: "octo-reporter", reproducedOn });
      const labels = [...issue.labels];
      if (!checkDraft({ draft, author: "octo-reporter", bug: true, labels, reproducedOn }).ok)
        return;
      onAccepted += Number(issue.labels.has("accepted"));
      await maintainer(draft);
    };
    const steps: Record<Step, () => Promise<unknown>> = {
      "GitHub's side runs": async () => {
        const open = issue.state === "open" ? [api.listed()] : [];
        const comments = api
          .commentsOf()
          .map((c) => ({ ...c, crewReply: c.user.type === "Bot" && c.body.startsWith(CREWMATE) }));
        const listing = owedItems({ open, comments, permissions: { "maintainer-1": "admin" } });
        if (!githubTakes(listing, { open, now: now() }).batches.flat().length) return;
        const before = issue.comments.length;
        const accepted = issue.labels.has("accepted");
        await post(api, await gated("welcome", api.gh), now());
        onAccepted += Number(accepted && issue.comments.length > before);
      },
      "local welcome": () => welcome(),
      "local welcome after the reproduce step": () => welcome("v0.8.19"),
      "local first reply": async () => {
        if (owesReply(await facts())) await maintainer(KINDS.bug.text);
      },
      "author writes": async () => {
        issue.comments.push({
          login: "octo-reporter",
          type: "User",
          body: "It happens on 0.8.20 too.",
          at: now(),
        });
      },
      "maintainer accepts": () => maintainer(body("A fix is under way.", "accepted")),
    };
    for (const step of order) await steps[step]();
    const heard = issue.comments.filter((c) => isWelcome(c.body)).length;
    const afterFirst = issue.comments.some(
      (c, i) => isWelcome(c.body) && issue.comments[i - 1]?.body === KINDS.bug.text,
    );
    return { heard, afterFirst, onAccepted };
  }

  it("holds in every order of up to 5 steps, and lets the reply follow the crew's first one", async () => {
    let orders: Step[][] = [[]];
    const seen = { cases: 0, heard: 0, afterFirst: 0 };
    for (let length = 1; length <= 5; length++) {
      orders = orders.flatMap((order) => STEPS.map((step) => [...order, step]));
      for (const order of orders) {
        const { heard, afterFirst, onAccepted } = await run(order);
        expect(heard, order.join(" > ")).toBeLessThanOrEqual(1);
        expect(onAccepted, order.join(" > ")).toBe(0);
        seen.cases++;
        seen.heard += heard;
        seen.afterFirst += Number(afterFirst);
      }
    }
    expect(seen.cases).toBe(6 + 6 ** 2 + 6 ** 3 + 6 ** 4 + 6 ** 5);
    expect(seen.heard).toBeGreaterThan(0);
    expect(seen.afterFirst).toBeGreaterThan(0);
  });
});

describe("the hand-off", () => {
  const labeled = Array.from({ length: 23 }, (_, i) => ({
    number: 500 + i,
    createdAt: iso(FILED + i * MINUTE),
    labels: [NEEDS_REPRODUCE],
    allLabels: ["bug", NEEDS_REPRODUCE],
    comments: 1,
  }));

  it("lists every labeled issue, 20 digests to a file, and one with no digest by its number alone", () => {
    const digests = new Map(
      labeled
        .slice(1)
        .map(({ number }) => [
          number,
          { actAt: iso(FILED), digest: { number, problem: `Problem ${number}` } },
        ]),
    );
    const files = handoffFiles(labeled, digests, new Map(), new Map());
    expect(Object.keys(files)).toEqual(["index.json", "digests-1.json", "digests-2.json"]);
    expect(files["index.json"].items[0]).toEqual({
      number: 500,
      labels: [NEEDS_REPRODUCE],
      actAt: null,
      file: null,
    });
    expect(files["digests-1.json"]!.items).toHaveLength(20);
    expect(files["digests-2.json"]!.items.map((digest) => digest.number)).toEqual([521, 522]);
    // The list step reads the index, so it holds no word an item's reader wrote.
    expect(JSON.stringify(files["index.json"])).not.toContain("Problem");
  });

  // A bug a round on a real model showed: its proposer read "The crew has not replied yet" in a
  // digest written before GitHub's reply, and drafted that reporter a second first reply.
  it("tells the round how each issue stands now, not as its reader saw it before GitHub replied", async () => {
    const bot = { login: "github-actions[bot]", type: "Bot" };
    const reporter = { login: "octo-reporter", type: "User" };
    const comments: Record<number, unknown[]> = {
      1: [{ user: bot, body: `${CREWMATE}\n\nThanks.`, created_at: "2026-12-20T11:00:00Z" }],
      2: [{ user: bot, body: "A check's own note.", created_at: "2026-12-20T11:00:00Z" }],
      4: [
        { user: bot, body: `${CREWMATE}\n\nThanks.`, created_at: "2026-12-20T09:00:00Z" },
        { user: reporter, body: "It is back.", created_at: "2026-12-20T10:00:00Z" },
      ],
    };
    const repositoryUrl = "https://api.github.com/repos/infinitary-labs/infinitary-apps";
    const asked = new Set<number>();
    const timelines: number[] = [];
    const numberIn = (path: string) => Number(path.match(/issues\/(\d+)/)![1]);
    const gh = {
      read: async (path: string) => {
        if (path.includes("/collaborators/")) return { permission: "read" };
        asked.add(numberIn(path));
        if (numberIn(path) === 3) throw new Error("GitHub answered 502");
        return { state: "open", user: reporter, created_at: "2026-12-20T08:00:00Z", labels: [] };
      },
      readAll: async (path: string) => {
        if (!path.includes("/timeline")) return comments[numberIn(path)]!;
        timelines.push(numberIn(path));
        if (numberIn(path) === 3) throw new Error("GitHub answered 502");
        // Pull request 420 names issue 5, as another project's 422 does; 421, now closed, named issue 2.
        const pulls =
          numberIn(path) === 5
            ? [
                { number: 420, state: "open", repository_url: repositoryUrl },
                { number: 422, state: "open", repository_url: `${repositoryUrl}-fork` },
              ]
            : [{ number: 421, state: "closed", repository_url: repositoryUrl }];
        return pulls.map((pull) => ({
          event: "cross-referenced",
          source: { issue: { ...pull, pull_request: {} } },
        }));
      },
    };
    const actAt = "2026-12-20T10:00:00Z";
    const since = "The crew has not replied yet.";
    const allLabels = ["bug", NEEDS_REPRODUCE];
    const issues = [1, 2, 3, 4, 5, 6].map((number) => ({
      number,
      createdAt: iso(FILED),
      labels: [NEEDS_REPRODUCE],
      allLabels,
      comments: number === 5 ? 0 : 1,
      repositoryUrl,
    }));
    // The previous hand-off found issue 6's reply time; GitHub's list says issue 5 has no comment.
    const known = "2026-12-20T12:00:00.000Z";
    const digests = new Map(
      issues.map(({ number }) => [
        number,
        {
          actAt,
          digest: {
            number,
            labels: ["needs triage"],
            sinceCrewReply: since,
            ...(number === 2 ? { openPulls: [421] } : {}),
            ...(number === 6 ? { crewRepliedAt: known } : {}),
          },
        },
      ]),
    );
    const times = await replyTimes(gh, issues, digests);
    const files = handoffFiles(issues, digests, times, await pullsNaming(gh, issues, times));
    const labels = allLabels;
    expect(files["digests-1.json"]!.items).toEqual([
      { actAt, number: 1, labels, crewRepliedAt: "2026-12-20T11:00:00.000Z" },
      { actAt, number: 2, labels, crewRepliedAt: null, sinceCrewReply: since },
      { actAt, number: 3, labels, crewRepliedAt: "unknown", openPulls: "unknown" },
      {
        actAt,
        number: 4,
        labels,
        crewRepliedAt: "2026-12-20T09:00:00.000Z",
        sinceCrewReply: since,
      },
      { actAt, number: 5, labels, crewRepliedAt: null, sinceCrewReply: since, openPulls: [420] },
      { actAt, number: 6, labels, crewRepliedAt: known },
    ]);
    // Every workflow of the repository shares GitHub's hourly limit, so a fact already held is not asked again.
    expect([...asked]).toEqual([1, 2, 3, 4]);
    // A round is owed the reason for a missing first reply alone.
    expect(timelines).toEqual([2, 3, 5]);
  });

  it("reads the open issues of both labels once each, oldest first, and no pull request", async () => {
    const repositoryUrl = "https://api.github.com/repos/infinitary-labs/infinitary-apps";
    const issue = (number: number, extra = {}) => ({
      number,
      created_at: iso(FILED + number * MINUTE),
      labels: [{ name: "bug" }],
      comments: 2,
      repository_url: repositoryUrl,
      ...extra,
    });
    // Without its repository, every pull request that names an issue would read as another project's.
    const facts = { allLabels: ["bug"], comments: 2, repositoryUrl };
    const readAll = async (path: string) =>
      path.includes("reproduce")
        ? [issue(9), issue(3)]
        : [issue(3), issue(5, { pull_request: {} }), issue(4)];
    expect(await readLabeled({ readAll })).toEqual([
      {
        number: 3,
        createdAt: iso(FILED + 3 * MINUTE),
        labels: [NEEDS_REPRODUCE, NEEDS_MAINTAINER],
        ...facts,
      },
      { number: 4, createdAt: iso(FILED + 4 * MINUTE), labels: [NEEDS_MAINTAINER], ...facts },
      { number: 9, createdAt: iso(FILED + 9 * MINUTE), labels: [NEEDS_REPRODUCE], ...facts },
    ]);
  });

  it("keeps the previous hand-off's digest until a newer read of the issue replaces it", () => {
    const [source, previous] = [scratch(), scratch()];
    const save = (dir: string, name: string, value: unknown) =>
      writeFileSync(join(dir, name), JSON.stringify(value));
    save(previous, "digests-1.json", {
      items: [
        { actAt: iso(FILED), number: 1, problem: "old", crewRepliedAt: iso(FILED + MINUTE) },
        { actAt: iso(FILED), number: 2, problem: "kept" },
      ],
    });
    save(source, "digest-1.json", {
      items: [
        { number: 1, actAt: iso(FILED + HOUR), problem: "new" },
        { number: 3, problem: "undated" },
      ],
    });
    expect(Object.fromEntries(readDigests({ source, previous }))).toEqual({
      // The reader never writes the reply time, so the newer digest takes over the known one.
      1: {
        actAt: iso(FILED + HOUR),
        digest: { number: 1, problem: "new", crewRepliedAt: iso(FILED + MINUTE) },
      },
      2: { actAt: iso(FILED), digest: { number: 2, problem: "kept" } },
    });
  });

  it("carries digests only from this repository's own intake run on main", () => {
    expect(isOwnRun(OWN_RUN, "intake-shadow.yml")).toBe(true);
    for (const change of [
      { path: ".github/workflows/ci.yml" },
      { head_branch: "someone/branch" },
      { event: "pull_request" },
      { head_repository: OUTSIDE_RUN.head_repository },
    ])
      expect(isOwnRun({ ...OWN_RUN, ...change }, "intake-shadow.yml"), JSON.stringify(change)).toBe(
        false,
      );
  });
});
