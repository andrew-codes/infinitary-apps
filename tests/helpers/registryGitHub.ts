/**
 * A repository as the registry's scripts see it through GitHub's REST and GraphQL APIs
 * (docs/public-ci.md, "The registry"): branches of commits of whole trees, pull requests, issues,
 * comments and statuses, held in memory. Every request is kept, and every write with its body, so a
 * test can say what was asked and what was touched. The shapes of the GraphQL answers and errors are
 * as GitHub gave them on December 26, 2026.
 */

import { createHash } from "node:crypto";
import { gitHub } from "../../scripts/registry/github.mjs";

const BOT = "github-actions[bot]";
type Files = Record<string, { content: string; mode: string }>;
type Commit = { sha: string; parents: string[]; files: Files; message?: string };
export type Pull = {
  number: number;
  state: string;
  base: { ref: string };
  head: { sha: string };
  user: { id: number; login: string };
  commits: number;
  merged?: boolean;
  createdAt: string;
  /** When it last changed, where that is not when it was opened. */
  updatedAt?: string;
  /** What its timeline holds besides labels, such as `HeadRefForcePushedEvent`. */
  events: { __typename: string; createdAt: string; label?: { name: string } }[];
};
/** Another person's repository: `branch` holds its default branch's commits, newest last, `others` those elsewhere. */
type Repository = {
  id: number;
  private: boolean;
  /** GraphQL keeps this one to itself and still answers for the others it was asked about. */
  forbidden?: boolean;
  owner: { id: number };
  branch?: { oid: string; committedDate: string }[];
  others?: { oid: string; committedDate: string }[];
};
type Issue = {
  number: number;
  title?: string;
  state: string;
  body: string;
  user: { id: number; login: string };
  labels: { name: string }[];
  pull_request?: unknown;
};
type Comment = { id: number; issue: number; user: { login: string }; body: string };

const sha = (text: string) => createHash("sha1").update(text).digest("hex");
const blob = (text: string) => sha(`blob ${Buffer.byteLength(text)}\0${text}`);
/** Past this, GitHub's contents request answers a file with no text. */
const CONTENTS_CAP = 1024 * 1024;

export class FakeRegistry {
  commits = new Map<string, Commit>();
  refs: Record<string, string> = {};
  blobs = new Map<string, string>();
  trees = new Map<string, Files>();
  pulls = new Map<number, Pull>();
  issues = new Map<number, Issue>();
  comments: Comment[] = [];
  statuses = new Map<string, { context: string; state: string }[]>();
  repositories = new Map<string, Repository>();
  requests: string[] = [];
  /** Answers a request in GitHub's place: a status to fail it with, or a body; undefined leaves it alone. */
  instead: (request: { method: string; path: string; query: string }) => unknown = () => undefined;
  now = () => new Date().toISOString();
  writes: { method: string; path: string; body: unknown }[] = [];
  dispatches: Record<string, string>[] = [];
  private next = 0;
  /** Stands for GraphQL finding nothing at a version that does hold listings. */
  listingsUnanswered = false;

  constructor() {
    this.refs.main = this.commit([], { "README.md": { content: "app\n", mode: "100644" } });
    this.refs.registry = this.commit([], {
      "index.json": { content: '{\n  "version": 1,\n  "listings": []\n}\n', mode: "100644" },
    });
  }

  client() {
    return gitHub({ repository: "octo-org/apps", token: "stand-in", fetchImpl: this.fetch });
  }

  readonly fetch = (async (url: string, init: { method: string; body?: string }) => {
    const { pathname, searchParams } = new URL(url);
    const path = pathname.replace("/repos/octo-org/apps", "");
    const body = init.body ? JSON.parse(init.body) : undefined;
    this.requests.push(`${init.method} ${path}`);
    const query = path === "/graphql" ? (body.query as string) : "";
    const planned = this.instead({ method: init.method, path, query });
    if (planned === undefined && !query && init.method !== "GET")
      this.writes.push({ method: init.method, path, body });
    const answer = planned ?? this.answer(init.method, path, searchParams, body, query);
    const status = answer === undefined ? 404 : typeof answer === "number" ? answer : 200;
    return new Response(typeof answer === "number" ? "" : JSON.stringify(answer ?? {}), { status });
  }) as unknown as typeof fetch;

