import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fencedSpans } from "@shared/outsideData";
import { afterEach, describe, expect, it } from "vitest";
import { SECONDARY_BODY, SPENT_BODY } from "../../../../../tests/helpers/githubRateLimitAnswers";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";
import type { CoreServices } from "../../../coreServices";
import { automationHandlers } from "../../../dispatcher/automationHandlers";
import {
  githubIntegration,
  IntegrationSettingsStore,
  IntegrationsService,
} from "../../../integrations";
import { GithubGatewayService } from "../../../orchestrator/githubGateway";
import { Scheduler } from "../../../orchestrator/scheduler";
import { renderWake } from "../../../orchestrator/wakes";
import { openInMemoryDatabase } from "../../../storage/db";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../../../storage/inboxStore";
import { ScheduleStore } from "../../../storage/scheduleStore";
import { TaskService } from "../../../tasks/taskService";
import { RepoRegistry } from "../../../workspace/repoRegistry";
import { GitHubForge } from "./githubForge";

/**
 * Outside request #422 (INF-16089): a person asked for checks about once a
 * minute where a faster answer is worth it. A watch on GitHub reads one path
 * on the host's tick and wakes the first mate only when its answer changes,
 * and every watch on the sign-in waits as long as GitHub says. These drive
 * rules through the real Scheduler, integrations service, GitHub binding
 * and gateway against a stand-in GitHub that answers as GitHub did.
 *
 * The pull requests are octocat/Hello-World's open ones as GitHub listed
 * them on Dec 20, 2026 (`GET /repos/octocat/Hello-World/pulls?state=open`),
 * trimmed to the fields that matter here; before #12027 opened, the page of
 * three listed the next older one, #12005. The limit answers are GitHub's
 * recorded refusals (`githubRateLimitAnswers`): its secondary limit, sent
 * as a 403 or, as GitHub's page says it may be, a 429 or with a
 * retry-after, and its spent hourly allowance.
 */

const PATH = "/repos/octocat/Hello-World/pulls";
const QUERY = "?state=open&per_page=3";

const PR_12027 = {
  number: 12027,
  title: "Add personal introduction",
  state: "open",
  created_at: "2026-12-20T03:09:04Z",
  html_url: "https://github.com/octocat/Hello-World/pull/12027",
};
const PR_12012 = {
  number: 12012,
  title: "Add my first fork contribution",
  state: "open",
  created_at: "2026-12-18T13:49:48Z",
  html_url: "https://github.com/octocat/Hello-World/pull/12012",
};
const PR_12011 = {
  number: 12011,
  title: "Add personal README for contribution practice",
  state: "open",
  created_at: "2026-12-18T12:15:48Z",
  html_url: "https://github.com/octocat/Hello-World/pull/12011",
};
const PR_12005 = {
  number: 12005,
  title: "Added fork practice file",
  state: "open",
  created_at: "2026-12-16T13:17:48Z",
  html_url: "https://github.com/octocat/Hello-World/pull/12005",
};

const BEFORE = [PR_12012, PR_12011, PR_12005];
const AFTER = [PR_12027, PR_12012, PR_12011];

const SECONDARY_LIMIT: unknown = JSON.parse(SECONDARY_BODY);
const SPENT: unknown = JSON.parse(SPENT_BODY);

type Served = { status: number; body: unknown; headers?: Record<string, string> };

const START = "2026-12-20T10:00:00Z";
const MINUTE = 60_000;

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

