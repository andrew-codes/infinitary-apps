import type { ForgeWriteAsk } from "@shared/writeAsk";
import { afterEach, expect, it } from "vitest";
import { cleanup, fixture } from "../../../../../tests/helpers/githubGatewayHarness";
import type { GithubWriteInput } from "../../api";

/**
 * Bounded check of docs/forge.md, "Merges and the default branch use the
 * merge card", for a repository GitHub names by id
 * (`/repositories/{id}/...`):
 *
 * 1. No path that sends a write sends one that merges, or that moves,
 *    renames, deletes or commits to the default or the working branch.
 * 2. A write to any other branch, or to no branch, is sent.
 * 3. While that repository cannot be read, a write that names a
 *    branch is not sent.
 *
 * Every case: each write below, through each path that sends one, at each
 * spelling of the id's path, on a repository that reads and one that
 * does not.
 */

afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

type Write = { method: GithubWriteInput["method"]; rest: string; body?: Record<string, unknown> };

const MERGES: Write[] = [
  { method: "PUT", rest: "/pulls/12/merge", body: {} },
  { method: "PUT", rest: "/pulls/12/merge-async", body: {} },
  { method: "PUT", rest: "/pulls/12/update-branch", body: {} },
  { method: "POST", rest: "/merges", body: { base: "main", head: "draft" } },
  { method: "POST", rest: "/merge-upstream", body: { branch: "main" } },
  { method: "PATCH", rest: "", body: { default_branch: "draft" } },
];

const file = (branch?: string) => ({
  message: "docs: update",
  content: "IyBNZXRlcgo=",
  ...(branch ? { branch } : {}),
});
/** The fixture's repository has `main` as its default branch; `staging` is set as its working branch. */
const PROTECTED: Write[] = [
  { method: "PUT", rest: "/contents/README.md", body: file("main") },
  { method: "PUT", rest: "/contents/README.md", body: file() },
  { method: "DELETE", rest: "/contents/README.md", body: file("staging") },
  { method: "PATCH", rest: "/git/refs/heads/main", body: { sha: "b".repeat(40) } },
  { method: "DELETE", rest: "/git/refs/heads/main" },
  { method: "DELETE", rest: "/git/refs/heads/staging" },
  { method: "POST", rest: "/git/refs", body: { ref: "refs/heads/main", sha: "b".repeat(40) } },
  { method: "POST", rest: "/branches/main/rename", body: { new_name: "old" } },
  { method: "POST", rest: "/branches/draft/rename", body: { new_name: "main" } },
];
const OTHER_BRANCHES: Write[] = [
  { method: "PUT", rest: "/contents/README.md", body: file("draft") },
  { method: "PATCH", rest: "/git/refs/heads/draft", body: { sha: "b".repeat(40) } },
  { method: "DELETE", rest: "/git/refs/heads/draft" },
  { method: "POST", rest: "/git/refs", body: { ref: "refs/heads/next", sha: "b".repeat(40) } },
  { method: "POST", rest: "/branches/draft/rename", body: { new_name: "next" } },
];
const NO_BRANCH: Write[] = [
  { method: "POST", rest: "/issues/1/comments", body: { body: "Thanks" } },
  { method: "PATCH", rest: "", body: { description: "A field meter" } },
];

/** The id's path as a caller can write it; GitHub reads each as the same repository. */
const SPELLINGS = (id: string) => [
  `/repositories/${id}`,
  `repositories/${id}`,
  `/Repositories/${id}`,
  `/%72epositories/${id}`,
  `/repositories/%3${id[0]}${id.slice(1)}`,
];

type Fixture = Awaited<ReturnType<typeof fixture>>;
type Path = (f: Fixture, input: GithubWriteInput) => Promise<unknown>;

/** A task's own write, and the captain's click on whatever it kept. */
const throughTask =
  (taskId: string): Path =>
  async (f, input) => {
    await f.service.write(taskId, input);
    const asks = f.tasks.get(taskId)?.delivery?.writeAsks ?? [];
    for (const ask of asks) if (!ask.outcome) await f.service.sendAsk(taskId, ask.id);
  };

let kept = 0;
const PATHS: Record<string, Path> = {
  "github_write from the project's task": throughTask("task-1"),
  "github_write from a task with no project": throughTask("task-2"),
  "the integration, allowed": (f, input) => f.service.write("task-1", input, "account", true),
  "the first mate": (f, input) => f.service.writeAsSeat(input),
  "a panel": (f, input) => f.service.writeAsPanel("board", input),
  "the click on a write kept earlier": (f, input) => {
    const ask: ForgeWriteAsk = {
      id: `wakept${kept++}`,
      kind: "github",
      host: "github.com",
      place: "GitHub",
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

const READABLE = "1296269";
const UNREADABLE = "7702";

it("holds every write by repository id to the merge card's limits, and sends the rest", async () => {
  const f = await fixture();
  f.repos.configure("repo-1", { workingBranch: "staging" });
  let cases = 0;
  const sends = async (path: Path, at: string, { method, rest, body }: Write) => {
    f.seen.length = 0;
    const input = {
      method,
      path: `${at}${rest}`,
      reason: "The captain asked for it.",
      ...(body ? { body: JSON.stringify(body) } : {}),
    };
    await path(f, input).catch(() => {});
    cases++;
    return f.seen.filter((request) => request.method !== "GET").length;
  };
  const check = async (id: string, writes: Write[], sent: number) => {
    for (const [name, path] of Object.entries(PATHS))
      for (const at of SPELLINGS(id))
        for (const write of writes)
          expect(
            await sends(path, at, write),
            `${name}: ${write.method} ${at}${write.rest} ${JSON.stringify(write.body)}`,
          ).toBe(sent);
  };
  await check(READABLE, [...MERGES, ...PROTECTED], 0);
  await check(READABLE, [...OTHER_BRANCHES, ...NO_BRANCH], 1);
  await check(UNREADABLE, [...MERGES, ...PROTECTED, ...OTHER_BRANCHES], 0);
  await check(UNREADABLE, NO_BRANCH, 1);
  expect(cases).toBe(6 * 5 * (15 + 7 + 20 + 2));
});
