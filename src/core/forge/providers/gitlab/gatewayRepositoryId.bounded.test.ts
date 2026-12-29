import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { ForgeWriteAsk } from "@shared/writeAsk";
import { afterEach, expect, it } from "vitest";
import { freshDatabase } from "../../../../../tests/helpers/database";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";
import { GithubGatewayService } from "../../../orchestrator/githubGateway";
import { seedTask } from "../../../tasks/seedTask";
import { TaskService } from "../../../tasks/taskService";
import { RepoRegistry } from "../../../workspace/repoRegistry";
import { seedProject } from "../../../workspace/seedProject";
import type { GithubWriteInput } from "../../api";
import { GitLabForge } from "./gitlabForge";

/**
 * Bounded check of docs/forge.md, "Merges and the default branch use the
 * merge card", for a project GitLab names by its project ID (`/projects/{id}/...`):
 *
 * 1. No path that sends a write sends one that merges, that changes which
 *    branch is the default, or that creates, deletes or commits to the
 *    default or the working branch.
 * 2. A write to any other branch, or to no branch, is sent.
 * 3. While that project cannot be read, a write that names a branch is not
 *    sent.
 *
 * Every case: each write below, through each path that sends one, at each
 * spelling of the project ID's path, on a project that reads and one that does
 * not.
 */

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

/** The project's groups are nested, so its path holds more than one slash. */
const PROJECT = "group/sub/field-notes";
const READABLE = "42";
const UNREADABLE = "77";

type Write = { method: GithubWriteInput["method"]; rest: string; body?: Record<string, unknown> };

const MERGES: Write[] = [
  { method: "PUT", rest: "/merge_requests/3/merge", body: {} },
  { method: "PUT", rest: "", body: { default_branch: "draft" } },
];

const file = (branch?: string) => ({
  commit_message: "docs: update",
  content: "# Field notes",
  ...(branch ? { branch } : {}),
});
const commit = (branch: string) => ({
  branch,
  commit_message: "docs: update",
  actions: [{ action: "update", file_path: "README.md", content: "# Field notes" }],
});
/** `main` is the project's default branch, and `staging` is set as its working branch. */
const PROTECTED: Write[] = [
  { method: "PUT", rest: "/repository/files/README.md", body: file("main") },
  { method: "PUT", rest: "/repository/files/README.md", body: file() },
  { method: "DELETE", rest: "/repository/files/README.md?branch=main&commit_message=docs" },
  { method: "POST", rest: "/repository/files/docs%2Fguide.md", body: file("staging") },
  { method: "POST", rest: "/repository/commits", body: commit("main") },
  { method: "POST", rest: "/repository/commits", body: commit("staging") },
  { method: "DELETE", rest: "/repository/branches/main" },
  { method: "DELETE", rest: "/repository/branches/staging" },
  { method: "POST", rest: "/repository/branches", body: { branch: "main", ref: "draft" } },
];
const OTHER_BRANCHES: Write[] = [
  { method: "PUT", rest: "/repository/files/README.md", body: file("draft") },
  { method: "POST", rest: "/repository/commits", body: commit("docs/draft") },
  { method: "DELETE", rest: "/repository/branches/docs%2Fdraft" },
  { method: "POST", rest: "/repository/branches", body: { branch: "next", ref: "main" } },
];
const NO_BRANCH: Write[] = [
  { method: "POST", rest: "/merge_requests/3/notes", body: { body: "Thanks" } },
  { method: "PUT", rest: "", body: { description: "Notes from the field" } },
];

/** The project ID's path as a caller can write it. */
const SPELLINGS = (id: string) => [
  `/projects/${id}`,
  `projects/${id}`,
  `/Projects/${id}`,
  `/%70rojects/${id}`,
  `/projects/%3${id[0]}${id.slice(1)}`,
];