  private answer(
    method: string,
    path: string,
    search: URLSearchParams,
    body: unknown,
    query: string,
  ): unknown {
    // GraphQL is only ever asked to read.
    if (query) return this.query(query);
    return method === "GET" ? this.read(path, search) : this.write(method, path, body);
  }

  commit(parents: string[], files: Files, message?: string) {
    const id = sha(`commit ${this.next++} ${parents.join(" ")} ${JSON.stringify(files)}`);
    this.commits.set(id, { sha: id, parents, files, message });
    this.trees.set(sha(`tree ${id}`), files);
    this.keep(files);
    return id;
  }

  private keep(files: Files) {
    for (const { content } of Object.values(files)) {
      // Hashing thousands of unchanged files again on every commit would be most of a test's time.
      if (this.hashes.has(content)) continue;
      this.hashes.set(content, blob(content));
      this.blobs.set(this.hashes.get(content) as string, content);
    }
  }
  private hashes = new Map<string, string>();
  private blobOf = (content: string) => this.hashes.get(content) ?? blob(content);

  private at(ref: string) {
    return this.commits.get(this.refs[ref] ?? ref);
  }

  /** The message of the commit `ref` points at. */
  message(ref = "registry") {
    return this.at(ref)?.message;
  }

  files(ref = "registry") {
    return Object.fromEntries(
      Object.entries(this.at(ref)?.files ?? {}).map(([path, file]) => [path, file.content]),
    );
  }

  private ancestors(id: string): Set<string> {
    const seen = new Set<string>();
    const queue = [id];
    while (queue.length) {
      const next = queue.pop() as string;
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(...(this.commits.get(next)?.parents ?? []));
    }
    return seen;
  }

  /** A pull request of one commit adding `changes` on top of `from`. */
  open(
    number: number,
    user: { id: number; login: string },
    changes: Record<string, string>,
    {
      base = "registry",
      from = base,
      mode = "100644",
      commits = 1,
    }: { base?: string; from?: string; mode?: string; commits?: number } = {},
  ) {
    const parent = this.refs[from] as string;
    const files = { ...this.commits.get(parent)?.files };
    for (const [path, content] of Object.entries(changes)) files[path] = { content, mode };
    const head = this.commit([parent], files);
    this.pulls.set(number, {
      number,
      state: "open",
      base: { ref: base },
      head: { sha: head },
      user,
      commits,
      createdAt: this.now(),
      events: [],
    });
    this.statuses.set(head, [{ context: "Contributor License Agreement", state: "success" }]);
    return this.pulls.get(number) as Pull;
  }

  report(
    number: number,
    user: { id: number; login: string },
    body: string,
    labels = ["listing report"],
  ) {
    this.issues.set(number, {
      number,
      state: "open",
      body,
      user,
      labels: labels.map((name) => ({ name })),
    });
  }

  labels(number: number) {
    return (this.issues.get(number)?.labels ?? []).map((label) => label.name);
  }

  comment(number: number) {
    return this.comments.filter((each) => each.issue === number).at(-1)?.body ?? "";
  }

  private changed(pull: Pull) {
    const head = this.commits.get(pull.head.sha) as Commit;
    const before = this.commits.get(head.parents[0] as string)?.files ?? {};
    const paths = new Set([...Object.keys(before), ...Object.keys(head.files)]);
    return [...paths]
      .filter((path) => before[path]?.content !== head.files[path]?.content)
      .map((filename) => ({
        filename,
        status: !before[filename] ? "added" : !head.files[filename] ? "removed" : "modified",
      }));
  }

