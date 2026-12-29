import { describe, expect, it } from "vitest";
import { BatchHostForge } from "../../../tests/helpers/batchHost";
import { BRANCH, HEAD, home, REPO, TASK } from "../../../tests/helpers/ownBatchChangeHome";
import { insertTask } from "../../../tests/helpers/prCiHarness";
import { armWatch, CHECK_WATCH_FAST_MS, CheckWatcher } from "../orchestrator/checkWatch";
import { renderWake, type TypedWake } from "../orchestrator/wakes";
import { InboxStore } from "../storage/inboxStore";
import type { Forge } from "./forge";
import { BitbucketForge } from "./providers/bitbucket/bitbucketForge";
import { DataCenterForge } from "./providers/bitbucket/dataCenterForge";
import { GitHubForge } from "./providers/github/githubForge";
import { GitLabForge } from "./providers/gitlab/gitlabForge";

// Bounded check of what ends the watch of a pushed branch that never had a
// pull request (INF-17480: watches ended several at a time, each told its pull
// request had closed, while the branches stood). The rule, from the task's
// goal: the watch ends as gone only when the host says the branch does not
// exist, on two reads with no found branch between them; any other failed read
// is read again inside the watch's bound, except a refused sign-in, which only
// the person can repair and which ends the watch saying so.
//
// The branch read, the change delivery and the watch are the app's own; the
// stand-in is each host's answer to the branch read. Every status a response
// can carry is tried on each host, with the body and headers it sends.

type Answer = { status: number; body?: unknown; headers?: Record<string, string> };
type End = "gone" | "sign-in" | "stands";
type Host = {
  forge(fetcher: typeof fetch): Forge;
  /** The host's answer for the branch at `HEAD`, and for a branch that is not there. */
  there: unknown;
  missing: Answer;
};

const token = async () => "practice-token";
const project = { owner: "acme", name: "meter", dir: "" };

const HOSTS: Record<string, Host> = {
  GitHub: {
    forge: (fetcher) =>
      new GitHubForge(
        { kind: "github", host: "github.com", ...project },
        { token, fetch: fetcher },
      ),
    there: { ref: `refs/heads/${BRANCH}`, object: { type: "commit", sha: HEAD } },
    missing: { status: 404, body: { message: "Not Found" } },
  },
  GitLab: {
    forge: (fetcher) =>
      new GitLabForge(
        { kind: "gitlab", host: "gitlab.com", ...project },
        { token, apiBaseUrl: "https://gitlab.com/api/v4", fetch: fetcher },
      ),
    there: { name: BRANCH, commit: { id: HEAD } },
    missing: { status: 404, body: { message: "404 Branch Not Found" } },
  },
  "Bitbucket Cloud": {
    forge: (fetcher) =>
      new BitbucketForge(
        { kind: "bitbucket", host: "bitbucket.org", ...project },
        { token, apiBaseUrl: "https://api.bitbucket.org/2.0", fetch: fetcher },
      ),
    there: { target: { hash: HEAD } },
    missing: { status: 404, body: { type: "error" } },
  },
  "Bitbucket Data Center": {
    forge: (fetcher) =>
      new DataCenterForge(
        { kind: "bitbucket", host: "git.example.com", ...project },
        { token, serverUrl: "https://git.example.com", fetch: fetcher },
      ),
    there: { values: [{ id: `refs/heads/${BRANCH}`, latestCommit: HEAD }], isLastPage: true },
    missing: { status: 200, body: { values: [], isLastPage: true } },
  },
};

const BODILESS = new Set([204, 205, 304]);

/** A watch on each of `tasks`' pushed branches; `poll` makes one due read, every call of it given `answer`. */
function watching(host: Host, tasks: readonly string[] = [TASK]) {
  let answer: Answer | "unreachable" = "unreachable";
  const forge = new BatchHostForge(HEAD);
  forge.states = ["pending"];
  const real = host.forge(async () => {
    if (answer === "unreachable") throw new TypeError("fetch failed");
    return new Response(
      BODILESS.has(answer.status) || answer.body === undefined ? null : JSON.stringify(answer.body),
      {
        status: answer.status,
        headers: { "content-type": "application/json", ...answer.headers },
      },
    );
  });
  forge.branchHead = async (branch) => (await real.branchHead?.(branch)) ?? "";
  const at = home({ forge });
  for (const id of tasks) {
    if (id !== TASK) insertTask(at.tasks, { id, branch: `fm/task-${id}`, repoId: REPO });
    at.tasks.delivery.recordChangeEvidence(id, { ciWatch: armWatch(undefined, HEAD, 1_000_000) });
  }
  const steers: TypedWake[] = [];
  const watcher = new CheckWatcher({
    tasks: at.tasks,
    inbox: new InboxStore(at.db),
    runKept: () => {},
    read: (taskId) => at.service.checks.readWatched(taskId),
    steer: async (_taskId, wake) => {
      steers.push(wake);
    },
  });
  let now = 1_000_000;
  return {
    at,
    steers,
    poll: async (next: Answer | "unreachable") => {
      answer = next;
      now += CHECK_WATCH_FAST_MS;
      await watcher.poll(now);
    },
    watchOf: (id: string) => at.tasks.get(id)?.delivery?.ciWatch,
  };
}

