import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { type Route, stub } from "../../../../../tests/helpers/githubForgeStub";
import { BATCH_CHECK } from "../../forge";
import { presentationCommitMessage } from "../../presentation";
import { readOpenChanges } from "./changes";
import {
  GITHUB_API_URL,
  GitHubForge,
  githubApiBaseFor,
  githubApiBaseUrl,
  githubGraphqlUrl,
  githubUploadOrigin,
} from "./githubForge";

/**
 * The REST GitHub forge against a local stub of GitHub's API (git
 * integration PR 1.1): real HTTP, real headers, and every failure typed. PR
 * 1.2 binds it to the app's own GitHub sign-in; here the token is the test's.
 * Its check reading is `githubForge.checks.test.ts`.
 */

const PULL = {
  number: 23,
  html_url: "https://github.com/octo/meter/pull/23",
  title: "fix: correct meter",
  body: "Why",
  head: { sha: "feedbeef", ref: "fm/task-1" },
};

describe("GitHubForge", () => {
  it("INF-203 F5: marks only the reviewed draft ready through the forge's GraphQL request", async () => {
    let draft = true;
    const { forge, seen } = await stub({
      "GET /repos/octo/meter/pulls/23": () => ({
        json: { ...PULL, node_id: "PR_fixture_23", state: "open", base: { ref: "main" }, draft },
      }),
      "POST /graphql": (call) => {
        expect(call.body).toMatchObject({ variables: { id: "PR_fixture_23" } });
        draft = false;
        return {
          json: { data: { markPullRequestReadyForReview: { pullRequest: { isDraft: false } } } },
        };
      },
    });
    const change = {
      number: PULL.number,
      url: PULL.html_url,
      branch: PULL.head.ref,
      headSha: PULL.head.sha,
      draft: true,
    };
    await expect(
      forge.markReady({ ...change, headSha: "another-version" }, () => {}),
    ).rejects.toThrow("changed");
    await expect(
      forge.markReady(change, () => {
        throw new Error("Proof changed before send");
      }),
    ).rejects.toThrow("Proof changed");
    expect(seen.filter((call) => call.method === "POST")).toHaveLength(0);
    const result = await forge.markReady(change, () => {});
    expect(result.draft).toBe(false);
    expect((await forge.pull(PULL.number)).readiness).not.toBe("draft");
    await forge.markReady(change, () => {
      throw new Error("Already ready must not send");
    });
    expect(seen.filter((call) => call.method === "POST")).toHaveLength(1);
    expect(seen.find((call) => call.method === "POST")?.headers.authorization).toBe(
      "Bearer gho_test",
    );
    console.log(
      "INF-203 GitHub readiness",
      JSON.stringify(seen.map(({ method, url, body }) => ({ method, url, body }))),
    );
  });

  it("finds the open change for a branch, with the person's sign-in and GitHub's API headers", async () => {
    const { seen, forge } = await stub({ "GET /repos/octo/meter/pulls": () => ({ json: [PULL] }) });
    const change = await forge.changeFor("fm/task-1");
    expect(change).toEqual({
      number: 23,
      url: "https://github.com/octo/meter/pull/23",
      branch: "fm/task-1",
      headSha: "feedbeef",
      title: "fix: correct meter",
      body: "Why",
    });
    expect(forge.label(change as NonNullable<typeof change>)).toBe("#23");
    const [request] = seen;
    expect(request?.url).toBe(
      "/repos/octo/meter/pulls?head=octo%3Afm%2Ftask-1&state=open&per_page=1",
    );
    expect(request?.headers.authorization).toBe("Bearer gho_test");
    expect(request?.headers.accept).toBe("application/vnd.github+json");
    expect(request?.headers["x-github-api-version"]).toBe("2022-11-28");
  });

  it("answers no change when GitHub lists none", async () => {
    const { forge } = await stub({ "GET /repos/octo/meter/pulls": () => ({ json: [] }) });
    await expect(forge.changeFor("fm/task-1")).resolves.toBeNull();
  });

  // The team queue the app once shipped left its files in a project; the
  // app reads only whether they are still there, for its one offer to remove
  // them (docs/forge.md, "A project that still carries the team queue's files").
  describe("the team queue's files a project still carries", () => {
    const entry = (name: string, type = "file") => ({ name, type, path: name });
    const queueFiles = {
      "GET /repos/octo/meter": () => ({ json: { default_branch: "main" } }),
      "GET /repos/octo/meter/contents/.github/workflows": () => ({
        json: [
          entry("ci.yml"),
          entry("infinitary-queue.yml"),
          entry("infinitary-batch-checks.yml"),
        ],
      }),
      "GET /repos/octo/meter/contents/.github/actions/infinitary-batch": () => ({
        json: [entry("action.yml"), entry("compose.sh")],
      }),
      "GET /repos/octo/meter/contents/.github/infinitary": () => ({
        json: [
          entry("rules.mjs"),
          entry("message.mjs"),
          entry("github.mjs"),
          entry("notes", "dir"),
        ],
      }),
    } satisfies Record<string, Route>;
    const FILES = [
      ".github/workflows/infinitary-queue.yml",
      ".github/workflows/infinitary-batch-checks.yml",
      ".github/actions/infinitary-batch/action.yml",
      ".github/actions/infinitary-batch/compose.sh",
      ".github/infinitary/rules.mjs",
      ".github/infinitary/message.mjs",
      ".github/infinitary/github.mjs",
    ];

    it("names each file on the default branch and the rule set that still requires the queue's status", async () => {
      const { forge, seen } = await stub({
        ...queueFiles,
        "GET /repos/octo/meter/rules/branches/main": () => ({
          json: [
            { type: "pull_request", ruleset_id: 7 },
            {
              type: "required_status_checks",
              ruleset_id: 9,
              parameters: {
                required_status_checks: [
                  { context: "typecheck-lint-build" },
                  { context: BATCH_CHECK },
                ],
              },
            },
          ],
        }),
        "GET /repos/octo/meter/rulesets/9": () => ({ json: { id: 9, name: "main checks" } }),
      });
      expect(await forge.teamQueueLeftovers()).toEqual({
        files: FILES,
        rule: 'rule set "main checks"',
      });
      // Every folder is read on the default branch, never on a task's own.
      expect(
        seen.filter((request) => request.url.includes("/contents/")).map((request) => request.url),
      ).toEqual([
        "/repos/octo/meter/contents/.github/workflows?ref=main",
        "/repos/octo/meter/contents/.github/actions/infinitary-batch?ref=main",
        "/repos/octo/meter/contents/.github/infinitary?ref=main",
      ]);
    });

    it("names the branch's own protection when no rule set requires the status", async () => {
      const { forge } = await stub({
        ...queueFiles,
        "GET /repos/octo/meter/rules/branches/main": () => ({ json: [] }),
        "GET /repos/octo/meter/branches/main/protection/required_status_checks": () => ({
          json: {
            strict: false,
            contexts: ["typecheck-lint-build"],
            checks: [{ context: BATCH_CHECK }],
          },
        }),
      });
      expect(await forge.teamQueueLeftovers()).toEqual({
        files: FILES,
        rule: "branch protection rule for main",
      });
    });

    it("names the files alone when no rule requires the status or the sign-in may not read the rules", async () => {
      const { forge } = await stub({
        ...queueFiles,
        "GET /repos/octo/meter/contents/.github/actions/infinitary-batch": () => ({
          status: 404,
          json: { message: "Not Found" },
        }),
        "GET /repos/octo/meter/rules/branches/main": () => ({ json: [] }),
        "GET /repos/octo/meter/branches/main/protection/required_status_checks": () => ({
          status: 403,
          json: { message: "Resource not accessible by integration" },
        }),
      });
      expect(await forge.teamQueueLeftovers()).toEqual({
        files: FILES.filter((path) => !path.startsWith(".github/actions/")),
      });
    });

    it("reads no rule for a project that carries none of the queue's files", async () => {
      const { forge, seen } = await stub({
        "GET /repos/octo/meter": () => ({ json: { default_branch: "main" } }),
        "GET /repos/octo/meter/contents/.github/workflows": () => ({ json: [entry("ci.yml")] }),
      });
      expect(await forge.teamQueueLeftovers()).toEqual({ files: [] });
      expect(seen.some((request) => request.url.includes("/rules/"))).toBe(false);
      expect(seen.some((request) => request.url.includes("/protection/"))).toBe(false);
    });
  });

  it("sends the saved plain summary on both merge routes, not the rendered story (INF-228 F2)", async () => {
    const { forge, seen } = await stub({
      "PUT /repos/octo/meter/pulls/23/merge-async": () => ({
        json: { status: "merged", details: { sha: PULL.head.sha } },
      }),
    });
    const squashMessage = presentationCommitMessage({
      whatChanged: ["Keep upload_receipts on restart."],
      squash: {
        subject: "APP-42 Keep upload receipts",
        body: "Keep upload_receipts on restart.\n\nBREAKING CHANGE: update the work computer.",
      },
    });
    const change = {
      number: PULL.number,
      url: PULL.html_url,
      branch: PULL.head.ref,
      headSha: PULL.head.sha,
      title: PULL.title,
      body: "<!-- infinitary-story:sample:start -->\n## What changed\nKeep upload\\_receipts on restart\\.\n### Risk\n| Dimension | Level | Why |",
      squashSubject: "APP-42 Keep upload receipts",
      squashMessage,
    };
    await forge.putIn(change, change.headSha, "squash");
    await forge.putInSkippingRules(change, change.headSha);
    expect(seen).toHaveLength(2);
    for (const request of seen)
      expect(request.body).toMatchObject({
        commit_message: squashMessage,
        commit_title: "APP-42 Keep upload receipts",
        sha: PULL.head.sha,
      });
  });

  it.each([422, 503])(
    "keeps GitHub's write explanation and the certainty split for %s (INF-228 F4)",
    async (status) => {
      const message = status === 422 ? "Validation Failed" : "Service unavailable";
      const detail = "A pull request already exists for octo:fm/task-1.";
      const { forge } = await stub({
        "POST /repos/octo/meter/pulls": () => ({
          status,
          json: { message, errors: [{ message: detail }] },
        }),
        "GET /repos/octo/meter": () => ({ json: { default_branch: "main" } }),
        "GET /repos/octo/meter/pulls/23": () => ({ json: { ...PULL, state: "open" } }),
        "PATCH /repos/octo/meter/pulls/23": () => ({
          status,
          json: { message, errors: [{ message: detail }] },
        }),
      });
      for (const write of [
        () => forge.openChange({ branch: PULL.head.ref, title: PULL.title, body: PULL.body }),
        () =>
          forge.updateChangeBody(
            {
              number: PULL.number,
              url: PULL.html_url,
              branch: PULL.head.ref,
              headSha: PULL.head.sha,
              title: PULL.title,
              body: PULL.body,
            },
            "Revised story",
          ),
      ]) {
        const error = await write().catch((caught: unknown) => caught);
        expect(error).toMatchObject({ outcome: status === 422 ? "failed" : "uncertain" });
        expect((error as Error).message).toContain(message);
        expect((error as Error).message).toContain(detail);
      }
    },
  );

  it("INF-717: sends a saved story's title in its description's write, only while the title reads as read", async () => {
    let title = PULL.title;
    const { forge, seen } = await stub({
      "GET /repos/octo/meter/pulls/23": () => ({ json: { ...PULL, title, state: "open" } }),
      "PATCH /repos/octo/meter/pulls/23": () => ({ json: { ...PULL, state: "open" } }),
    });
    const change = {
      number: PULL.number,
      url: PULL.html_url,
      branch: PULL.head.ref,
      headSha: PULL.head.sha,
      title: PULL.title,
      body: PULL.body,
    };
    await forge.updateChangeBody(change, "Revised story", "fix!: correct meter");
    await forge.updateChangeBody(change, "Revised story");
    // Someone renamed it after the read: no write goes.
    title = "fix: correct the meter's lag";
    await expect(
      forge.updateChangeBody(change, "Revised story", "fix!: correct meter"),
    ).rejects.toMatchObject({ outcome: "failed" });
    expect(seen.filter((call) => call.method === "PATCH").map((call) => call.body)).toEqual([
      { title: "fix!: correct meter", body: "Revised story" },
      { body: "Revised story" },
    ]);
  });

  it("puts the change in only at the checked head, and closes one without putting it in", async () => {
    const { forge, seen } = await stub({
      "PUT /repos/octo/meter/pulls/23/merge-async": () => ({
        json: { status: "merged", details: { sha: "squash01" } },
      }),
      "PATCH /repos/octo/meter/pulls/23": () => ({ json: { state: "closed" } }),
    });
    const change = {
      number: 23,
      url: null,
      branch: "b",
      headSha: "feedbeef",
      title: "fix: correct meter",
      body: "Why",
    };
    await forge.putIn(change, "feedbeef", "squash");
    await forge.putIn({ ...change, title: "Plain change" }, "feedbeef", "squash");
    await forge.close(change);
    expect(seen.map((request) => [request.method, request.url, request.body])).toEqual([
      [
        "PUT",
        "/repos/octo/meter/pulls/23/merge-async",
        {
          sha: "feedbeef",
          merge_method: "squash",
          commit_title: "fix: correct meter",
          commit_message: "Why",
        },
      ],
      [
        "PUT",
        "/repos/octo/meter/pulls/23/merge-async",
        {
          sha: "feedbeef",
          merge_method: "squash",
          commit_title: "Plain change",
          commit_message: "Why",
        },
      ],
      ["PATCH", "/repos/octo/meter/pulls/23", { state: "closed" }],
    ]);
  });

  // INF-7061: the crew pushes its update to a contributor's branch only when
  // GitHub says the author allows maintainer edits.
  it("reads whether a contributor allows the project's maintainers to push to its branch", async () => {
    let pull: Record<string, unknown> = {};
    const { forge } = await stub({
      "GET /repos/octo/meter/pulls/23": () => ({
        json: { ...PULL, state: "open", base: { ref: "main" }, ...pull },
      }),
    });
    pull = { maintainer_can_modify: true };
    expect((await forge.pull(23)).maintainerCanModify).toBe(true);
    pull = { maintainer_can_modify: false };
    expect(await forge.pull(23)).not.toHaveProperty("maintainerCanModify");
  });

  // Intent: INF-16705's approved plan, part 1: each pull request read keeps
  // who opened it by the host's permanent number and their handle.
  it("keeps who opened a pull request by GitHub's user number and login", async () => {
    const { forge } = await stub({
      "GET /repos/octo/meter/pulls/23": () => ({
        json: {
          ...PULL,
          state: "open",
          base: { ref: "main" },
          user: { login: "octo-crew", id: 9919 },
        },
      }),
    });
    expect((await forge.pull(23)).author).toEqual({ id: "9919", handle: "octo-crew" });
  });

  // INF-8759: a person's report that merge cards offered "Merge the pull
  // request" while a code owner's approval was still required. A pull
  // request GitHub holds says whose review it waits on; unknown never reads
  // as none.
  describe("the review a held pull request waits for", () => {
    const held = { ...PULL, state: "open", base: { ref: "main" }, mergeable: true };
    const answering = (state: string, graphql: Route) =>
      stub({
        "GET /repos/octo/meter/pulls/23": () => ({ json: { ...held, mergeable_state: state } }),
        "POST /graphql": graphql,
      });
    const decided =
      (pullRequest: Record<string, unknown>): Route =>
      () => ({
        json: { data: { repository: { pullRequest } } },
      });

    it("waits on the code owners' team and the people GitHub asked, one query naming the pull request", async () => {
      const { forge, seen } = await answering(
        "blocked",
        decided({
          reviewDecision: "REVIEW_REQUIRED",
          reviewRequests: {
            nodes: [
              {
                asCodeOwner: true,
                requestedReviewer: {
                  __typename: "Team",
                  slug: "web-owners",
                  organization: { login: "octo" },
                },
              },
              { asCodeOwner: false, requestedReviewer: { __typename: "User", login: "alice" } },
            ],
          },
          latestOpinionatedReviews: { nodes: [] },
        }),
      );
      expect((await forge.pull(23)).review).toEqual({
        state: "required",
        waitsOn: [{ name: "octo/web-owners", team: true, codeOwner: true }, { name: "alice" }],
      });
      expect(seen.find((call) => call.url === "/graphql")?.body).toMatchObject({
        variables: { owner: "octo", name: "meter", number: 23 },
      });
    });

    it("names whose newest review asks for changes", async () => {
      const { forge } = await answering(
        "blocked",
        decided({
          reviewDecision: "CHANGES_REQUESTED",
          reviewRequests: { nodes: [] },
          latestOpinionatedReviews: {
            nodes: [
              { state: "CHANGES_REQUESTED", author: { login: "bob" } },
              { state: "APPROVED", author: { login: "carol" } },
            ],
          },
        }),
      );
      expect((await forge.pull(23)).review).toEqual({
        state: "changes-requested",
        changesBy: [{ name: "bob" }],
      });
    });

    // INF-8780 f1, the captain's answer: a sign-in GitHub lets merge as an
    // administrator is told it may merge without the review.
    it("says when GitHub lets the signed-in account merge without the review", async () => {
      const { forge } = await answering(
        "blocked",
        decided({
          reviewDecision: "REVIEW_REQUIRED",
          viewerCanMergeAsAdmin: true,
          reviewRequests: {
            nodes: [
              { asCodeOwner: false, requestedReviewer: { __typename: "User", login: "alice" } },
            ],
          },
          latestOpinionatedReviews: { nodes: [] },
        }),
      );
      expect((await forge.pull(23)).review).toEqual({
        state: "required",
        waitsOn: [{ name: "alice" }],
        signInMaySkip: true,
      });
    });

    it("reads no review rule as none, and a failed or empty read as unknown", async () => {
      const none = await answering(
        "blocked",
        decided({
          reviewDecision: null,
          reviewRequests: { nodes: [] },
          latestOpinionatedReviews: { nodes: [] },
        }),
      );
      expect((await none.forge.pull(23)).review).toEqual({ state: "none" });
      const failed = await answering("blocked", () => ({ status: 502, json: {} }));
      expect((await failed.forge.pull(23)).review).toEqual({ state: "unknown" });
      const errors = await answering("blocked", () => ({
        json: { data: null, errors: [{ message: "Something went wrong" }] },
      }));
      expect((await errors.forge.pull(23)).review).toEqual({ state: "unknown" });
    });

    it("asks nothing more of a pull request GitHub reads clean", async () => {
      const { forge, seen } = await answering("clean", () => {
        throw new Error("a clean pull request needs no review read");
      });
      expect(await forge.pull(23)).not.toHaveProperty("review");
      expect(seen.map((call) => call.url)).toEqual(["/repos/octo/meter/pulls/23"]);
    });
  });

  it("reads a pull request by its number with whether it may merge now, in the seam's terms", async () => {
    let pull: Record<string, unknown> = {};
    const { forge } = await stub({
      "GET /repos/octo/meter/pulls/23": () => ({
        json: { ...PULL, state: "open", base: { ref: "main" }, ...pull },
      }),
    });
    const readiness = async (fields: Record<string, unknown>) => {
      pull = fields;
      return (await forge.pull(23)).readiness;
    };
    expect(await readiness({ mergeable: true, mergeable_state: "clean" })).toBe("clean");
    expect(await readiness({ mergeable: true, mergeable_state: "unstable" })).toBe("clean");
    expect(await readiness({ mergeable: false, mergeable_state: "dirty" })).toBe("conflict");
    expect(await readiness({ mergeable: true, mergeable_state: "behind" })).toBe("behind");
    // Branch rules - a required review among them - hold it, whoever is signed in.
    expect(await readiness({ mergeable: true, mergeable_state: "blocked" })).toBe("blocked");
    expect(await readiness({ mergeable: null, mergeable_state: "unknown" })).toBe("computing");
    expect(await readiness({ mergeable: true, mergeable_state: "clean", draft: true })).toBe(
      "draft",
    );
    expect(await readiness({ mergeable: true, mergeable_state: "something-new" })).toBe(
      "computing",
    );
    pull = { state: "closed", merged: true, merge_commit_sha: "squash01" };
    // Contributor review retains the host's page instead of losing the fork's link.
    expect(await forge.pull(23)).toEqual({
      url: PULL.html_url,
      mergeable: null,
      number: 23,
      state: "closed",
      merged: true,
      mergedSha: "squash01",
      headSha: "feedbeef",
      base: "main",
      branch: "fm/task-1",
      title: "fix: correct meter",
      readiness: "computing",
    });
  });

  it("opens a change onto the branch open_change names without reading the default branch, and reads a pull request's base (INF-1873)", async () => {
    const { forge, seen } = await stub({
      "POST /repos/octo/meter/pulls": () => ({
        status: 201,
        json: { ...PULL, base: { ref: "fm/task-lower" } },
      }),
      "GET /repos/octo/meter/pulls": () => ({ json: [{ ...PULL, base: { ref: "main" } }] }),
    });
    const opened = await forge.openChange({
      branch: "fm/task-1",
      title: "Fix",
      body: "Why",
      base: "fm/task-lower",
    });
    expect(opened.base).toBe("fm/task-lower");
    expect(seen.map((request) => `${request.method} ${request.url.split("?")[0]}`)).toEqual([
      "POST /repos/octo/meter/pulls",
    ]);
    expect(seen[0]?.body).toMatchObject({ head: "fm/task-1", base: "fm/task-lower" });
    // Each later reading carries the base the host holds now, retargeted or not.
    expect((await forge.changeFor("fm/task-1"))?.base).toBe("main");
  });

  it("opens a change onto the default branch and lists the person's projects, newest first", async () => {
    const { forge, seen } = await stub({
      "GET /repos/octo/meter": () => ({ json: { default_branch: "trunk" } }),
      "POST /repos/octo/meter/pulls": () => ({ status: 201, json: PULL }),
      "GET /user/repos": () => ({
        json: [
          {
            full_name: "octo/meter",
            clone_url: "https://github.com/octo/meter.git",
            html_url: "https://github.com/octo/meter",
            updated_at: "2026-09-24T10:00:00Z",
            private: true,
          },
        ],
      }),
    });
    const opened = await forge.openChange({ branch: "fm/task-1", title: "Fix", body: "Why" });
    expect(opened.number).toBe(23);
    expect(seen[1]?.body).toEqual({ title: "Fix", head: "fm/task-1", base: "trunk", body: "Why" });
    expect(await forge.listProjects()).toEqual([
      {
        fullName: "octo/meter",
        cloneUrl: "https://github.com/octo/meter.git",
        url: "https://github.com/octo/meter",
        updatedAt: "2026-09-24T10:00:00Z",
        private: true,
      },
    ]);
    expect(seen[2]?.url).toBe(
      "/user/repos?sort=updated&per_page=100&page=1&affiliation=owner,collaborator,organization_member",
    );
  });

  it("lists every page of the sign-in's repos, newest first, and finds one exact repo", async () => {
    const repo = (n: number) => ({
      full_name: `octo/r${n}`,
      clone_url: `https://github.com/octo/r${n}.git`,
    });
    const { seen, forge } = await stub({
      "GET /user/repos": (request) => {
        const page = Number(new URL(request.url, "http://x").searchParams.get("page"));
        const count = page < 3 ? 100 : 4;
        return { json: Array.from({ length: count }, (_, i) => repo(page * 1000 + i)) };
      },
      "GET /repos/acme/lab": () => ({
        json: {
          full_name: "Acme/lab",
          clone_url: "https://github.com/Acme/lab.git",
          private: true,
        },
      }),
    });
    const listed = await forge.listProjectsPaged();
    expect(listed.projects).toHaveLength(204);
    expect(listed.complete).toBe(true);
    expect(
      seen.map((request) => new URL(request.url, "http://x").searchParams.get("page")),
    ).toEqual(["1", "2", "3"]);
    expect(await forge.findProject("acme/lab")).toMatchObject({
      fullName: "Acme/lab",
      private: true,
    });
    expect(await forge.findProject("acme/missing")).toBeNull();
    expect(await forge.findProject("not-a-name")).toBeNull();
  });

  it("stops at 1,000 repos and says the list was not complete", async () => {
    const { forge } = await stub({
      "GET /user/repos": () => ({
        json: Array.from({ length: 100 }, (_, i) => ({
          full_name: `octo/r${i}`,
          clone_url: "https://github.com/octo/r.git",
        })),
      }),
    });
    const listed = await forge.listProjectsPaged();
    expect(listed.projects).toHaveLength(1000);
    expect(listed.complete).toBe(false);
  });

  it("types every refusal: 401 the sign-in, 403 permission, 5xx transient, and a stale head refused", async () => {
    const status = { code: 401, headers: {} as Record<string, string> };
    const { forge } = await stub({
      "GET /repos/octo/meter/pulls": () => ({
        status: status.code,
        json: { message: "said no" },
        headers: status.headers,
      }),
      // Asked after this stand-in's 404 to the background merge it does not know.
      "PUT /repos/octo/meter/pulls/23/merge": () => ({
        status: 409,
        json: { message: "Head branch was modified. Review and try the merge again." },
      }),
    });
    const failure = () => forge.changeFor("b").catch((caught: unknown) => caught);
    expect(await failure()).toMatchObject({ failure: "sign-in" });
    status.code = 403;
    expect(await failure()).toMatchObject({ failure: "permission" });
    status.headers = { "x-ratelimit-remaining": "0" };
    expect(await failure()).toMatchObject({
      failure: "permission",
      message: expect.stringContaining("the hourly allowance is spent"),
    });
    for (const code of [500, 502, 503, 504]) {
      status.code = code;
      expect(await failure()).toMatchObject({ failure: "transient" });
    }
    await expect(
      forge.putIn(
        { number: 23, url: null, branch: "b", headSha: "old", title: "fix: correct meter" },
        "old",
        "squash",
      ),
    ).rejects.toMatchObject({
      failure: "refused",
      message: expect.stringContaining("Head branch was modified"),
    });
  });

  it("is transient when GitHub cannot be reached, and asks nothing without a sign-in", async () => {
    const unreachable = new GitHubForge(
      { kind: "github", host: "github.com", owner: "octo", name: "meter", dir: "/r" },
      { token: async () => "gho_test", apiBaseUrl: "http://127.0.0.1:9" },
    );
    await expect(unreachable.changeFor("b")).rejects.toMatchObject({ failure: "transient" });

    const { seen, base } = await stub({});
    const signedOut = new GitHubForge(
      { kind: "github", host: "github.com", owner: "octo", name: "meter", dir: "/r" },
      { token: async () => undefined, apiBaseUrl: base },
    );
    await expect(signedOut.changeFor("b")).rejects.toMatchObject({
      failure: "sign-in",
      message: "Not signed in to GitHub (github.com)",
    });
    expect(seen).toEqual([]);
  });
});