  private read(path: string, query: URLSearchParams): unknown {
    for (const [pattern, answer] of this.reads) {
      const found = path.match(pattern);
      if (found) return answer(found[1] as string, query);
    }
    return undefined;
  }

  private readonly reads: [RegExp, (part: string, query: URLSearchParams) => unknown][] = [
    [
      /^\/pulls$/,
      (_, query) =>
        [...this.pulls.values()].filter(
          (p) => p.state === "open" && p.base.ref === query.get("base"),
        ),
    ],
    [/^\/pulls\/(\d+)$/, (number) => this.pulls.get(Number(number))],
    [/^\/pulls\/(\d+)\/files$/, (number) => this.changed(this.pulls.get(Number(number)) as Pull)],
    [
      /^\/git\/commits\/(\w+)$/,
      (id) => {
        const commit = this.commits.get(id);
        return (
          commit && {
            tree: { sha: sha(`tree ${commit.sha}`) },
            parents: commit.parents.map((p) => ({ sha: p })),
          }
        );
      },
    ],
    [
      /^\/git\/trees\/(\w+)$/,
      (id, query) => {
        const files = Object.entries(this.trees.get(id) ?? this.at(id)?.files ?? {});
        // Without `recursive`, GitHub names the top folder's entries alone.
        const top = () =>
          [...new Set(files.map(([path]) => path.split("/")[0] as string))].map((path) => {
            const file = files.find(([each]) => each === path)?.[1];
            if (file) return { path, sha: this.blobOf(file.content) };
            const inside = files.filter(([each]) => each.startsWith(`${path}/`));
            const folder = Object.fromEntries(
              inside.map(([each, held]) => [each.slice(path.length + 1), held]),
            );
            const tree = sha(inside.map(([each, { content }]) => each + content).join("\n"));
            this.trees.set(tree, folder);
            return { path, sha: tree };
          });
        const all = () =>
          files.map(([path, { content, mode }]) => ({
            path,
            mode,
            size: Buffer.byteLength(content),
            sha: this.blobOf(content),
          }));
        return { tree: query.get("recursive") ? all() : top(), truncated: false };
      },
    ],
    [
      /^\/git\/blobs\/(\w+)$/,
      (id) => {
        const text = this.blobs.get(id);
        return text === undefined ? text : { content: Buffer.from(text).toString("base64") };
      },
    ],
    [
      /^\/compare\/(\w+\.\.\.\w+)$/,
      (range) => {
        const [base, ref] = range.split("...") as [string, string];
        const head = this.refs[ref] as string;
        if (base === head) return { status: "identical" };
        if (this.ancestors(head).has(base)) return { status: "ahead" };
        // GitHub answers 404 for two commits with no history in common.
        const shared = [...this.ancestors(base)].some((id) => this.ancestors(head).has(id));
        return shared ? { status: "diverged" } : undefined;
      },
    ],
    [
      /^\/contents\/(.+)$/,
      (path, query) => {
        const file = this.at(query.get("ref") as string)?.files[path];
        if (!file) return undefined;
        const empty = Buffer.byteLength(file.content) > CONTENTS_CAP;
        return {
          sha: this.blobOf(file.content),
          content: empty ? "" : Buffer.from(file.content).toString("base64"),
        };
      },
    ],
    [/^\/git\/ref\/heads\/registry$/, () => ({ object: { sha: this.refs.registry } })],
    [/^\/commits\/(\w+)\/statuses$/, (id) => this.statuses.get(id) ?? []],
    [
      /^\/issues$/,
      (_, query) =>
        [...this.issues.values()].filter(
          (i) =>
            (query.get("state") === "all" || i.state === "open") &&
            i.labels.some((l) => l.name === query.get("labels")) &&
            (!query.get("creator") || i.user.login === query.get("creator")),
        ),
    ],
    [/^\/issues\/comments$/, () => this.comments],
    [
      /^\/issues\/(\d+)\/comments$/,
      (number) => this.comments.filter((c) => c.issue === Number(number)),
    ],
    [/^\/issues\/(\d+)$/, (number) => this.issues.get(Number(number))],
    [
      /^\/repositories\/(\d+)$/,
      (id) => [...this.repositories.values()].find((r) => r.id === Number(id)),
    ],
    [/^\/repos\/(.+)$/, (name) => this.repositories.get(name)],
  ];