async function setup() {
  let now = Date.parse(START);
  const github: {
    answer: Served;
    remaining: number;
    held?: Promise<void>;
    onRead?: () => void;
    /** Answers for paths other than the pull request list. */
    paths?: Record<string, Served>;
  } = {
    answer: { status: 200, body: BEFORE },
    remaining: 4999,
  };
  /** Each read GitHub got, by when, and the most going at once. */
  const reads: number[] = [];
  let going = 0;
  let mostGoing = 0;
  const server = createServer(async (req, res) => {
    for await (const _ of req);
    reads.push(now);
    github.onRead?.();
    going += 1;
    mostGoing = Math.max(mostGoing, going);
    await github.held;
    going -= 1;
    const url = new URL(req.url ?? "/", "http://stand-in");
    const answer =
      url.pathname === PATH
        ? github.answer
        : (github.paths?.[url.pathname] ?? { status: 404, body: { message: "Not Found" } });
    res.writeHead(answer.status, {
      "Content-Type": "application/json; charset=utf-8",
      "x-ratelimit-limit": "5000",
      "x-ratelimit-remaining": String(github.remaining),
      "x-ratelimit-reset": String(Math.floor(Date.parse("2026-12-20T11:00:00Z") / 1000)),
      ...answer.headers,
    });
    res.end(JSON.stringify(answer.body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanup.push(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const root = scratchDir("fm-github-watch-");
  const db = openInMemoryDatabase();
  cleanup.push(() => {
    db.close();
  });
  const tasks = new TaskService({ db, strict: true, now: () => now });
  const gateway = new GithubGatewayService({
    tasks,
    repos: new RepoRegistry(db, join(root, "fleet")),
    forgeFor: () => {
      throw new Error("no project forge in this test");
    },
    accountForge: (host = "github.com") =>
      new GitHubForge(
        { kind: "github", host, dir: "" },
        {
          apiBaseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
          token: async () => "gho_fixture_owned_by_app",
        },
      ),
    readChecks: async () => "",
    now: () => now,
    sleep: async () => {},
  });
  const integrations = new IntegrationsService({
    bindings: [
      githubIntegration({
        signIns: {
          stateOf: () => "ok",
          loginOf: () => "octocat",
          checkNow: async () => {},
          signOut: () => {},
        },
        gateway: {
          read: (task, input, through) => gateway.read(task, input, through),
          write: (task, input, through) => gateway.write(task, input, through, true),
          readAsSeat: (input) => gateway.readAsSeat(input),
          writeAsSeat: (input) => gateway.writeAsSeat(input),
          readForLook: (input) => gateway.readForLook(input),
        },
        now: () => now,
      }),
    ],
    store: new IntegrationSettingsStore(join(root, "integrations")),
  });
  const inbox = new InboxStore(db);
  /** Every message a first mate turn was handed, in order. */
  const handed: string[] = [];
  const store = new ScheduleStore(db);
  const scheduler = new Scheduler({
    store,
    notify: (wake, origin) => inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin),
    inbox,
    broadcastEvent: () => {},
    now: () => now,
    events: {
      find: (integration, event) => integrations.listenable(integration, event),
      look: (integration, event, cursor, filter, connection) =>
        integrations.look(integration, event, cursor, filter, connection),
    },
  });
  /**
   * `minutes` of the app's one-minute tick, with each tick's looks answered
   * and each delivery handed to a first mate turn, so a later change is a
   * run of its own rather than folded into one still waiting.
   */
  const tick = async (minutes = 1) => {
    for (let i = 0; i < minutes; i++) {
      now += MINUTE;
      scheduler.tick(now);
      await scheduler.settled();
      const rows = inbox.allFor(FIRSTMATE_RECIPIENT);
      handed.push(...rows.map((row) => renderWake(row)));
      inbox.markDelivered(rows.map((row) => row.id));
    }
  };
  const served = () => [...handed];
  const rule = (
    filter: Record<string, string> = {},
    by: { by?: "captain"; captainRequested?: boolean } = { by: "captain" },
  ) =>
    scheduler.create(
      {
        kind: "event",
        integration: "GitHub",
        event: "answer_changed",
        filter: { path: `${PATH}${QUERY}`, fields: "number,title", ...filter },
      },
      "Hello-World's open pull requests changed: {{events}}",
      by.captainRequested ?? true,
      "Hello-World pull requests",
      undefined,
      by.by ? { by: by.by } : {},
    );
  return {
    github,
    integrations,
    scheduler,
    store,
    tick,
    served,
    rule,
    reads,
    mostGoing: () => mostGoing,
    at: () => now,
  };
}

describe("a watch on a GitHub path (outside request #422)", () => {
  it("is GitHub's Its answer changes, looked at every minute, naming a path and fields", async () => {
    const { integrations } = await setup();
    const listened = integrations.listenable("github", "answer_changed");
    expect(listened?.label).toBe("Its answer changes");
    expect(listened?.every).toBe(1);
    expect(listened?.filters?.map((f) => [f.name, f.required ?? false, f.defaultValue])).toEqual([
      ["path", true, undefined],
      ["fields", false, undefined],
      ["tell", false, "any"],
      ["burst", false, "wait-15"],
    ]);
  });

  it("looks every minute on GitLab and every 5 minutes on Bitbucket, which counts every read", () => {
    const watchEvery = (kind: "gitlab" | "bitbucket", host: string) =>
      githubIntegration(
        {
          signIns: {
            stateOf: () => "ok",
            loginOf: () => "octocat",
            checkNow: async () => {},
            signOut: () => {},
          },
          gateway: {
            read: async () => "",
            write: async () => "",
            readAsSeat: async () => "",
            writeAsSeat: async () => "",
            readForLook: async () => "",
          },
        },
        { host, id: kind, name: kind, label: kind, kind },
      )
        .connections()[0]
        ?.events?.find((event) => event.name === "answer_changed")?.every;
    expect(watchEvery("gitlab", "gitlab.com")).toBe(1);
    expect(watchEvery("bitbucket", "bitbucket.org")).toBe(5);
  });

  it("refuses a rule whose tell or burst is not one it takes", async () => {
    const h = await setup();
    expect(() => h.rule({ tell: "sometimes" })).toThrow(/tell is any or new/);
    expect(() => h.rule({ burst: "hourly" })).toThrow(/burst is wait-15 or every/);
  });

  it("finds its place on the first look, then tells one run with the added line and how many went", async () => {
    const h = await setup();
    h.rule();
    await h.tick();
    expect(h.served()).toEqual([]);
    await h.tick(3);
    expect(h.served()).toEqual([]);
    h.github.answer = { status: 200, body: AFTER };
    await h.tick();
    const told = h.served();
    expect(told).toHaveLength(1);
    // The added line is fenced as data from outside; the count of lines that went is the app's own.
    expect(fencedSpans(told[0] as string).map((span) => [span.label, span.words])).toEqual([
      ["answer-data", '{"number":12027,"title":"Add personal introduction"}'],
    ]);
    expect(told[0]).toContain("1 line of the earlier answer went.");
    expect(told[0]).not.toContain("12005");
    expect(told[0]).not.toContain("12012");
  });

  // The captain's answer on the review of INF-16089: one rule for every
  // answer, each list item and every other value a line, so a change to a
  // field beside a list wakes the watch.
  it("wakes when one watched pull request closes, though its labels stay the same", async () => {
    const h = await setup();
    const pull = `${PATH}/12027`;
    const open = { ...PR_12027, labels: [{ name: "bug" }] };
    h.github.paths = { [pull]: { status: 200, body: open } };
    h.rule({ path: pull, fields: "state,labels.name" });
    await h.tick(2);
    expect(h.served()).toEqual([]);
    h.github.paths = { [pull]: { status: 200, body: { ...open, state: "closed" } } };
    await h.tick();
    const told = h.served();
    expect(told).toHaveLength(1);
    expect(fencedSpans(told[0] as string).map((span) => span.words)).toEqual(['state: "closed"']);
    expect(told[0]).toContain("1 line of the earlier answer went.");
  });

  it("under tell new, sends nothing for an answer that only lost lines", async () => {
    const h = await setup();
    h.rule({ tell: "new", burst: "every" });
    await h.tick();
    h.github.answer = { status: 200, body: [PR_12012, PR_12011] };
    await h.tick(2);
    expect(h.served()).toEqual([]);
    h.github.answer = { status: 200, body: AFTER };
    await h.tick();
    const told = h.served();
    expect(told).toHaveLength(1);
    expect(told[0]).toContain("12027");
    expect(told[0]).not.toContain("went");
  });

  it("under wait-15 looks again 15 minutes after a run; under every, tells each change", async () => {
    const answers = [AFTER, BEFORE];
    const waiting = await setup();
    waiting.rule();
    const every = await setup();
    every.rule({ burst: "every" });
    for (const h of [waiting, every]) {
      await h.tick();
      // GitHub's answer flips every minute for 20 minutes.
      for (let minute = 0; minute < 20; minute++) {
        h.github.answer = { status: 200, body: answers[minute % 2] };
        await h.tick();
      }
    }
    // The run at minute 2 rests the rule until minute 17, which reads a changed answer and runs again.
    const fired = (h: typeof waiting) =>
      h.store
        .runs(h.store.list()[0]?.id as string)
        .map((run) => (run.firedAt - Date.parse(START)) / MINUTE)
        .reverse();
    expect(fired(waiting)).toEqual([2, 17]);
    expect(fired(every)).toEqual(Array.from({ length: 20 }, (_, minute) => minute + 2));
  });
});

describe("every watch on a sign-in waits as long as GitHub says", () => {
  it("looks no sooner than the retry-after of a secondary limit, for every watch on the sign-in", async () => {
    const h = await setup();
    h.rule();
    h.rule({ fields: "number" });
    await h.tick();
    expect(h.reads).toHaveLength(2);
    h.github.answer = { status: 403, body: SECONDARY_LIMIT, headers: { "retry-after": "180" } };
    await h.tick();
    const limited = h.at();
    expect(h.reads).toHaveLength(4);
    h.github.answer = { status: 200, body: BEFORE };
    await h.tick(2);
    expect(h.reads).toHaveLength(4);
    await h.tick();
    expect(h.reads.slice(4)).toEqual([limited + 3 * MINUTE, limited + 3 * MINUTE]);
  });

  it("looks no sooner than a retry-after given as a date", async () => {
    const h = await setup();
    h.rule();
    await h.tick();
    const limited = h.at() + MINUTE;
    h.github.answer = {
      status: 403,
      body: SECONDARY_LIMIT,
      // GitHubForge reads a dated retry-after against the real clock, so the
      // date is three minutes on from it; the hold counts from the test's clock.
      headers: { "retry-after": new Date(Date.now() + 3 * MINUTE).toUTCString() },
    };
    await h.tick();
    const reads = h.reads.length;
    h.github.answer = { status: 200, body: BEFORE };
    await h.tick(2);
    expect(h.reads).toHaveLength(reads);
    await h.tick();
    expect(h.reads.slice(reads)).toEqual([limited + 3 * MINUTE]);
  });

  it("looks no sooner than the x-poll-interval GitHub asks for", async () => {
    const h = await setup();
    h.github.answer = { status: 200, body: BEFORE, headers: { "x-poll-interval": "300" } };
    h.rule();
    h.rule({ fields: "number" });
    await h.tick();
    const asked = h.at();
    expect(h.reads).toEqual([asked, asked]);
    await h.tick(4);
    expect(h.reads).toHaveLength(2);
    await h.tick();
    expect(h.reads.slice(2)).toEqual([asked + 5 * MINUTE, asked + 5 * MINUTE]);
  });

  it("doubles its wait once when several watches meet the same limit together", async () => {
    const h = await setup();
    for (const fields of ["number", "title", "state", "created_at", "html_url"]) h.rule({ fields });
    await h.tick();
    h.github.answer = { status: 429, body: SECONDARY_LIMIT };
    await h.tick();
    const limited = h.at();
    expect(h.reads.filter((at) => at === limited)).toHaveLength(5);
    // Limited again on the look a minute later, all five wait two minutes, not 2^5.
    await h.tick();
    expect(h.reads.filter((at) => at === limited + MINUTE)).toHaveLength(5);
    h.github.answer = { status: 200, body: BEFORE };
    await h.tick(2);
    expect(h.reads.filter((at) => at > limited + MINUTE)).toEqual(
      Array.from({ length: 5 }, () => limited + 3 * MINUTE),
    );
  });

  it("waits until the reset of a spent allowance", async () => {
    const h = await setup();
    h.rule();
    await h.tick();
    h.github.remaining = 0;
    h.github.answer = { status: 403, body: SPENT };
    await h.tick();
    const reads = h.reads.length;
    h.github.remaining = 5000;
    h.github.answer = { status: 200, body: BEFORE };
    // The reset is 11:00; it is 10:02 now.
    await h.tick(57);
    expect(h.reads).toHaveLength(reads);
    await h.tick();
    expect(h.reads).toHaveLength(reads + 1);
    expect(h.reads.at(-1)).toBe(Date.parse("2026-12-20T11:00:00Z"));
  });

  it("waits a minute, then two, when GitHub names no time", async () => {
    const h = await setup();
    h.rule();
    await h.tick();
    h.github.answer = { status: 403, body: SECONDARY_LIMIT };
    const first = h.reads.length;
    const placed = h.reads[first - 1] as number;
    await h.tick(5);
    // Limited on the look a minute after its place, it waits a minute, then two, before looking again.
    expect(h.reads.slice(first).map((at) => (at - placed) / MINUTE)).toEqual([1, 2, 4]);
  });

  it("looks every 15 minutes with under a fifth of the hour's calls left, until the reset", async () => {
    const h = await setup();
    h.rule();
    await h.tick();
    h.github.remaining = 900;
    await h.tick();
    const slowed = h.reads.length;
    await h.tick(14);
    expect(h.reads).toHaveLength(slowed);
    await h.tick();
    expect(h.reads).toHaveLength(slowed + 1);
    h.github.remaining = 5000;
    // The reset at 11:00 ends the slow looks.
    await h.tick(60);
    const after = h.reads.filter((at) => at > Date.parse("2026-12-20T11:00:00Z"));
    expect(after.length).toBeGreaterThan(10);
  });

  it("keeps at most 5 looks going at once on one sign-in", async () => {
    const h = await setup();
    for (const fields of [
      "number",
      "title",
      "state",
      "created_at",
      "html_url",
      "number,state",
      "title,state",
    ])
      h.rule({ fields });
    let release = () => {};
    h.github.held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const reached = new Promise<void>((resolve) => {
      h.github.onRead = () => {
        if (h.reads.length === 5) resolve();
      };
    });
    const settled = h.tick();
    await reached;
    release();
    await settled;
    expect(h.reads).toHaveLength(5);
    expect(h.mostGoing()).toBe(5);
    h.github.held = undefined;
    // The two turned away look on the next tick, ahead of those that looked.
    await h.tick();
    expect(h.reads).toHaveLength(10);
    expect(h.store.list().every((record) => h.scheduler.lookingFails(record) === undefined)).toBe(
      true,
    );
  });
});

describe("Preview of a watch in Settings", () => {
  const preview = (h: Awaited<ReturnType<typeof setup>>, fields: string) =>
    automationHandlers({ integrations: h.integrations } as unknown as CoreServices, () => {})[
      "inf:automation:watch-preview"
    ]({
      kind: "event",
      integration: "GitHub",
      event: "answer_changed",
      filter: { path: `${PATH}${QUERY}`, fields },
    });

  it("makes the read once and shows its first lines, unfenced", async () => {
    const h = await setup();
    expect(await preview(h, "number,title")).toEqual({
      lines: [
        '{"number":12012,"title":"Add my first fork contribution"}',
        '{"number":12011,"title":"Add personal README for contribution practice"}',
        '{"number":12005,"title":"Added fork practice file"}',
      ],
      total: 3,
    });
    expect(h.reads).toHaveLength(1);
    expect(h.store.list()).toEqual([]);
  });

  it("refuses a read that is off, and reads nothing", async () => {
    const h = await setup();
    h.integrations.configure("github", { actions: { read: false } });
    await expect(preview(h, "number")).rejects.toThrow(/action read is off/);
    expect(h.reads).toHaveLength(0);
  });
});

describe("a watch reads only what the person allows", () => {
  it("is a draft when the first mate saves a read that asks, and looks once the captain turns it on", async () => {
    const h = await setup();
    h.integrations.setRule("github", "read", false);
    const saved = h.rule({}, { captainRequested: true });
    expect(saved.state).toBe("draft");
    await h.tick(3);
    expect(h.reads).toHaveLength(0);
    h.scheduler.update(saved.id, {}, { enable: true });
    await h.tick();
    expect(h.reads).toHaveLength(1);
  });

  it("stops looking at a first mate's watch once its read asks, until the captain saves it", async () => {
    const h = await setup();
    h.integrations.setRule("github", "read", true);
    const saved = h.rule({}, { captainRequested: true });
    expect(saved.state).toBe("enabled");
    await h.tick();
    expect(h.reads).toHaveLength(1);
    h.integrations.setRule("github", "read", false);
    await h.tick(3);
    expect(h.reads).toHaveLength(1);
    // A From now on tick on a card saves the rule without showing its read.
    h.scheduler.update(saved.id, { standingStarts: { "offer-1": "start" } }, {});
    await h.tick(3);
    expect(h.reads).toHaveLength(1);
    h.scheduler.update(saved.id, { spec: saved.spec }, {});
    await h.tick();
    expect(h.reads).toHaveLength(2);
  });

  it("refuses a watch on a read that is off, and never looks", async () => {
    const h = await setup();
    const saved = h.rule();
    h.integrations.configure("github", { actions: { read: false } });
    expect(() => h.rule({ fields: "number" })).toThrow(/action read is off/);
    await h.tick(3);
    expect(h.reads).toHaveLength(0);
    expect(h.store.get(saved.id)?.state).toBe("enabled");
  });
});