describe("the app's own sign-in on a request", () => {
  it("asks the sign-in service to look again when GitHub refuses the sign-in, and only then", async () => {
    const status = { code: 401 };
    const { base } = await stub({
      "GET /repos/octo/meter/pulls": () => ({ status: status.code, json: [] }),
    });
    let rejected = 0;
    const forge = new GitHubForge(
      { kind: "github", host: "github.com", owner: "octo", name: "meter", dir: "/r" },
      { token: async () => "gho_test", apiBaseUrl: base, onSignInRejected: () => rejected++ },
    );
    await expect(forge.changeFor("b")).rejects.toMatchObject({ failure: "sign-in" });
    expect(rejected).toBe(1);
    status.code = 403;
    await expect(forge.changeFor("b")).rejects.toMatchObject({ failure: "permission" });
    status.code = 200;
    await expect(forge.changeFor("b")).resolves.toBeNull();
    expect(rejected).toBe(1);
  });
});

describe("readOpenChanges (the forge.changes read)", () => {
  it("reads the person's open changes and their checks in one request", async () => {
    const node = (number: number, state: string | null, draft = false) => ({
      number,
      title: `Change ${number}`,
      url: `https://github.com/octo/meter/pull/${number}`,
      isDraft: draft,
      updatedAt: "2026-09-24T00:00:00Z",
      repository: { nameWithOwner: "octo/meter" },
      commits: { nodes: [{ commit: { statusCheckRollup: state ? { state } : null } }] },
    });
    const { seen, base } = await stub({
      "POST /graphql": () => ({
        json: {
          data: {
            viewer: {
              pullRequests: {
                nodes: [
                  node(3, "SUCCESS"),
                  node(2, "FAILURE", true),
                  node(1, "PENDING"),
                  node(0, null),
                ],
              },
            },
          },
        },
      }),
    });
    const rows = await readOpenChanges({ host: "github.com", token: "gho_test", apiBaseUrl: base });
    expect(rows.map((row) => [row.number, row.checks, row.draft])).toEqual([
      [3, "passed", false],
      [2, "failed", true],
      [1, "pending", false],
      [0, "none", false],
    ]);
    expect(rows[0]).toMatchObject({ host: "github.com", project: "octo/meter" });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.headers.authorization).toBe("Bearer gho_test");
  });

  it("types a refused sign-in like every other GitHub request", async () => {
    const { base } = await stub({ "POST /graphql": () => ({ status: 401, json: {} }) });
    await expect(
      readOpenChanges({ host: "github.com", token: "gho_test", apiBaseUrl: base }),
    ).rejects.toMatchObject({ failure: "sign-in" });
  });
});

