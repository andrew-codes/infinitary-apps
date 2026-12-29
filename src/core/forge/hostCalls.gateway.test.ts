/**
 * The real gateway over the home's own forge wiring (`startHomeForges`),
 * sharing what each host's answers say is left (INF-18500's approved plan,
 * part 3; docs/forge.md, "Sharing the calls that are left"). Only the hosts
 * are stand-ins: each counts its calls and names them in the headers that
 * host documents.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { HostCapabilities } from "@core/host";
import type { IntegrationAsk } from "@shared/writeAsk";
import { afterEach, expect, it, vi } from "vitest";
import { fakeCrewmate, fakeCrewTimersEachTest, setup } from "../../../tests/helpers/crewHarness";
import {
  forgeHostIntegration,
  IntegrationSettingsStore,
  IntegrationsService,
} from "../integrations";
import { integrationGateway } from "../integrations/integrationGateway";
import { GithubGatewayService } from "../orchestrator/githubGateway";
import { seedTask } from "../tasks/seedTask";
import { seedProject } from "../workspace/seedProject";
import { startHomeForges } from "./homeForges";

fakeCrewTimersEachTest();

const MINUTE = 60_000;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type Count = { used: number; limit: number; resetAt: number };

const secondsOf = (ms: number) => String(Math.floor(ms / 1000));

/**
 * GitHub's two REST counts, both named core, as INF-18500 read them live:
 * runs, jobs and issues on one, pull requests on the other. A read sent with
 * its tag is a 304 that counts nothing, and GraphQL has a count of its own.
 */
function github(counts: { runs: Count; pulls: Count; graphql: Count; search?: Count }) {
  return (path: string, init: RequestInit | undefined): Response => {
    const searched = path.startsWith("/search/") ? counts.search : undefined;
    const count =
      searched ??
      (path === "/graphql" ? counts.graphql : path.includes("/pulls") ? counts.pulls : counts.runs);
    const unchanged = new Headers(init?.headers).get("if-none-match") === '"one"';
    // The sign-in's own read comes before a test's count begins.
    if (!unchanged && path !== "/user") count.used += 1;
    const headers = {
      "Content-Type": "application/json",
      "x-ratelimit-limit": String(count.limit),
      "x-ratelimit-remaining": String(Math.max(0, count.limit - count.used)),
      "x-ratelimit-used": String(count.used),
      "x-ratelimit-reset": secondsOf(count.resetAt),
      "x-ratelimit-resource": searched ? "search" : path === "/graphql" ? "graphql" : "core",
      ...(path.endsWith("/labels") ? { etag: '"one"' } : {}),
    };
    if (unchanged) return new Response(null, { status: 304, headers });
    if (path === "/graphql")
      return new Response(JSON.stringify({ data: { viewer: { pullRequests: { nodes: [] } } } }), {
        headers,
      });
    if (path === "/user")
      return new Response(JSON.stringify({ login: "octo", id: 1 }), { headers });
    if (path.endsWith("/dispatches"))
      return new Response(JSON.stringify({ workflow_run_id: 39631227000 }), { headers });
    return new Response(JSON.stringify([{ number: 1 }]), { headers });
  };
}

const HOSTS = {
  github: {
    address: "github.example.com",
    key: "ghp_disposable_first_key_0001",
    env: "INFINITARY_GITHUB_ENTERPRISE_API_URL",
    api: "https://api.github.test",
    origin: "https://github.example.com/octo/meter.git",
  },
  gitlab: {
    address: "gitlab.com",
    key: "glpat-disposable_first_key",
    env: "INFINITARY_GITLAB_API_URL",
    api: "https://api.gitlab.test/api/v4",
    origin: "https://gitlab.com/octo/meter.git",
  },
  bitbucket: {
    address: "bitbucket.org",
    key: "ATATT3xFfGF0disposable_first-key=0A1B2C3D",
    env: "INFINITARY_BITBUCKET_API_URL",
    api: "https://api.bitbucket.test/2.0",
    origin: "https://bitbucket.org/octo/meter.git",
  },
} as const;

