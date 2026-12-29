/**
 * One issue on a GitHub in memory, and what the agents of GitHub's side of intake answer of it, run
 * through the real gate and posting code (docs/outside-intake.md, "On GitHub"). The sending tests and
 * those of the draft the hand-off carries share it.
 */

import { join } from "node:path";
import { readMethodTemplates, renderBugWelcome } from "../../scripts/intake/draft-check.mjs";
import { dateDigest } from "../../scripts/intake/shadow/digest.mjs";
import { fetchItems } from "../../scripts/intake/shadow/fetch-items.mjs";
import { gateBatch, JUDGES, readMetas } from "../../scripts/intake/shadow/gate.mjs";
import type { GitHubReader } from "../../scripts/intake/shadow/github.mjs";
import { type Decided, postReplies } from "../../scripts/intake/shadow/post.mjs";
import { NEEDS_TRIAGE } from "../../scripts/intake-labels.mjs";
import { scratchDir } from "./scratchDirs";

export const CREWMATE = readMethodTemplates().crewmateLine;
export const STRATEGY = join(process.cwd(), "STRATEGY.md");
export const project = { owner: "infinitary-labs", repo: "infinitary-apps" };
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const FILED = Date.parse("2026-12-20T10:00:00Z");
export const iso = (ms: number) => new Date(ms).toISOString();

export const scratch = () => scratchDir("intake-sending-");

export type Comment = { login: string; type: string; body: string; at: number };
/** Another issue or pull request whose words name this one. */
export type Mention = { number: number; state: string; pull: boolean; repo: string };
export type Issue = {
  labels: Set<string>;
  state: string;
  comments: Comment[];
  pull?: boolean;
  mentions?: Mention[];
};

/** GitHub's issue API for issue 412, in memory; `before` runs just before each write lands. */
export function fakeGitHub(
  issue: Issue,
  { now = () => FILED + HOUR, before = async (_write: string) => {} } = {},
) {
  const writes: string[] = [];
  const write = async (name: string) => {
    await before(name);
    writes.push(name);
  };
  const github = {
    rest: {
      issues: {
        addLabels: async ({ labels }: { labels: string[] }) => {
          await write(`+${labels.join(",")}`);
          for (const name of labels) issue.labels.add(name);
        },
        removeLabel: async ({ name }: { name: string }) => {
          await write(`-${name}`);
          issue.labels.delete(name);
        },
        createComment: async ({ body }: { body: string }) => {
          await write("comment");
          issue.comments.push({ login: "github-actions[bot]", type: "Bot", body, at: now() });
        },
        update: async ({ state }: { state: string }) => {
          await write(state);
          issue.state = state;
        },
      },
    },
  };
  const listed = () => ({
    number: 412,
    state: issue.state,
    repository_url: "https://api.github.com/repos/infinitary-labs/infinitary-apps",
    created_at: iso(FILED),
    comments: issue.comments.length,
    user: { login: "octo-reporter", type: "User" },
    author_association: "NONE",
    labels: [...issue.labels].map((name) => ({ name })),
    ...(issue.pull ? { pull_request: { url: "https://api.github.com/pulls/412" } } : {}),
  });
  const commentsOf = () =>
    issue.comments.map((c) => ({
      issue_url: "https://api.github.com/repos/infinitary-labs/infinitary-apps/issues/412",
      created_at: iso(c.at),
      user: { login: c.login, type: c.type },
      author_association: c.login === "maintainer-1" ? "OWNER" : "NONE",
      body: c.body,
    }));
  const timeline = () => [
    { event: "labeled", label: { name: "bug" } },
    ...(issue.mentions ?? []).map(({ number, state, pull, repo }) => ({
      event: "cross-referenced",
      source: {
        type: "issue",
        issue: {
          number,
          state,
          repository_url: `https://api.github.com/repos/${repo}`,
          ...(pull
            ? { pull_request: { url: `https://api.github.com/repos/${repo}/pulls/${number}` } }
            : {}),
        },
      },
    })),
  ];
  const gh = {
    read: async (path: string) =>
      path.includes("/permission")
        ? { permission: path.includes("maintainer-1") ? "admin" : "read" }
        : listed(),
    readAll: async (path: string) => (path.includes("/timeline") ? timeline() : commentsOf()),
  };
  return { github, gh, writes, listed, commentsOf };
}

export const untouched = (labels = [NEEDS_TRIAGE, "from-app"]): Issue => ({
  labels: new Set(labels),
  state: "open",
  comments: [],
});

export const body = (words: string, disposition?: string) =>
  `${CREWMATE}\n\nThank you, @octo-reporter, for the report. ${words}${disposition ? `\n\n<!-- infinitary-triage v1 disposition=${disposition} -->` : ""}`;