/**
 * GitHub on the person's own server (`docs/forge.md`, "Hosts on your own
 * server"): the same forge, at the host's own API, under its own path.
 */
describe("a GitHub Enterprise host", () => {
  it("is asked at its own API: api.<name>.ghe.com, or the server's /api/v3 and /api/graphql", () => {
    const options = { packaged: true, env: {} };
    expect(githubApiBaseFor("github.com", options)).toBe(GITHUB_API_URL);
    expect(githubApiBaseFor("octo.ghe.com", options)).toBe("https://api.octo.ghe.com");
    expect(githubApiBaseFor("github.corp.example", options)).toBe(
      "https://github.corp.example/api/v3",
    );
    expect(githubGraphqlUrl("https://github.corp.example/api/v3")).toBe(
      "https://github.corp.example/api/graphql",
    );
    expect(githubGraphqlUrl("https://api.octo.ghe.com")).toBe("https://api.octo.ghe.com/graphql");
    expect(githubGraphqlUrl(GITHUB_API_URL)).toBe(`${GITHUB_API_URL}/graphql`);
    // The stand-in override reaches every enterprise host, and only off a packaged app.
    const env = { INFINITARY_GITHUB_ENTERPRISE_API_URL: "http://127.0.0.1:7777/api/v3/" };
    expect(githubApiBaseFor("github.corp.example", { packaged: false, env })).toBe(
      "http://127.0.0.1:7777/api/v3",
    );
    expect(githubUploadOrigin("github.com")).toBe("https://uploads.github.com");
    expect(githubUploadOrigin("octo.ghe.com")).toBe("https://uploads.octo.ghe.com");
    expect(githubUploadOrigin("github.corp.example")).toBe(
      "https://github.corp.example/api/uploads",
    );
    expect(githubApiBaseFor("github.corp.example", { packaged: true, env })).toBe(
      "https://github.corp.example/api/v3",
    );
    expect(githubApiBaseFor("github.com", { packaged: false, env })).toBe(GITHUB_API_URL);
  });

  it("opens a pull request under the server's /api/v3 and names the host where it is not signed in", async () => {
    const { seen, base } = await stub({
      "GET /api/v3/repos/acme/meter": () => ({ json: { default_branch: "main" } }),
      "POST /api/v3/repos/acme/meter/pulls": () => ({
        status: 201,
        json: { ...PULL, html_url: "https://github.corp.example/acme/meter/pull/7" },
      }),
    });
    const location = {
      kind: "github" as const,
      host: "github.corp.example",
      owner: "acme",
      name: "meter",
      dir: "/r",
    };
    const forge = new GitHubForge(location, {
      token: async () => "ghp_enterprise",
      apiBaseUrl: `${base}/api/v3`,
    });
    expect(forge.place).toBe("github.corp.example");
    const change = await forge.openChange({ branch: "fm/x", title: "feat: x", body: "" });
    expect(change.url).toBe("https://github.corp.example/acme/meter/pull/7");
    expect(seen.map((entry) => `${entry.method} ${entry.url}`)).toEqual([
      "GET /api/v3/repos/acme/meter",
      "POST /api/v3/repos/acme/meter/pulls",
    ]);
    expect(seen[1]?.headers.authorization).toBe("Bearer ghp_enterprise");
    const signedOut = new GitHubForge(location, {
      token: async () => undefined,
      apiBaseUrl: `${base}/api/v3`,
    });
    await expect(signedOut.defaultBranch()).rejects.toMatchObject({
      failure: "sign-in",
      message: "Not signed in to github.corp.example",
    });
  });
});