  /** The queries the scripts send: a part for each blob or repository, or one page of a list. */
  private query(text: string): unknown {
    const list = text.match(/ (pullRequests|issues)\((.+?), first: (\d+)(?:, after: "(\d+)")?\)/);
    if (list) {
      const [, kind, filter, first, after] = list as string[];
      const from = Number(after ?? 0);
      const newestChanged = filter?.includes("UPDATED_AT, direction: DESC") ?? false;
      const all = kind === "issues" ? this.reportNodes() : this.pullNodes(newestChanged);
      const nodes = all.slice(from, from + Number(first));
      const end = from + nodes.length;
      const pageInfo = { hasNextPage: end < all.length, endCursor: String(end) };
      return { data: { repository: { [kind as string]: { nodes, pageInfo } } } };
    }
    const blobs = [...text.matchAll(/(b\d+): object\(oid: "(\w+)"\)/g)];
    if (blobs.length > 0) {
      const answer = blobs.map(([, part, id]) => {
        const held = this.listingsUnanswered ? undefined : this.blobs.get(id as string);
        return [part, held === undefined ? null : { text: held, isTruncated: false }];
      });
      return { data: { repository: Object.fromEntries(answer) } };
    }
    const errors: unknown[] = [];
    const parts = text.split(/(?=\br\d+: repository)/).slice(1);
    const answer = parts.map((part) => {
      const [, name, owner, repo] = part.match(
        /^(r\d+): repository\(owner: "(.+?)", name: "(.+?)"\)/,
      ) as string[];
      const held = this.repositories.get(`${owner}/${repo}`);
      if (!held || held.forbidden) {
        const type = held ? "FORBIDDEN" : "NOT_FOUND";
        errors.push({ type, path: [name], message: "Could not resolve" });
        return [name, null];
      }
      const { branch = [], others = [] } = held;
      const at = part.match(/since: "(.+?)"/)?.[1];
      if (at) {
        const nodes = branch.filter((commit) => commit.committedDate === at);
        return [name, { defaultBranchRef: { target: { history: { nodes } } } }];
      }
      const oid = part.match(/object\(oid: "(\w+)"\)/)?.[1];
      return [
        name,
        {
          databaseId: held.id,
          isPrivate: held.private,
          defaultBranchRef: branch.length > 0 ? { target: { oid: branch.at(-1)?.oid } } : null,
          object: [...branch, ...others].find((commit) => commit.oid === oid) ?? null,
        },
      ];
    });
    return { data: Object.fromEntries(answer), ...(errors.length > 0 ? { errors } : {}) };
  }

  /** An item's comments as GraphQL answers them: ten at most, a bot named without REST's "[bot]". */
  private commentNodes(number: number) {
    const all = this.comments.filter((comment) => comment.issue === number);
    const nodes = all.slice(0, 10).map(({ user, body }) => ({
      author: {
        __typename: user.login === BOT ? "Bot" : "User",
        login: user.login.replace("[bot]", ""),
      },
      body,
    }));
    return { pageInfo: { hasNextPage: all.length > 10 }, nodes };
  }