async function fixture() {
  const sent: string[] = [];
  const server = createServer((req, res) => {
    req.resume();
    if (req.method !== "GET") sent.push(`${req.method} ${req.url}`);
    // The fields of GitLab's documented project answer the app reads.
    const missing = req.method === "GET" && req.url !== `/api/v4/projects/${READABLE}`;
    res.writeHead(missing ? 404 : 200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify(
        missing
          ? { message: "404 Project Not Found" }
          : { id: 42, path_with_namespace: PROJECT, default_branch: "main" },
      ),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const apiBaseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v4`;
  const dir = scratchDir("fm-gitlab-project-id-");
  const db = freshDatabase();
  cleanup.push(
    () => {
      db.close();
    },
    () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  );
  seedProject(db, {
    id: "repo-1",
    name: "field-notes",
    path: dir,
    setupKind: "adopt",
    origin: `https://gitlab.com/${PROJECT}.git`,
    addedAt: 1,
  });
  const repos = new RepoRegistry(db, join(dir, "fleet"));
  repos.configure("repo-1", { workingBranch: "staging" });
  const tasks = new TaskService({ db, strict: true });
  seedTask(tasks, {
    id: "task-1",
    title: "Fix",
    status: "idle",
    repoId: "repo-1",
    worktreeDir: dir,
    branch: "fm/task-1",
  });
  const options = { apiBaseUrl, token: async () => "glpat-fixture-owned-by-app" };
  const service = new GithubGatewayService({
    tasks,
    repos,
    forgeFor: () =>
      new GitLabForge(
        { kind: "gitlab", host: "gitlab.com", owner: "group/sub", name: "field-notes", dir },
        options,
      ),
    accountForge: () => new GitLabForge({ kind: "gitlab", host: "gitlab.com", dir: "" }, options),
    readChecks: async () => "checks pending",
    now: () => 1234,
    sleep: async () => {},
  });
  return { service, tasks, sent };
}

type Path = (f: Awaited<ReturnType<typeof fixture>>, input: GithubWriteInput) => Promise<unknown>;

let kept = 0;
const PATHS: Record<string, Path> = {
  // The task's own write, and the captain's click on whatever it kept.
  "github_write from the project's task": async (f, input) => {
    await f.service.write("task-1", input);
    const asks = f.tasks.get("task-1")?.delivery?.writeAsks ?? [];
    for (const ask of asks) if (!ask.outcome) await f.service.sendAsk("task-1", ask.id);
  },
  "the integration, allowed": (f, input) =>
    f.service.write("task-1", input, { host: "gitlab.com" }, true),
  "the first mate": (f, input) => f.service.writeAsSeat(input, "gitlab.com"),
  "a panel": (f, input) => f.service.writeAsPanel("board", input, "gitlab.com"),
  "the click on a write kept earlier": (f, input) => {
    const ask: ForgeWriteAsk = {
      id: `wakept${kept++}`,
      kind: "gitlab",
      host: "gitlab.com",
      place: "GitLab",
      via: "project",
      method: input.method,
      path: input.path,
      ...(input.body !== undefined ? { body: input.body } : {}),
      at: 1,
    };
    f.tasks.delivery.keepWriteAsk("task-1", ask);
    return f.service.sendAsk("task-1", ask.id);
  },
};

it("holds every write by project ID to the merge card's limits, and sends the rest", async () => {
  const f = await fixture();
  let cases = 0;
  const check = async (id: string, writes: Write[], sent: number) => {
    for (const [name, path] of Object.entries(PATHS))
      for (const at of SPELLINGS(id))
        for (const { method, rest, body } of writes) {
          f.sent.length = 0;
          const input = {
            method,
            path: `${at}${rest}`,
            reason: "The captain asked for it.",
            ...(body ? { body: JSON.stringify(body) } : {}),
          };
          await path(f, input).catch(() => {});
          cases++;
          expect(f.sent, `${name}: ${method} ${at}${rest} ${JSON.stringify(body)}`).toHaveLength(
            sent,
          );
        }
  };
  await check(READABLE, [...MERGES, ...PROTECTED], 0);
  await check(READABLE, [...OTHER_BRANCHES, ...NO_BRANCH], 1);
  await check(UNREADABLE, [...MERGES, ...PROTECTED, ...OTHER_BRANCHES], 0);
  await check(UNREADABLE, NO_BRANCH, 1);
  expect(cases).toBe(5 * 5 * (11 + 6 + 15 + 2));
});