describe("githubApiBaseUrl", () => {
  it("honours the dev override only in an unpackaged app", () => {
    const env = { INFINITARY_GITHUB_API_URL: "http://127.0.0.1:7777/" };
    expect(githubApiBaseUrl({ packaged: false, env })).toBe("http://127.0.0.1:7777");
    expect(githubApiBaseUrl({ packaged: true, env })).toBe(GITHUB_API_URL);
    expect(githubApiBaseUrl({ packaged: false, env: {} })).toBe(GITHUB_API_URL);
  });

  it("reads the override under the older FM3000_ name too; Infinitary's wins", () => {
    const older = { FM3000_GITHUB_API_URL: "http://127.0.0.1:7777/" };
    expect(githubApiBaseUrl({ packaged: false, env: older })).toBe("http://127.0.0.1:7777");
    const env = { ...older, INFINITARY_GITHUB_API_URL: "http://127.0.0.1:8888/" };
    expect(githubApiBaseUrl({ packaged: false, env })).toBe("http://127.0.0.1:8888");
    expect(githubApiBaseUrl({ packaged: true, env })).toBe(GITHUB_API_URL);
  });
});

describe("a release file's upload address (INF-205)", () => {
  const forge = new GitHubForge(
    { kind: "github", host: "github.com", owner: "octo", name: "meter", dir: "/unused" },
    { token: async () => "gho_test" },
  );

  it("accepts the release's upload address only on GitHub's upload origin", () => {
    const placed = forge.api.releaseUpload?.(
      "https://uploads.github.com/repos/octo/meter/releases/9/assets?name=App.dmg",
      "app.dmg",
    );
    expect(placed).toMatchObject({
      own: true,
      path: "/repos/octo/meter/releases/9/assets?name=App.dmg",
    });
    const named = forge.api.releaseUpload?.("/repos/octo/meter/releases/9/assets", "app.dmg");
    expect(named?.path).toBe("/repos/octo/meter/releases/9/assets?name=app.dmg");
    expect(() =>
      forge.api.releaseUpload?.(
        "https://uploads.github.com/repos/octo/meter/releases/9/assets{?name,label}",
        "app.dmg",
      ),
    ).toThrow("Replace {?name,label}");
    expect(() =>
      forge.api.releaseUpload?.(
        "https://evil.example/repos/octo/meter/releases/9/assets?name=app.dmg",
        "app.dmg",
      ),
    ).toThrow("accepted only on GitHub's upload address");
    expect(() => forge.api.releaseUpload?.("/repos/octo/meter/issues", "app.dmg")).toThrow(
      "not this path",
    );
  });

  it("accepts a GitHub Enterprise Server upload address only under /api/uploads", () => {
    const server = new GitHubForge(
      {
        kind: "github",
        host: "github.corp.example",
        owner: "acme",
        name: "meter",
        dir: "/unused",
      },
      { token: async () => "gho_test", apiBaseUrl: "https://github.corp.example/api/v3" },
    );
    expect(
      server.api.releaseUpload?.(
        "https://github.corp.example/api/uploads/repos/acme/meter/releases/9/assets?name=app.dmg",
        "app.dmg",
      ),
    ).toMatchObject({
      own: true,
      path: "/repos/acme/meter/releases/9/assets?name=app.dmg",
    });
    expect(() =>
      server.api.releaseUpload?.(
        "https://github.corp.example/repos/acme/meter/releases/9/assets?name=app.dmg",
        "app.dmg",
      ),
    ).toThrow("accepted only on GitHub's upload address");
  });

  // INF-290 F5: an evidence upload's 401 is a sign-in only when GitHub refuses the key itself.
  it.each([
    [true, "permission", 0],
    [false, "sign-in", 1],
  ] as const)(
    "reads an evidence upload's 401 with GitHub still answering for the key: %s",
    async (keyAccepted, failure, asked) => {
      const rejected = vi.fn();
      const fetch = (async (input: RequestInfo | URL) => {
        const url = new URL(String(input));
        const json = (value: unknown, status = 200) =>
          new Response(JSON.stringify(value), {
            status,
            headers: { "content-type": "application/json" },
          });
        if (url.pathname === "/user")
          return keyAccepted ? json({ login: "octo" }) : json({ message: "Bad credentials" }, 401);
        if (url.pathname === "/user-attachments/assets")
          return json({ message: "Bad credentials" }, 401);
        return json({
          id: 1422452335,
          full_name: "octo/meter",
          private: false,
          visibility: "public",
          permissions: { push: true },
        });
      }) as typeof globalThis.fetch;
      const forge = new GitHubForge(
        { kind: "github", host: "github.com", owner: "octo", name: "meter", dir: "/unused" },
        {
          token: async () => "gho_test",
          apiBaseUrl: "https://api.github.com",
          fetch,
          onSignInRejected: rejected,
        },
      );
      const attachments = forge.attachments;
      if (!attachments) throw new Error("github.com offers native attachments");
      const bytes = new Uint8Array([137, 80, 78, 71]);
      await expect(
        attachments.upload(await attachments.destination(), {
          bytes,
          mediaType: "image/png",
          sha256: createHash("sha256").update(bytes).digest("hex"),
        }),
      ).rejects.toMatchObject({ outcome: "failed", failure });
      expect(rejected).toHaveBeenCalledTimes(asked);
    },
  );

  it("sends the bytes to the production upload address, including GitHub Enterprise Server", async () => {
    const sent: string[] = [];
    const fetch = (async (input: RequestInfo | URL) => {
      sent.push(String(input));
      return new Response("{}", { status: 201, headers: { "content-type": "application/json" } });
    }) as typeof globalThis.fetch;
    const file = {
      stream: Readable.from(["bytes"]),
      size: 5,
      contentType: "application/octet-stream",
      filename: "app.dmg",
    };
    const github = new GitHubForge(
      { kind: "github", host: "github.com", owner: "octo", name: "meter", dir: "/unused" },
      { token: async () => "gho_test", apiBaseUrl: "https://api.github.com", fetch },
    );
    const githubRoute = github.api.releaseUpload?.(
      "/repos/octo/meter/releases/9/assets",
      "app.dmg",
    );
    if (!githubRoute || !github.api.upload) throw new Error("upload is missing");
    await github.api.upload(githubRoute, file);
    const server = new GitHubForge(
      {
        kind: "github",
        host: "github.corp.example",
        owner: "acme",
        name: "meter",
        dir: "/unused",
      },
      {
        token: async () => "gho_test",
        apiBaseUrl: "https://github.corp.example/api/v3",
        fetch,
      },
    );
    const serverRoute = server.api.releaseUpload?.(
      "https://github.corp.example/api/uploads/repos/acme/meter/releases/9/assets?name=app.dmg",
      "app.dmg",
    );
    if (!serverRoute || !server.api.upload) throw new Error("upload is missing");
    await server.api.upload(serverRoute, { ...file, stream: Readable.from(["bytes"]) });
    expect(sent).toEqual([
      "https://uploads.github.com/repos/octo/meter/releases/9/assets?name=app.dmg",
      "https://github.corp.example/api/uploads/repos/acme/meter/releases/9/assets?name=app.dmg",
    ]);
  });
});