async function home(
  kind: keyof typeof HOSTS,
  answer: (path: string, init: RequestInit | undefined) => Response,
  tasks = 1,
) {
  const host = HOSTS[kind];
  vi.stubEnv(host.env, host.api);
  const sent: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const path = String(input).slice(host.api.length).split("?")[0] ?? "";
      sent.push(`${init?.method ?? "GET"} ${path}`);
      return answer(path, init);
    }),
  );
  const ctx = setup(fakeCrewmate());
  const forges = startHomeForges({
    host: {
      app: { packaged: false, appDir: ctx.paths.fleetDir, resourcesDir: ctx.paths.fleetDir },
    } as unknown as Pick<HostCapabilities, "app">,
    paths: ctx.paths,
    repos: ctx.repos,
    push: () => {},
  });
  seedProject(ctx.db, {
    id: "repo-1",
    name: "meter",
    path: ctx.paths.fleetDir,
    origin: host.origin,
    addedAt: 1,
  });
  expect(
    await forges.signIns.signInWithKey({ kind, address: host.address, key: host.key }),
  ).toMatchObject({ ok: true });
  const ids = Array.from({ length: tasks }, (_, index) => `task-${index + 1}`);
  for (const id of ids)
    seedTask(ctx.tasks, { id, title: "Fix", status: "idle", repoId: "repo-1", branch: `fm/${id}` });
  const gateway = new GithubGatewayService({
    tasks: ctx.tasks,
    repos: ctx.repos,
    forgeFor: forges.forgeFor,
    accountForge: forges.accountForge,
    readChecks: async () => "",
    now: Date.now,
    sleep: async () => {},
  });
  sent.length = 0;
  /** One read; whether it reached the host, and the words that came back. */
  const read = async (task: string, path: string) => {
    const before = sent.length;
    const text = await gateway.read(task, { path });
    return { went: sent.length > before, text };
  };
  const callsLog = () => readFileSync(join(ctx.paths.forgesDir, "calls.log"), "utf8");
  return { ctx, gateway, forges, ids, sent, read, callsLog };
}

const AT = "github.example.com";
const RUNS = "/repos/octo/meter/actions/runs";
const PULLS = "/repos/octo/meter/pulls";
const count = (used: number, minutesLeft: number, limit = 5000): Count => ({
  used,
  limit,
  resetAt: (Math.floor(Date.now() / 1000) + minutesLeft * 60) * 1000,
});

it("lets one task alone make 1,000 calls of a 5,000 hour with no stop", async () => {
  const { read } = await home(
    "github",
    github({ runs: count(0, 60), pulls: count(0, 60), graphql: count(0, 60) }),
  );
  let went = 0;
  for (let call = 0; call < 1000; call++) if ((await read("task-1", RUNS)).went) went += 1;
  expect(went).toBe(1000);
});

it("gives each of sixty tasks headed past the limit an even share, and keeps the last tenth", async () => {
  const counts = { runs: count(4080, 50), pulls: count(300, 40), graphql: count(0, 60) };
  const { read, ids, gateway, sent } = await home("github", github(counts), 60);
  // Sixty tasks calling, headed past 5,000 with 420 calls left under the last tenth.
  for (const id of ids) await read(id, RUNS);
  expect(counts.runs.used).toBe(4140);
  const went = new Map(ids.map((id) => [id, 0]));
  let refusal = "";
  // The first task asks fifty times before any other asks once more.
  for (const id of ids)
    for (let call = 0; call < (id === "task-1" ? 50 : 10); call++) {
      const answer = await read(id, RUNS);
      if (answer.went) went.set(id, (went.get(id) ?? 0) + 1);
      else refusal ||= answer.text;
    }
  // 360 calls among 60 tasks are 6 each, whoever asks first or most often.
  expect([...went.values()].every((calls) => calls >= 5 && calls <= 7)).toBe(true);
  expect(counts.runs.used).toBe(4500);
  expect(refusal).toContain("you have had your share");
  expect(refusal).toContain(`Calls return at ${new Date(counts.runs.resetAt).toISOString()}`);

  // The hour's last tenth: a task's read waits, and a check still starts.
  expect((await read("task-1", RUNS)).text).toContain("the last tenth is kept");
  sent.length = 0;
  const started = await gateway.write("task-1", {
    method: "POST",
    path: "/repos/octo/meter/actions/workflows/verify.yml/dispatches",
    body: '{"ref":"fm/task-1","return_run_details":true}',
  });
  expect(started).toContain('"status": 200');
  expect(sent).toEqual(["POST /repos/octo/meter/actions/workflows/verify.yml/dispatches"]);

  // The other count, also named core, has room and stops nobody.
  await read("task-1", PULLS);
  expect((await read("task-1", PULLS)).went).toBe(true);

  // The hour ends: calls return at the time the refusal named.
  vi.setSystemTime(counts.runs.resetAt + 1000);
  Object.assign(counts.runs, count(0, 60));
  expect((await read("task-1", RUNS)).went).toBe(true);
});