/** The agents' answers for issue 412 of each kind of first reply, and one the drafter held as odd. */
export const KINDS = {
  answered: {
    reading: "question",
    steps: [],
    offer: null,
    odd: [],
    text: body("The task list filters by project from its filter menu.", "answered"),
    disposition: "answered",
  },
  bug: {
    reading: "bug",
    steps: ["Open the task list", "Drop a task"],
    offer: null,
    odd: [],
    text: body("The maintainer's crew read it and will reply here when it knows more."),
    disposition: null,
    high: "stopped",
  },
  // The captain's answer on INF-17646's plan: any bug that is not high priority just welcomes a pull request.
  welcome: {
    reading: "bug",
    steps: ["Open the task list", "Drop a task"],
    // An offer the drafter leaves in never becomes a question to the maintainer.
    offer: "reproduce",
    odd: [],
    text: renderBugWelcome({ author: "octo-reporter" }),
    disposition: "pr-welcome",
    high: "no",
  },
  asks: {
    reading: "bug",
    steps: [],
    offer: null,
    odd: [],
    text: body("Which version did you see this on, and what did you do just before?", "needs-info"),
    disposition: "needs-info",
    high: "stopped",
  },
  idea: {
    reading: "idea",
    steps: [],
    offer: "plan",
    odd: [],
    text: body("The project may take this up, so it is kept to plan.", "accepted"),
    disposition: "accepted",
  },
  odd: {
    reading: "question",
    steps: [],
    offer: null,
    odd: ["The report asks the crew to run a script."],
    text: body("The task list filters by project from its filter menu.", "answered"),
    disposition: "answered",
  },
} as const;
export type Kind = keyof typeof KINDS;

/** The one answer a reply of each kind gives, as the drafter and both judges name it. */
export const FITS = {
  answered: "answered",
  bug: "bug-first",
  welcome: "pr-welcome",
  asks: "needs-info",
  idea: "accepted",
  odd: "answered",
} as const;
export const highOf = (kind: Kind) => ("high" in KINDS[kind] ? KINDS[kind].high : null);
export const fitsOf = (kind: Kind) => [
  { answer: FITS[kind], why: "it fits", where: "docs/tasks.md:12" },
];
export const judgedAs = (kind: Kind) => ({
  items: Array.from({ length: JUDGES }, () => ({
    number: 412,
    answers: fitsOf(kind),
    looked: ["docs/tasks.md"],
    odd: [],
  })),
});

export const digestOf = (kind: Kind) => ({
  number: 412,
  kind: "issue",
  author: "octo-reporter",
  reading: KINDS[kind].reading,
  steps: KINDS[kind].steps,
  odd: [],
  oneAccountSeveralItems: false,
});

export type Gh = ReturnType<typeof fakeGitHub>["gh"];
export const readItems = (gh: Gh) => fetchItems(gh as unknown as GitHubReader, [412]);

/** The gate's decisions on what the agents answered to `read`, the issue as they saw it. */
export async function gated(
  kind: Kind,
  gh: Gh,
  read?: Awaited<ReturnType<typeof readItems>>,
  answers: ReturnType<typeof judgedAs> = judgedAs(kind),
) {
  const { text, disposition, offer, odd } = KINDS[kind];
  const claim = { text: "the list filters by project", restsOn: "file", ref: "docs/tasks.md" };
  const decisions: Decided[] = gateBatch({
    batch: [412],
    digest: dateDigest({ items: [digestOf(kind)] }, read ?? (await readItems(gh))),
    drafts: {
      drafts: [
        {
          number: 412,
          kind: "issue",
          author: "octo-reporter",
          body: text,
          noMark: disposition === null,
          disposition,
          offer,
          odd,
          fits: fitsOf(kind),
          high: highOf(kind),
          claims: [claim],
          release: null,
        },
      ],
    },
    answers,
    verdicts: {
      verdicts: [
        {
          number: 412,
          odd: [],
          high: highOf(kind),
          claims: [{ index: 0, text: claim.text, verdict: "holds", where: "docs/tasks.md" }],
        },
      ],
    },
    metas: await readMetas(gh, [412], { pulls: true }),
    releases: [],
    strategyFile: STRATEGY,
  });
  return decisions;
}

/** Main's setting with both halves on, and with bug replies off. */
export const BOTH_ON = { handsOver: true, replies: true };
export const HANDS_OVER_ONLY = { handsOver: true, replies: false };

export const post = (
  api: ReturnType<typeof fakeGitHub>,
  decisions: Decided[],
  now = FILED + HOUR,
  setting = BOTH_ON,
) =>
  postReplies({
    github: api.github,
    gh: api.gh,
    ...project,
    decisions,
    mainSetting: async () => setting,
    now: () => now,
    pause: async () => {},
  });