// INF-1184: a repair declared at a version GitHub holds no commit for is
// refused, and one saved there closes void, so only GitHub's 404 for that
// exact commit in a repository the sign-in reads says no.
describe("whether GitHub holds a repair's version", () => {
  const HELD = "a75f9eb4d0f888d5a7fee139a342cbb35a86af3b";
  const MISSING = "a75f9eb4d0f888d5a7fee139a342cbb35a86af3c";

  it("answers from the Git database's read of that exact commit", async () => {
    const { forge, seen } = await stub({
      [`GET /repos/octo/meter/git/commits/${HELD}`]: () => ({ json: { sha: HELD, parents: [] } }),
      "GET /repos/octo/meter": () => ({
        json: { full_name: "octo/meter", default_branch: "main" },
      }),
    });
    expect(await forge.holdsCommit(HELD)).toBe(true);
    expect(await forge.holdsCommit(MISSING)).toBe(false);
    // GitHub's commit reads resolve a longer id by its first 40 characters;
    // a longer or shorter id names no commit, without asking.
    const asked = seen.length;
    expect(await forge.holdsCommit(`${HELD}0761`)).toBe(false);
    expect(await forge.holdsCommit(HELD.slice(0, 7))).toBe(false);
    expect(seen.length).toBe(asked);
  });

  it("says nothing when the sign-in cannot see the repository", async () => {
    const { forge } = await stub({});
    await expect(forge.holdsCommit(MISSING)).rejects.toMatchObject({ failure: "not-found" });
  });
});

