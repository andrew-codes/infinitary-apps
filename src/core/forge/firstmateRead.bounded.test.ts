import { join } from "node:path";
import type { ForgeKind } from "@shared/forge";
import { afterEach, describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { allowIntegrationReads } from "../../../tests/helpers/integrationApprovals";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { IntegrationsService } from "../integrations";
import { githubIntegration } from "../integrations/providers/github";
import { IntegrationSettingsStore } from "../integrations/store";
import { GithubGatewayService } from "../orchestrator/githubGateway";
import { createIntegrationTools } from "../pi/integrationTools";
import { pageToolAnswers } from "../session/answerPages";
import { TaskService } from "../tasks/taskService";
import { RepoRegistry } from "../workspace/repoRegistry";
import type { Forge } from ".";
import { BitbucketForge } from "./providers/bitbucket/bitbucketForge";
import { DataCenterForge } from "./providers/bitbucket/dataCenterForge";
import { GitHubForge } from "./providers/github/githubForge";
import { GitLabForge } from "./providers/gitlab/gitlabForge";

/**
 * The first mate's read of where projects live, driven as its tool runs it.
 * INF-17692 found six of its GitHub answers cut at 200,000 characters on one
 * afternoon; the captain approved letting the read name its fields, and
 * keeping an answer whole up to that size (INF-14721).
 */

const databases: ReturnType<typeof freshDatabase>[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

type Host = { kind: Extract<ForgeKind, "github" | "gitlab" | "bitbucket">; host: string };
const GITHUB: Host = { kind: "github", host: "github.com" };

function forgeOn({ kind, host }: Host, fetcher: typeof fetch): Forge {
  const location = { kind, host, dir: "" };
  const options = {
    token: async () => "fixture_owned_by_app",
    apiBaseUrl: `https://${host}/api`,
    fetch: fetcher,
  };
  if (kind === "github") return new GitHubForge(location, options);
  if (kind === "gitlab") return new GitLabForge(location, options);
  return host === "bitbucket.org"
    ? new BitbucketForge(location, options)
    : new DataCenterForge(location, { ...options, serverUrl: `https://${host}` });
}

/** The first mate's own `use_integration`, whose answers page past 200,000 characters. */
function firstmateOn(at: Host, body: () => unknown) {
  const db = freshDatabase();
  databases.push(db);
  const root = scratchDir("firstmate-read-");
  const forge = forgeOn(at, async () =>
    Response.json(body(), { headers: { "x-github-request-id": "REQ-1" } }),
  );
  const gateway = new GithubGatewayService({
    tasks: new TaskService({ db, strict: true }),
    repos: new RepoRegistry(db, join(root, "fleet")),
    forgeFor: () => forge,
    accountForge: () => forge,
    readChecks: async () => "",
    now: () => 1234,
  });
  const store = new IntegrationSettingsStore(join(root, "integrations"));
  const integrations = new IntegrationsService({
    bindings: [
      githubIntegration(
        {
          signIns: {
            stateOf: () => "ok",
            loginOf: () => "octo",
            checkNow: async () => {},
            signOut: () => {},
          },
          gateway: {
            read: (task, input, through) => gateway.read(task, input, through),
            write: (task, input, through) => gateway.write(task, input, through, true),
            readAsSeat: (input) => gateway.readAsSeat(input),
            writeAsSeat: (input) => gateway.writeAsSeat(input),
          },
        },
        { ...at, id: "github", name: "GitHub", label: "GitHub" },
      ),
    ],
    store,
  });
  allowIntegrationReads(integrations);
  const tools = pageToolAnswers(createIntegrationTools(integrations), 200_000);
  const use = tools.find((tool) => tool.name === "use_integration");
  if (!use) throw new Error("The first mate holds no use_integration");
  const read = async (input: { path: string; fields?: string[] }) =>
    (await use.run({ name: "github", action: "read", input })).text;
  return { read, store };
}

/** A job of the Dec 24 merge batch as GitHub's REST API answered it, with a step list as long as its Linux jobs'. */
function job(index: number) {
  const id = 159734690663 + index;
  const api = "https://api.github.com/repos/infinitary-labs/infinitary-apps";
  const page = "https://github.com/infinitary-labs/infinitary-apps";
  return {
    id,
    run_id: 51674076798,
    workflow_name: "batch",
    head_branch: "infinitary-batch/0a1c90a6",
    run_url: `${api}/actions/runs/51674076798`,
    run_attempt: 1,
    node_id: "CR_kwDOV0je5c8AAAAlMO3zZw",
    head_sha: "ae5b25d3532f243e335be955635703ec1e6b2282",
    url: `${api}/actions/jobs/${id}`,
    html_url: `${page}/actions/runs/51674076798/job/${id}`,
    status: "completed",
    conclusion: index % 9 === 0 ? "failure" : "success",
    created_at: "2026-12-24T22:00:21Z",
    started_at: "2026-12-24T22:01:11Z",
    completed_at: "2026-12-24T22:10:28Z",
    name: `Merge batch · Batch checks / Merge batch · Journeys on Linux (${index + 1})`,
    steps: Array.from({ length: 12 }, (_, step) => ({
      name: "Run actions/checkout@11d5960a326750d5838078e36cf38b85af677262",
      status: "completed",
      conclusion: "success",
      number: step + 1,
      started_at: "2026-12-24T22:01:14Z",
      completed_at: "2026-12-24T22:01:16Z",
    })),
    check_run_url: `${api}/check-runs/${id}`,
    labels: ["shell-pc-linux"],
    runner_id: 12158,
    runner_name: "runner-up-pc-linux-1-1798149626",
    runner_group_id: 1,
    runner_group_name: "Default",
  };
}
const JOBS = Array.from({ length: 85 }, (_, index) => job(index));
const JOBS_PATH = "/repos/infinitary-labs/infinitary-apps/actions/runs/51674076798/jobs";

describe("the first mate's read of a long job list", () => {
  it("serves only the fields it names, whole and in one line", async () => {
    const { read } = firstmateOn(GITHUB, () => ({ total_count: 85, jobs: JOBS }));
    const text = await read({
      path: `${JOBS_PATH}?per_page=100`,
      fields: ["total_count", "jobs.name", "jobs.status", "jobs.conclusion"],
    });
    expect(JSON.parse(text).body).toEqual({
      total_count: 85,
      jobs: JOBS.map(({ name, status, conclusion }) => ({ name, status, conclusion })),
    });
    expect(text).not.toContain("\n");
    expect(text.length).toBeLessThan(20_000);
  });

  it("says a list past the limit was not served, and names fields as the way", async () => {
    const { read } = firstmateOn(GITHUB, () => ({ total_count: 85, jobs: JOBS.slice(0, 60) }));
    const text = await read({ path: `${JOBS_PATH}?per_page=60` });
    expect(text).toMatch(
      /^Cannot call GitHub \(refused\): The answer is 2\d\d,\d{3} bytes, over the 200,000 you take whole, so none of it is here\. Read it again with fields, /,
    );
    expect(text).not.toContain("Merge batch");
  });

  // The gateway's own 256 KiB cap refuses this one, before the first mate's limit is read.
  it("names fields too when one record passes the gateway's cap and no smaller page would shrink it", async () => {
    const { read } = firstmateOn(GITHUB, () => ({ ...job(0), log: "x".repeat(300 * 1024) }));
    const text = await read({ path: "/repos/infinitary-labs/infinitary-apps/actions/jobs/1" });
    expect(text).toContain("The answer exceeds the 256 KiB read limit.");
    expect(text).toContain("Read it again with fields, ");
    expect(
      JSON.parse(
        await read({
          path: "/repos/infinitary-labs/infinitary-apps/actions/jobs/1",
          fields: ["conclusion"],
        }),
      ).body,
    ).toEqual({ conclusion: "failure" });
  });

  it("serves a read that names no fields and fits as it did before fields", async () => {
    const { read } = firstmateOn(GITHUB, () => ({ total_count: 1, jobs: [{ name: "Lint" }] }));
    expect(await read({ path: JOBS_PATH })).toBe(`{
  "status": 200,
  "ok": true,
  "requestId": "REQ-1",
  "nextPath": null,
  "body": {
    "total_count": 1,
    "jobs": [
      {
        "name": "Lint"
      }
    ]
  }
}`);
  });
});

// The rule, from the captain's INF-14721 choice and INF-17692's plan: the
// first mate is handed one read's answer whole up to 200,000 characters or
// bytes, and past that is told so, never handed part of it. A line of several
// commands joins their answers, which this does not cover.
describe("every size of answer around the first mate's limit", () => {
  const LIMIT = 200_000;
  // Bytes in the answer, not the text: a quote is escaped, and the last two take 3 and 4 bytes.
  const CHARACTERS = { a: 1, '"': 2, é: 2, 漢: 3, "😀": 4 };

  it.each([
    ["with no fields", undefined],
    ["naming fields", ["text"]],
  ])("is served whole or not at all, %s", async (_, fields) => {
    let text = "";
    const { read } = firstmateOn(GITHUB, () => ({ text }));
    const input = { path: "/repos/octo/meter/notes", ...(fields ? { fields } : {}) };
    const around = Buffer.byteLength(await read(input));
    for (const [character, bytes] of Object.entries(CHARACTERS))
      for (let past = -5; past <= 5; past += 1) {
        const room = LIMIT + past - around;
        text = character.repeat(Math.floor(room / bytes)) + "a".repeat(room % bytes);
        const answer = await read(input);
        const at = `${character} ${past}`;
        if (past <= 0) expect(JSON.parse(answer).body.text === text, at).toBe(true);
        else {
          expect(answer, at).toMatch(/^Cannot call GitHub \(refused\): .*fields/);
          expect(answer.includes(character.repeat(9)), at).toBe(false);
        }
      }
  });
});

describe("every host's read", () => {
  const HOSTS: [Host, string, string][] = [
    [
      GITHUB,
      "/user",
      "GET or HEAD one path of GitHub's REST API through the captain's GitHub sign-in, such as /user/repos?sort=updated&per_page=100 or /search/issues?q=...; it reaches whatever that sign-in may read. JSON only, no GraphQL; the answer's nextPath reads the next page.",
    ],
    [
      { kind: "gitlab", host: "gitlab.com" },
      "/user",
      "GET or HEAD one relative GitLab REST API path (the part after /api/v4), such as /projects?membership=true or /user. JSON only; nextPath reads the next page.",
    ],
    [
      { kind: "bitbucket", host: "bitbucket.org" },
      "/user",
      "GET or HEAD one relative Bitbucket Cloud REST API path (the part after /2.0), such as /repositories/{workspace}?role=member or /user. JSON only; nextPath reads the next page.",
    ],
    [
      { kind: "bitbucket", host: "bitbucket.example.com" },
      "/rest/api/latest/repos",
      "GET or HEAD one relative Bitbucket Data Center REST API path (the part after the server's address, starting with /rest/), such as /rest/api/latest/repos?permission=REPO_WRITE or /rest/api/latest/dashboard/pull-requests. JSON only; nextPath reads the next page.",
    ],
  ];

  it.each(HOSTS)("on $host keeps only the fields named", async (at, path) => {
    const { read } = firstmateOn(at, () => ({
      values: [{ state: "MERGED", title: "Add the meter" }],
    }));
    const text = await read({ path, fields: ["values.state"] });
    expect(JSON.parse(text).body).toEqual({ values: [{ state: "MERGED" }] });
  });

  // Each description is the one a build before fields served, which a saved Always allow binds.
  it.each(HOSTS)(
    "on $host still runs under an Always allow kept before fields",
    async (at, path, before) => {
      const { read, store } = firstmateOn(at, () => ({ login: "octo" }));
      const [ref = ""] = Object.keys(store.approvals());
      store.writeApprovals({ [ref]: { read: JSON.stringify([before, "reads"]) } });
      expect(JSON.parse(await read({ path })).body).toEqual({ login: "octo" });
    },
  );
});