  private pullNodes(newestChanged: boolean) {
    const changed = (pull: Pull) => pull.updatedAt ?? pull.createdAt;
    return [...this.pulls.values()]
      .filter((pull) => pull.state === "open" && pull.base.ref === "registry")
      .sort((a, b) =>
        newestChanged
          ? changed(b).localeCompare(changed(a))
          : a.createdAt.localeCompare(b.createdAt),
      )
      .map((pull) => {
        const agreement = this.statuses
          .get(pull.head.sha)
          ?.find((status) => status.context === "Contributor License Agreement");
        const status = agreement ? { context: { state: agreement.state.toUpperCase() } } : null;
        return {
          number: pull.number,
          createdAt: pull.createdAt,
          headRefOid: pull.head.sha,
          author: { databaseId: pull.user.id },
          comments: this.commentNodes(pull.number),
          labels: { nodes: this.issues.get(pull.number)?.labels ?? [] },
          commits: { nodes: [{ commit: { status } }] },
          timelineItems: { nodes: pull.events },
        };
      });
  }

  private reportNodes() {
    return [...this.issues.values()]
      .filter((issue) => issue.state === "open" && !issue.pull_request)
      .filter((issue) => issue.labels.some((label) => label.name === "listing report"))
      .map((issue) => ({
        number: issue.number,
        author: { databaseId: issue.user.id },
        comments: this.commentNodes(issue.number),
      }));
  }

  // biome-ignore lint/suspicious/noExplicitAny: the bodies GitHub answers have no one shape
  private write(method: string, path: string, body: any): unknown {
    const [, kind, part] = path.match(/^\/(issues\/comments|issues)\/(\d+)/) ?? [];
    const number = Number(part);
    const route = `${method} ${path.replace(/\/\d+/, "/N")}`;
    if (route === "POST /issues/N/labels") {
      const issue = this.issues.get(number) ?? {
        number,
        state: "open",
        body: "",
        user: { id: 0, login: "" },
        labels: [],
        pull_request: {},
      };
      for (const name of body.labels)
        if (!issue.labels.some((l) => l.name === name)) {
          issue.labels.push({ name });
          this.pulls.get(number)?.events.push({
            __typename: "LabeledEvent",
            createdAt: this.now(),
            label: { name },
          });
        }
      this.issues.set(number, issue);
      return issue.labels;
    }
    if (route === "POST /issues/N/comments") {
      const comment = {
        id: this.comments.length + 1,
        issue: number,
        user: { login: BOT },
        body: body.body,
      };
      this.comments.push(comment);
      return { ...comment };
    }
    if (route === "POST /issues") {
      const opened = 9000 + this.issues.size;
      this.report(opened, { id: 41898282, login: BOT }, body.body, body.labels);
      Object.assign(this.issues.get(opened) as Issue, { title: body.title });
      return { number: opened };
    }
    if (route === "PATCH /issues/comments/N" && kind) {
      (this.comments.find((c) => c.id === number) as Comment).body = body.body;
      return {};
    }
    if (route === "PATCH /issues/N") {
      Object.assign(this.issues.get(number) as Issue, { state: body.state });
      return {};
    }
    if (route === "POST /git/trees") {
      const files = { ...(this.trees.get(body.base_tree) as Files) };
      for (const entry of body.tree)
        files[entry.path] = {
          mode: entry.mode,
          content: entry.content ?? (this.blobs.get(entry.sha) as string),
        };
      const id = sha(`new tree ${this.next++}`);
      this.keep(files);
      this.trees.set(id, files);
      return { sha: id };
    }
    if (route === "POST /git/commits")
      return { sha: this.commit(body.parents, this.trees.get(body.tree) as Files, body.message) };
    if (method === "POST" && path.endsWith("/dispatches")) {
      this.dispatches.push(body.inputs);
      return {};
    }
    if (route === "PATCH /git/refs/heads/registry") {
      if (!this.ancestors(body.sha).has(this.refs.registry as string)) return 422;
      this.refs.registry = body.sha;
      // As GitHub does: a pull request whose head the base now reaches reads merged.
      for (const pull of this.pulls.values())
        if (pull.base.ref === "registry" && this.ancestors(body.sha).has(pull.head.sha))
          Object.assign(pull, { state: "closed", merged: true });
      return {};
    }
    return undefined;
  }
}