// Intent: INF-4196's approved plan - a batched change has no pull request of its own, so its
// merge card links "its changes on GitHub", the branch's compare page against the default
// branch, on github.com and on a team's own server alike; a contributor's fork has none.
describe("a pushed branch's page", () => {
  it("is the compare page from the default branch GitHub names, on GitHub and a team's own server", async () => {
    const { base } = await stub({
      "GET /repos/acme/meter": () => ({ json: { default_branch: "trunk" } }),
    });
    const at = (host: string) =>
      new GitHubForge(
        { kind: "github", host, owner: "acme", name: "meter", dir: "/r" },
        { token: async () => "ghp_disposable", apiBaseUrl: base },
      );
    expect(await at("github.com").branchPage("fm/task-ab12cd34")).toBe(
      "https://github.com/acme/meter/compare/trunk...fm/task-ab12cd34",
    );
    expect(await at("github.corp.example").branchPage("fm/task-ab12cd34")).toBe(
      "https://github.corp.example/acme/meter/compare/trunk...fm/task-ab12cd34",
    );
    const fork = new GitHubForge(
      {
        kind: "github",
        host: "github.com",
        owner: "acme",
        name: "meter",
        dir: "/r",
        source: { id: 9, fullName: "someone/meter" },
      },
      { token: async () => "ghp_disposable", apiBaseUrl: base },
    );
    expect(await fork.branchPage("fm/task-ab12cd34")).toBeNull();
  });
});
