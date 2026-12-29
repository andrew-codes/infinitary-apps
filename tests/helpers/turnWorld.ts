/**
 * One open outside item on GitHub, in memory, for tests/whose-turn.test.ts: the parts of GitHub's
 * REST and GraphQL answers the intake label scripts read, built from what happened on the item.
 */

import { readMethodTemplates } from "../../scripts/intake/draft-check.mjs";
import { REQUIRED } from "../../scripts/intake-labels.mjs";

const MINUTE = 60_000;
const START = Date.parse("2026-12-20T15:00:00Z");
const PROJECT = { owner: "infinitary-labs", repo: "infinitary-apps" };
export const NUMBER = 50;
export const AUTHOR = { login: "octo-contributor", id: 98765432, type: "User" };
export const MAINTAINER = { login: "infinitary-maintainer", id: 1001, type: "User" };
const BOT = { login: "github-actions[bot]", id: 41898282, type: "Bot" };
export const CREWMATE_LINE = readMethodTemplates().crewmateLine;

type User = typeof AUTHOR;
type Comment = { id: number; user: User; body: string; created_at: string; edits: Edit[] };
type Edit = { at: string; by: User };
type Run = { id: number; name: string; conclusion: string; jobs: Record<string, unknown>[] };
type Params = Record<string, never> & { sha?: string; ref?: string; body?: string };
/** Writes a run left for later, so the runs of two events overlap. */
type LabelWrite = () => void;

/** GraphQL names a bot without the suffix REST gives its login. */
const actor = (user: User) => ({
  __typename: user.type,
  login: user.login.replace(/\[bot\]$/, ""),
});

/** Whether a query asks for a kind of timeline event on this kind of item; one for a single item names both kinds' fields. */
function asksFor(query: string, kind: "issue" | "pull", type: string) {
  const [first = "", pull = first] = query.split("... on PullRequest {");
  const fields = kind === "pull" ? pull : first;
  const constant = type.replace(/(?!^)[A-Z]/g, "_$&").toUpperCase();
  return (
    fields.includes(`... on ${type} {`) &&
    (/itemTypes: \[(.*?)\]/.exec(fields)?.[1] ?? "").split(", ").includes(constant)
  );
}

/** GitHub names a text's newest edit and editor alone. */
const newestEdit = (edits: readonly Edit[]) => {
  const last = edits.at(-1);
  return { lastEditedAt: last?.at ?? null, editor: last ? actor(last.by) : null };
};

export class TurnWorld {
  readonly labels: Set<string>;
  readonly comments: Comment[] = [];
  /** What the author or a maintainer did that GitHub keeps on the item's timeline, by its GraphQL type. */
  readonly timeline: { type: string; at: string; by: User }[] = [];
  /** Each version's required statuses, its checks' runs and when it arrived. */
  readonly versions: { sha: string; arrived: string; states: string[]; runs: Run[] }[] = [];
  /** Edits of the description, oldest first. */
  readonly edits: Edit[] = [];
  labelWrites = 0;
  private minute = 0;
  private ids = 100;

  readonly kind: "issue" | "pull";

  constructor(kind: "issue" | "pull") {
    this.kind = kind;
    this.labels = new Set(["needs triage"]);
    if (kind === "pull") this.push("success");
  }

  /** The time now; `tick` moves it on, so no two events share one. */
  get now() {
    return new Date(START + this.minute * MINUTE).toISOString();
  }
  tick() {
    this.minute++;
  }
  get head() {
    return this.versions.at(-1)!;
  }
  nextSha() {
    return String(this.versions.length + 1).padStart(40, "a");
  }
  push(careful: "success" | "failure") {
    this.versions.push({
      sha: this.nextSha(),
      arrived: this.now,
      states: ["success", careful],
      runs: [],
    });
  }
  comment(user: User, body: string) {
    const made = { id: this.ids++, user, body, created_at: this.now, edits: [] as Edit[] };
    this.comments.push(made);
    return made;
  }
  /** `ci` finishes on the newest version: a new run, or a rerun of the one it has. */
  finishCi(conclusion: "success" | "failure") {
    const run = this.head.runs[0] ?? { id: this.ids++, name: "ci", conclusion, jobs: [] };
    run.conclusion = conclusion;
    run.jobs = [
      {
        id: this.ids++,
        run_id: run.id,
        name: "Pull request · Unit tests",
        status: "completed",
        conclusion,
      },
    ];
    this.head.runs = [run];
    return run;
  }

  /** The item as a webhook or a list names it, its labels as they are now. */
  item() {
    return {
      number: NUMBER,
      state: "open",
      user: AUTHOR,
      labels: [...this.labels].map((name) => ({ name })),
      ...(this.kind === "pull" ? { pull_request: { url: "pulls/50" } } : {}),
    };
  }
  private pull() {
    return {
      ...this.item(),
      head: { sha: this.head.sha, repo: { full_name: `${AUTHOR.login}/${PROJECT.repo}` } },
      base: { ref: "main" },
    };
  }