it("sends a panel's read in the last tenth, while the first mate's own read waits", async () => {
  const counts = { runs: count(4600, 50), pulls: count(0, 60), graphql: count(0, 60) };
  const { gateway, read, sent } = await home("github", github(counts));
  // The first answer places the path on the count that has run low.
  await read("task-1", RUNS);
  sent.length = 0;
  expect(await gateway.readAsSeat({ path: RUNS }, AT)).toContain("the last tenth is kept");
  expect(sent).toEqual([]);
  await gateway.readAsPanel("installed:pr-checks", { path: RUNS }, AT);
  expect(sent).toEqual([`GET ${RUNS}`]);
});

const comment = (repo: string) => ({
  method: "POST" as const,
  path: `/repos/octo/${repo}/issues/1/comments`,
  body: '{"body":"Done."}',
});

/** A home in the hour's last tenth, where a comment or a read with no click waits, with the connection's approval cards. */
async function lastTenth() {
  const counts = { runs: count(4600, 50), pulls: count(0, 60), graphql: count(0, 60) };
  const { ctx, gateway, forges, sent } = await home("github", github(counts));
  const firstmateAsks: IntegrationAsk[] = [];
  const { delivery } = ctx.tasks;
  const integrations = new IntegrationsService({
    bindings: [
      forgeHostIntegration("github-enterprise", {
        signIns: forges.signIns,
        // The app's own wiring (`startHomeIntegrations`).
        gateway: (host) => integrationGateway(gateway, host),
      }),
    ],
    store: new IntegrationSettingsStore(join(ctx.paths.fleetDir, "integration-settings")),
    asks: {
      keep: (taskId, ask) => delivery.keepWriteAsk(taskId, ask),
      keepForFirstmate: (ask) => {
        firstmateAsks.push(ask);
        return `integration-ask-${ask.id}`;
      },
      take: (taskId, askId) => delivery.takeWriteAsk(taskId, askId),
      record: (taskId, askId, outcome) => delivery.recordWriteAskOutcome(taskId, askId, outcome),
    },
  });
  // The first answers place comments and runs on the count that has run low.
  await gateway.write("task-1", comment("meter"));
  await gateway.read("task-1", { path: RUNS });
  sent.length = 0;
  expect(await gateway.write("task-1", comment("meter"))).toContain("the last tenth is kept");
  await expect(gateway.writeAsSeat(comment("meter"), AT)).rejects.toThrow("the last tenth is kept");
  expect(await gateway.read("task-1", { path: RUNS })).toContain("the last tenth is kept");
  // A task with no project has no github_read of its own for this host, so its read asks.
  seedTask(ctx.tasks, { id: "task-2", title: "Answer", status: "idle" });
  const newestAsk = (id = "task-1") => ctx.tasks.get(id)?.delivery?.writeAsks?.at(-1)?.id ?? "";
  const row = integrations.view().integrations[0]?.id ?? "";
  return { gateway, integrations, row, firstmateAsks, newestAsk, sent };
}

// INF-18690: a click passes through each of these doors, so each keeps its word that one was made.
it("sends a kept write the captain clicks in the last tenth", async () => {
  const { gateway, newestAsk, sent } = await lastTenth();
  await gateway.write("task-1", comment("gauge"));
  expect(sent).toEqual([]);
  expect(await gateway.sendAsk("task-1", newestAsk())).toMatchObject({ ok: true });
  expect(sent).toEqual([`POST ${comment("gauge").path}`]);
});