/** How the watch on one branch stands after a due read for each answer. */
async function watched(host: Host, ...answers: (Answer | "unreachable")[]) {
  const { at, steers, poll, watchOf } = watching(host);
  for (const answer of answers) await poll(answer);
  const facts = steers[0]?.facts;
  const settled = facts?.kind === "checks-settled" ? facts : undefined;
  const watch = watchOf(TASK);
  const end: End | "other" =
    settled?.outcome === "gone" && !watch
      ? "gone"
      : settled?.outcome === "unreadable" && settled.signIn && !watch
        ? "sign-in"
        : steers.length === 0 && watch?.tries === answers.length
          ? "stands"
          : "other";
  at.db.close();
  return { end, words: steers.map((wake) => renderWake(wake)) };
}

/** Every status a response can carry past the informational ones, with an error's own body. */
const STATUSES = Array.from({ length: 400 }, (_, at) => 200 + at);

describe("what ends the check watch of a pushed branch with no pull request", () => {
  for (const [name, host] of Object.entries(HOSTS)) {
    it(`ends as gone only on ${name}'s word that the branch is not there`, async () => {
      const wrong: string[] = [];
      const check = async (
        label: string,
        answer: Answer | "unreachable",
        expected: End,
        ...then: (Answer | "unreachable")[]
      ) => {
        const { end } = await watched(host, answer, ...then);
        if (end !== expected) wrong.push(`${label}: ${end}, not ${expected}`);
      };
      for (const status of STATUSES)
        await check(
          `${status}`,
          { status, body: { message: "The host's own words" } },
          status === 401 ? "sign-in" : "stands",
        );
      // GitHub's limits: a spent hourly allowance, its secondary limit, and a wait it names.
      for (const status of [403, 429])
        for (const headers of [
          { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "4102444800" },
          { "x-ratelimit-remaining": "4312" },
          { "retry-after": "60" },
        ] as Record<string, string>[])
          await check(
            `${status} ${JSON.stringify(headers)}`,
            { status, headers, body: { message: "You have exceeded a secondary rate limit." } },
            "stands",
          );
      await check("unreachable", "unreachable", "stands");
      await check("200 with no body", { status: 200 }, "stands");
      const there = { status: 200, body: host.there };
      await check("the branch there", there, "stands");
      await check("not there once", host.missing, "stands");
      await check("not there twice", host.missing, "gone", host.missing);
      await check("not there, then there", host.missing, "stands", there);
      await check("not there on either side of there", host.missing, "stands", there, host.missing);
      await check("not there, unreachable", host.missing, "stands", "unreachable");
      expect(wrong).toEqual([]);
    });
  }

  // INF-17480's wrong notices: several tasks were told at once that
  // their change was gone, and the same tasks again at an unchanged version.
  it("keeps every watch when one failed look hits many branches, and again at the same version", async () => {
    const github = HOSTS.GitHub as Host;
    const there = { status: 200, body: github.there };
    const tasks = [TASK, "cd34ef56", "ef56ab12"];
    for (const failed of [github.missing, { status: 503 }]) {
      const { at, steers, poll, watchOf } = watching(github, tasks);
      for (const answer of [failed, there, there, failed, there]) await poll(answer);
      expect(steers).toEqual([]);
      expect(tasks.map((id) => watchOf(id))).toEqual(
        tasks.map(() => expect.objectContaining({ head: HEAD, tries: 5 })),
      );
      at.db.close();
    }
  });

  it("names the pushed branch, never a pull request, when it is gone or cannot be read", async () => {
    const github = HOSTS.GitHub as Host;
    expect((await watched(github, github.missing, github.missing)).words).toEqual([
      `The pushed branch ${BRANCH} is no longer where the project lives, so the app stopped watching its checks. Read it with infinitary-change-axi check and carry on.`,
    ]);
    const [refused] = (await watched(github, { status: 401, body: { message: "Bad credentials" } }))
      .words;
    expect(refused).toContain(`could not read the checks on the pushed branch ${BRANCH}`);
    expect(refused).not.toContain("pull request");
  });
});