  /** The item as GraphQL answers the fields scripts/intake/turn-facts.mjs asks for, with the timeline events `query` names. */
  node(query = "") {
    const { head } = this.kind === "pull" ? this : { head: null };
    return {
      __typename: this.kind === "pull" ? "PullRequest" : "Issue",
      id: "item",
      closed: false,
      number: NUMBER,
      createdAt: new Date(START).toISOString(),
      authorAssociation: "NONE",
      author: actor(AUTHOR),
      ...newestEdit(this.edits),
      labels: { nodes: [...this.labels].map((name) => ({ name })) },
      comments: {
        pageInfo: { hasPreviousPage: false, startCursor: null },
        nodes: this.comments.map((each) => ({
          id: `comment-${each.id}`,
          createdAt: each.created_at,
          ...newestEdit(each.edits),
          body: each.body,
          author: actor(each.user),
        })),
      },
      timelineItems: {
        nodes: this.timeline
          .filter(({ type }) => asksFor(query, this.kind, type))
          .map(({ type, at, by }) => ({ __typename: type, createdAt: at, actor: actor(by) })),
      },
      ...(head && {
        isCrossRepository: true,
        baseRefName: "main",
        headRefOid: head.sha,
        commits: {
          nodes: [
            {
              commit: {
                oid: head.sha,
                committedDate: head.arrived,
                status: {
                  contexts: REQUIRED.map((context, at) => ({
                    context,
                    state: head.states[at]!.toUpperCase(),
                  })),
                },
                checkSuites: { nodes: [{ createdAt: head.arrived }] },
              },
            },
          ],
        },
      }),
    };
  }

  /** Every edit of a comment, or of the description, newest first and with the text as it was written, as GitHub keeps them. */
  private history(comment?: string) {
    const text = this.comments.find((each) => String(each.id) === comment);
    const written = text
      ? { at: text.created_at, by: text.user }
      : { at: new Date(START).toISOString(), by: AUTHOR };
    return {
      pageInfo: { hasNextPage: false, endCursor: null },
      nodes: [written, ...(text ?? this).edits]
        .reverse()
        .map(({ at, by }) => ({ editedAt: at, editor: actor(by) })),
    };
  }

  /** actions/github-script's `github` for one run; `held` keeps the run's label writes instead of making them. */
  client(held?: LabelWrite[]) {
    const label = (write: LabelWrite) => {
      if (held) held.push(write);
      else write();
      return { data: {} };
    };
    const graphql = async (query: string) => {
      const text = query.match(/node\(id: "(?:comment-(\d+)|item)"\)/);
      if (text) return { node: { userContentEdits: this.history(text[1]) } };
      const found = {
        pageInfo: { hasNextPage: false, endCursor: null },
        nodes: [this.node(query)],
      };
      const none = { ...found, nodes: [] };
      const pull = this.kind === "pull";
      return {
        rateLimit: { cost: 1, remaining: 900 },
        repository: query.includes("issueOrPullRequest")
          ? { issueOrPullRequest: this.node(query) }
          : { issues: pull ? none : found, pullRequests: pull ? found : none },
      };
    };
    return {
      graphql,
      paginate: async (list: (params: Params) => Promise<{ data: unknown }>, params: Params) =>
        (await list(params)).data,
      rest: {
        repos: {
          getCollaboratorPermissionLevel: async ({ username }: { username: string }) => ({
            data: { permission: username === MAINTAINER.login ? "admin" : "read" },
          }),
          listCommitStatusesForRef: async ({ ref }: Params) => ({
            data: REQUIRED.map((context, at) => ({
              context,
              state: this.versions.find((each) => each.sha === ref)?.states[at],
            })),
          }),
        },
        pulls: {
          get: async () => ({ data: this.pull() }),
          list: async () => ({ data: [this.pull()] }),
        },
        actions: {
          listWorkflowRunsForRepo: async ({ head_sha }: { head_sha: string }) => ({
            data: this.versions
              .find((each) => each.sha === head_sha)!
              .runs.map((run) => ({ ...run, status: "completed" })),
          }),
          listJobsForWorkflowRun: async ({ run_id }: { run_id: number }) => ({
            data:
              this.versions.flatMap((each) => each.runs).find((run) => run.id === run_id)?.jobs ??
              [],
          }),
          // Main passes: every failed check is the pull request's own.
          listWorkflowRuns: async () => ({
            data: { workflow_runs: [{ id: 1, conclusion: "success" }] },
          }),
        },
        issues: {
          listComments: async () => ({ data: this.comments.map((each) => ({ ...each })) }),
          createComment: async ({ body }: Params) => ({ data: this.comment(BOT, body!) }),
          updateComment: async ({ comment_id, body }: { comment_id: number; body: string }) => {
            Object.assign(this.comments.find((each) => each.id === comment_id)!, {
              body,
              edits: [{ at: this.now, by: BOT }],
            });
            return { data: {} };
          },
          addLabels: async ({ labels }: { labels: string[] }) =>
            label(() => {
              this.labelWrites++;
              for (const name of labels) this.labels.add(name);
            }),
          removeLabel: async ({ name }: { name: string }) =>
            label(() => {
              this.labelWrites++;
              this.labels.delete(name);
            }),
        },
      },
    };
  }

  context(eventName: string, payload: Record<string, unknown>) {
    return { repo: PROJECT, eventName, serverUrl: "https://github.com", payload };
  }
  pullEvent(sender: User) {
    return this.context("pull_request_target", { pull_request: { number: NUMBER }, sender });
  }
  commentEvent(comment: Comment) {
    return this.context("issue_comment", { issue: this.item(), comment, sender: comment.user });
  }
  runEvent(run: Run) {
    return this.context("workflow_run", {
      workflow_run: {
        ...run,
        event: "pull_request",
        head_sha: this.head.sha,
        head_repository: { full_name: `${AUTHOR.login}/${PROJECT.repo}` },
      },
    });
  }
}