it("sends a task's integration call the captain clicks in the last tenth", async () => {
  const { integrations, row, newestAsk, sent } = await lastTenth();
  const crew = integrations.forTask("task-1");
  await crew.call(row, "write", comment("gauge"), undefined, "To answer the issue.");
  expect(sent).toEqual([]);
  expect(await integrations.sendAsk("task-1", newestAsk())).toMatchObject({ ok: true });
  expect(sent).toEqual([`POST ${comment("gauge").path}`]);
});

it("sends the first mate's integration call the captain clicks in the last tenth", async () => {
  const { integrations, row, firstmateAsks, sent } = await lastTenth();
  const why = "To answer the issue.";
  await integrations.call({ kind: "firstmate" }, row, "write", comment("gauge"), why);
  expect(sent).toEqual([]);
  const [ask] = firstmateAsks;
  if (!ask) throw new Error("the first mate's ask was not kept");
  expect(await integrations.sendTaken("", { ask })).toMatchObject({ ok: true });
  expect(sent).toEqual([`POST ${comment("gauge").path}`]);
});

it("sends a task's integration read the captain clicks in the last tenth", async () => {
  const { integrations, row, newestAsk, sent } = await lastTenth();
  const crew = integrations.forTask("task-2");
  await crew.call(row, "read", { path: RUNS }, undefined, "To see the runs.");
  expect(sent).toEqual([]);
  expect(await integrations.sendAsk("task-2", newestAsk("task-2"))).toMatchObject({ ok: true });
  expect(sent).toEqual([`GET ${RUNS}`]);
});

it("sends the first mate's integration read the captain clicks in the last tenth", async () => {
  const { integrations, row, firstmateAsks, sent } = await lastTenth();
  const why = "To see the runs.";
  await integrations.call({ kind: "firstmate" }, row, "read", { path: RUNS }, why);
  expect(sent).toEqual([]);
  const [ask] = firstmateAsks;
  if (!ask) throw new Error("the first mate's ask was not kept");
  expect(await integrations.sendTaken("", { ask })).toMatchObject({ ok: true });
  expect(sent).toEqual([`GET ${RUNS}`]);
});

it("starts and reruns a project's checks for the first mate in the last tenth, with no click", async () => {
  // INF-18690: the first mate has no project of its own, so its start is told by its path alone.
  const { gateway, sent } = await lastTenth();
  const dispatch = "/repos/octo/meter/actions/workflows/verify.yml/dispatches";
  const rerun = "/repos/octo/meter/actions/runs/39631227000/rerun";
  const starts = [
    { method: "POST" as const, path: dispatch, body: '{"ref":"main"}' },
    { method: "POST" as const, path: rerun },
  ];
  // Each twice: the first answer places its path on the low count.
  for (const start of [...starts, ...starts])
    expect(await gateway.writeAsSeat(start, AT)).toContain('"status": 200');
  expect(sent).toEqual([dispatch, rerun, dispatch, rerun].map((path) => `POST ${path}`));
});

it("hears a 304 and GraphQL, and keeps each hour's highest count per limit in the calls log", async () => {
  const search = count(4, 1, 30);
  const counts = { runs: count(10, 50), pulls: count(20, 40), graphql: count(30, 45), search };
  const { read, forges, callsLog } = await home("github", github(counts));
  const labels = "/repos/octo/meter/labels";
  await read("task-1", labels);
  // Other apps on the account use 900 calls, which the next 304 tells the app at no cost.
  counts.runs.used += 900;
  await read("task-1", labels);
  const high = counts.runs.used;
  await read("task-1", PULLS);
  await forges.changes();
  // Search counts by the minute: its busiest minute is the hour's one line.
  const hourEnds = new Date(Math.ceil(search.resetAt / (60 * MINUTE)) * 60 * MINUTE).toISOString();
  await read("task-1", "/search/issues");
  vi.setSystemTime(Date.now() + 61 * MINUTE);
  const ended = [counts.runs, counts.pulls, counts.graphql].map(({ resetAt }) =>
    new Date(resetAt).toISOString(),
  );
  Object.assign(counts.runs, count(0, 60));
  await read("task-1", RUNS);
  expect(high).toBe(911);
  expect(callsLog().trim().split("\n").sort()).toEqual(
    [
      `${ended[0]} github.example.com core: highest ${high} of 5000 in the hour`,
      `${ended[1]} github.example.com core: highest 21 of 5000 in the hour`,
      `${ended[2]} github.example.com graphql: highest 31 of 5000 in the hour`,
      `${hourEnds} github.example.com search: highest 5 of 30 in the hour`,
    ].sort(),
  );
});

it("tells a project's two counts apart on next pages that name it by number", async () => {
  // INF-18690: GitHub's next page is /repositories/{number}/..., one shape for runs and another for pulls.
  const counts = { runs: count(4600, 50), pulls: count(0, 60), graphql: count(0, 60) };
  const { read } = await home("github", github(counts));
  await read("task-1", "/repositories/7701/pulls");
  await read("task-1", "/repositories/7701/actions");
  expect((await read("task-1", "/repositories/7701/pulls")).went).toBe(true);
  expect((await read("task-1", "/repositories/7701/actions")).text).toContain(
    "the last tenth is kept",
  );
});

it("shares a GitLab server's whole hour, though its limit header is scaled to a minute", async () => {
  // INF-18690: the server's default, 7,200 calls in 3,600 seconds, names a limit of 120.
  const hour = count(6000, 50, 7200);
  const { read } = await home("gitlab", (path) => {
    if (path !== "/user") hour.used += 1;
    return Response.json(path === "/user" ? { username: "octo", id: 1 } : [], {
      headers: {
        "RateLimit-Limit": String(hour.limit / 60),
        "RateLimit-Observed": String(hour.used),
        "RateLimit-Remaining": String(hour.limit - hour.used),
        "RateLimit-Reset": secondsOf(hour.resetAt),
        "RateLimit-Name": "throttle_authenticated_api",
      },
    });
  });
  const first = await read("task-1", "/projects");
  expect(JSON.parse(first.text)).toMatchObject({ rateLimit: { limit: 7200, remaining: 1199 } });
  let answer = first;
  while (answer.went) answer = await read("task-1", "/projects");
  // 90% of 7,200.
  expect(hour.used).toBe(6480);
});

it("shares GitLab's minute, and stops nobody on a server that names no limit", async () => {
  let named = true;
  const minute = count(1700, 1, 2000);
  const { read } = await home("gitlab", (path) => {
    minute.used += 1;
    return Response.json(path === "/user" ? { username: "octo", id: 1 } : [], {
      headers: named
        ? {
            "RateLimit-Limit": String(minute.limit),
            "RateLimit-Observed": String(minute.used),
            "RateLimit-Remaining": String(minute.limit - minute.used),
            "RateLimit-Reset": secondsOf(minute.resetAt),
            "RateLimit-Name": "throttle_authenticated_api",
          }
        : {},
    });
  });
  let answer = await read("task-1", "/projects");
  while (answer.went) answer = await read("task-1", "/projects");
  // 90% of 2,000, and the minute's own end as the time calls return.
  expect(minute.used).toBe(1800);
  expect(answer.text).toContain(`Calls return at ${new Date(minute.resetAt).toISOString()}`);
  vi.setSystemTime(minute.resetAt + 1000);
  named = false;
  for (let call = 0; call < 300; call++)
    expect((await read("task-1", "/projects")).went, `call ${call}`).toBe(true);
});

it("counts Bitbucket's calls itself, since it names the hour's limit alone, and takes its word that under a fifth is left", async () => {
  let used = 0;
  let near = false;
  const { read } = await home("bitbucket", (path) => {
    used += 1;
    return Response.json(path === "/user" ? { type: "user", nickname: "octo" } : { values: [] }, {
      headers: {
        "X-RateLimit-Limit": "1000",
        "X-RateLimit-Resource": "api-repository",
        ...(near ? { "X-RateLimit-NearLimit": "true" } : {}),
      },
    });
  });
  const path = "/repositories/octo/meter/refs/branches";
  const heardAt = Date.now();
  for (let call = 0; call < 5; call++) expect((await read("task-1", path)).went).toBe(true);
  near = true;
  used = 0;
  let answer = await read("task-1", path);
  while (answer.went) answer = await read("task-1", path);
  // At 800 of 1,000 with the first such answer, the task alone takes the 100 up to the last tenth.
  expect(used).toBe(101);
  // No reset is named, so calls return an hour after the first answer.
  expect(answer.text).toContain(`Calls return at ${new Date(heardAt + 60 * MINUTE).toISOString()}`);
});
