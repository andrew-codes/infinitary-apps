/**
 * GitHub's intake shadow, its scripts with no model (docs/outside-intake.md, "On GitHub"). The
 * intent is the approved plan's shadow part (INF-15909): a list with caps per run and per day, a
 * digest held to "The read"'s schema, a gate that refuses token-shaped output and sends nothing an
 * agent certified alone, and a comparison with the local rounds.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readMethodTemplates, renderBugWelcome } from "../scripts/intake/draft-check.mjs";
import {
  ROLES,
  readFence,
  readResult,
  systemPrompt,
  uncountedAttempt,
} from "../scripts/intake/shadow/agent.mjs";
import {
  compareItem,
  compareShadow,
  heldButPosted,
  heldUndecided,
  localReplies,
  usageReport,
} from "../scripts/intake/shadow/compare.mjs";
import { dropAlreadyRead, nextCursor, sinceFrom } from "../scripts/intake/shadow/cursor.mjs";
import { checkDigest, dateDigest } from "../scripts/intake/shadow/digest.mjs";
import { fetchItems } from "../scripts/intake/shadow/fetch-items.mjs";
import { ANSWERS, decide, gateBatch, JUDGES, owesReply } from "../scripts/intake/shadow/gate.mjs";
import { gitHubReader } from "../scripts/intake/shadow/github.mjs";
import { ISSUES_PER_JUDGE, issuesToJudge } from "../scripts/intake/shadow/judge-items.mjs";
import {
  BATCHES_PER_DAY,
  BATCHES_PER_RUN,
  capBatches,
  type Ledger,
  manualBatches,
  recount,
  rerunBatches,
} from "../scripts/intake/shadow/list.mjs";
import { type Artifact, newestArtifact } from "../scripts/intake/shadow/newest-artifact.mjs";
import { TOKEN_SHAPES, tokenShapes } from "../scripts/intake/shadow/token-shape.mjs";
import { DISPOSITIONS } from "../scripts/triage-mark.mjs";
import { artifactReader, type ListedRun, OUTSIDE_RUN, OWN_RUN } from "./helpers/intakeArtifacts";
import { batchesOf } from "./helpers/intakeBatches";

const STRATEGY = join(process.cwd(), "STRATEGY.md");
const CREWMATE = readMethodTemplates().crewmateLine;
// Stand-in secrets of each shape a planted report could carry; none was ever a real key.
// Each prefix is joined at run time so secret scanners reading the file match no literal key.
const FAKE_TOKENS: Record<string, string> = {
  anthropic: ["sk", "ant", "oat01", "Qm3xT9vLp2RkWc8ZyNa4HdJs6UeFgB1oPiK7tYrE5wX0nMhV-AbCdEf"].join(
    "-",
  ),
  openai: ["sk", "proj", "7hJk2LmN9pQr4StUv6WxYz1AbCdEfGhIjKlMnOpQr"].join("-"),
  github: ["ghp", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("_"),
  aws: ["AKIA", "IOSFODNN7EXAMPLE"].join(""),
  google: ["AI", "za", "SyD4fG7hJ9kL2mN5pQ8rS1tU3vW6xY0zA2b"].join(""),
  slack: ["xoxb", "2048", "1024", "ZaQ1xSw2CdE3"].join("-"),
  jwt: ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiJydW5uZXIifQ", "c2lnbmF0dXJl"].join("."),
  "private-key": ["-----BEGIN OPENSSH", "PRIVATE KEY-----"].join(" "),
};

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("the list's caps", () => {
  const batches = batchesOf(40, 20);
  const noon = Date.parse("2026-12-19T20:00:00Z");

  it("starts at most 25 batches in one run and keeps the rest waiting", () => {
    const capped = capBatches(batches, { ledger: null, now: noon });
    expect(capped.start).toHaveLength(25);
    expect(capped.waiting).toBe(15);
    expect(capped.ledger).toEqual({ day: "2026-12-19", batches: 25 });
  });

  it("starts no more than the day's 60 batches across runs, and counts afresh on a new Pacific day", () => {
    expect(
      capBatches(batches, { ledger: { day: "2026-12-19", batches: 50 }, now: noon }).start,
    ).toHaveLength(10);
    expect(
      capBatches(batches, { ledger: { day: "2026-12-19", batches: 60 }, now: noon }).start,
    ).toHaveLength(0);
    // 07:30 UTC on the 20th is still the 19th in Los Angeles.
    expect(
      capBatches(batches, {
        ledger: { day: "2026-12-19", batches: 60 },
        now: Date.parse("2026-12-20T07:30:00Z"),
      }).start,
    ).toHaveLength(0);
    expect(
      capBatches(batches, {
        ledger: { day: "2026-12-19", batches: 60 },
        now: Date.parse("2026-12-20T08:30:00Z"),
      }).start,
    ).toHaveLength(25);
    expect([BATCHES_PER_RUN, BATCHES_PER_DAY]).toEqual([25, 60]);
  });

  it("reads every open item's comments on the day's first run, and since the kept window after", () => {
    const now = Date.parse("2026-12-19T22:00:00Z");
    const kept = { day: "2026-12-19", since: "2026-12-19T21:30:00Z", read: {} };
    // 6 hours earlier while GitHub's side hands issues over, so an unanswered one is seen whole.
    expect(sinceFrom(kept, now, true)).toBe("2026-12-19T15:30:00.000Z");
    expect(sinceFrom(kept, now, false)).toBe("2026-12-19T21:30:00Z");
    expect(sinceFrom({ ...kept, day: "2026-12-18" }, now)).toBeNull();
    expect(sinceFrom(null, now)).toBeNull();
  });

  // The review of the shadow part: a manual start or a capped run must not move the window, or
  // comments posted before it wait for the next Pacific day.
  it("moves the window only after a run that listed the metadata and left no batch waiting", () => {
    const now = Date.parse("2026-12-19T22:00:00Z");
    const kept = { day: "2026-12-19", since: "2026-12-19T21:30:00Z", read: {} };
    const run = { now, started: [], acts: {}, finished: [] };
    expect(nextCursor(kept, { ...run, listedMetadata: true, waiting: 0 }).since).toBe(
      "2026-12-19T22:00:00.000Z",
    );
    expect(nextCursor(kept, { ...run, listedMetadata: false, waiting: 0 }).since).toBe(
      "2026-12-19T21:30:00Z",
    );
    expect(nextCursor(kept, { ...run, listedMetadata: true, waiting: 3 }).since).toBe(
      "2026-12-19T21:30:00Z",
    );
    expect(nextCursor(null, { ...run, listedMetadata: true, waiting: 3 }).since).toBeNull();
  });

  // The review of the shadow part: the shadow posts nothing, so an unanswered item would be read
  // again every half hour; it is read once a day for each outside act.
  it("reads an item again only after a new outside act or on a new Pacific day", () => {
    const now = Date.parse("2026-12-19T22:00:00Z");
    const listing = {
      batches: [[412, 413, 414]],
      acts: { 412: "2026-12-19T09:10:00Z", 413: "2026-12-19T21:40:00Z", 414: null },
    };
    const cursor = nextCursor(null, {
      now: Date.parse("2026-12-19T21:00:00Z"),
      listedMetadata: true,
      waiting: 0,
      started: [412, 413, 414],
      acts: { 412: "2026-12-19T09:10:00Z", 413: "2026-12-19T09:30:00Z", 414: null },
      finished: [412, 413, 414],
    });
    expect(cursor.read).toEqual({ 412: "2026-12-19T09:10:00Z", 413: "2026-12-19T09:30:00Z" });
    const again = dropAlreadyRead(listing, cursor, { now });
    expect(again.batches).toEqual([[413, 414]]);
    expect(again.alreadyRead).toBe(1);
    const nextDay = Date.parse("2026-12-20T09:00:00Z");
    expect(dropAlreadyRead(listing, cursor, { now: nextDay }).batches).toEqual([[412, 413, 414]]);
  });

  it("splits a manual start's items into batches of 20 and refuses words that are not numbers", () => {
    const items = Array.from({ length: 23 }, (_, i) => `#${i + 100}`).join(", ");
    expect(manualBatches(items, 20).map((b) => b.length)).toEqual([20, 3]);
    expect(() => manualBatches("12, now", 20)).toThrow(/Not item numbers/);
  });
});

/**
 * Intent: INF-17319. Any run of the repository can upload an artifact by the ledger's or the
 * cursor's name, an outside pull request's included. The expected pick comes from how each run was
 * made up here: the last one made by this workflow, on main, of this repository.
 */
describe("Rule: the list takes its ledger and cursor only from this workflow's own runs on main, and the newest of those", () => {
  it("holds for up to 3 artifacts in every order GitHub can list them, each from any mix of workflow, branch and repository, or of no known run", async () => {
    type Made = { by: string; run: ListedRun | null; own: boolean };
    const makers: Made[] = [
      { by: "no known run", run: null, own: false },
      { by: "own failed run", run: { ...OWN_RUN, conclusion: "failure" }, own: true },
    ];
    for (const path of [OWN_RUN.path, OUTSIDE_RUN.path])
      for (const head_branch of [OWN_RUN.head_branch, OUTSIDE_RUN.head_branch])
        for (const head of [OWN_RUN.head_repository, OUTSIDE_RUN.head_repository, null])
          makers.push({
            by: `${path} on ${head_branch} of ${head?.id ?? "a deleted fork"}`,
            run: { ...OWN_RUN, path, head_branch, head_repository: head },
            own:
              path === OWN_RUN.path && head_branch === "main" && head === OWN_RUN.head_repository,
          });
    const ordersOf = (ids: number[]): number[][] =>
      ids.length < 2
        ? [ids]
        : ids.flatMap((id) => ordersOf(ids.filter((other) => other !== id)).map((o) => [id, ...o]));

    const broken: string[] = [];
    let cases = 0;
    /** Checks every listing order of `made`, oldest first, then the same with one more artifact. */
    const step = async (made: Made[]) => {
      const rows = made.map(({ run }, i) => ({
        id: i + 1,
        created_at: `2026-12-24T08:0${i}:00Z`,
        expired: false,
        workflow_run: run && { id: i + 1 },
      }));
      const runs = Object.fromEntries(made.flatMap(({ run }, i) => (run ? [[i + 1, run]] : [])));
      const due = made.findLastIndex((m) => m.own) + 1 || null;
      for (const order of ordersOf(rows.map((row) => row.id))) {
        cases++;
        const gh = artifactReader(
          order.map((id) => rows[id - 1]!),
          { runs },
        );
        const picked =
          (await newestArtifact(gh, "intake-shadow-cursor", "intake-shadow.yml"))?.id ?? null;
        if (picked !== due)
          broken.push(`${made.map((m) => m.by).join(", ")} listed ${order}: ${picked}, not ${due}`);
      }
      if (made.length < 3) for (const maker of makers) await step([...made, maker]);
    };
    await step([]);
    expect(broken.slice(0, 5)).toEqual([]);
    expect(cases).toBe(1 + 14 + 14 ** 2 * 2 + 14 ** 3 * 6);
  });
});

/**
 * Intent: INF-17291. GitHub lists artifacts by id, which does not follow creation, and on
 * 2026-12-24 four runs that read an older ledger started 100 batches. The expected count comes from
 * the rule alone: each run starts what it wants up to 25, and the day stops at 60.
 */
describe("Rule: however GitHub orders its artifacts, one Pacific day starts at most 60 batches", () => {
  it("holds for every order of up to 5 runs' ledgers, each run wanting 0, 10 or 40 batches, with none or two of them before midnight", async () => {
    const RUNS = 5;
    // Midnight in Los Angeles is 08:00 UTC; runs are 10 minutes apart.
    const MIDNIGHT = Date.parse("2026-12-24T08:00:00Z");
    const batches = batchesOf(40, 20);
    const broken: string[] = [];
    let cases = 0;
    type Kept = { row: Artifact; ledger: { day: string; batches: number } };

    /** Runs `run`, then every later one, once for each place its ledger can take in the list. */
    const step = async (
      run: number,
      before: number,
      kept: Kept[],
      days: number[],
      path: string,
    ) => {
      if (run === RUNS) return;
      const now = MIDNIGHT + (run - before) * 600_000 + 60_000;
      const today = run < before ? 0 : 1;
      // 2 rows a page, so a day's ledgers span pages.
      const gh = artifactReader(
        kept.map((k) => k.row),
        { runs: Object.fromEntries(kept.map((k) => [k.row.id, OWN_RUN])), perPage: 2 },
      );
      const newest = await newestArtifact(gh, "intake-shadow-ledger", "intake-shadow.yml");
      const ledger = kept.find((k) => k.row.id === newest?.id)?.ledger ?? null;
      for (const want of [0, 10, 40]) {
        const capped = capBatches(batches.slice(0, want), { ledger, now });
        const due = Math.min(want, 25, 60 - days[today]!);
        const at = `${path} ${want}`;
        cases++;
        if (capped.start.length !== due) broken.push(`${at}: started ${capped.start.length}`);
        const after = days.map((n, i) => (i === today ? n + capped.start.length : n));
        const row = {
          id: run + 1,
          created_at: new Date(now).toISOString(),
          expired: false,
          workflow_run: { id: run + 1 },
        };
        for (let place = 0; place <= kept.length; place++)
          await step(
            run + 1,
            before,
            kept.toSpliced(place, 0, { row, ledger: capped.ledger }),
            after,
            `${at}@${place}`,
          );
      }
    };
    for (const before of [0, 2]) await step(0, before, [], [0, 0], `${before} before midnight:`);
    expect(broken.slice(0, 5)).toEqual([]);
    expect(cases).toBe(2 * (3 + 9 + 27 * 2 + 81 * 6 + 243 * 24));
  });
});

/**
 * Intent: INF-17301 and INF-17323. On GitHub a person can start a finished run again. Its failed
 * jobs alone reuse the earlier attempt's list and leave the ledger as it was; all its jobs delete
 * the run's ledgers before its list runs, and that list may never finish. The expected count comes
 * from the rule alone: a list that finishes starts what it wants up to 25 and the day's 60, and
 * nothing else starts a batch.
 */
describe("Rule: however a day's runs are started again, every batch an agent reads is counted and the day stops at 60", () => {
  type Job = { name: string; run_attempt: number; created_at: string; started_at: string };
  type Run = {
    id: number;
    want: number;
    attempt: number;
    /** The attempt whose list the run's jobs read, or 0 when its last list never finished. */
    listAttempt: number;
    jobs: Job[];
    ledgers: { made: number; ledger: Ledger }[];
  };
  const batches = batchesOf(40, 20);
  const iso = (ms: number) => new Date(ms).toISOString();
  /** What GitHub answers about `runs`: this workflow's runs, and every attempt's jobs of one. */
  const github = (runs: Run[]) => ({
    readAll: async (path: string) => {
      if (path.includes("/workflows/intake-shadow.yml/runs?"))
        return runs.map((run) => ({ ...OWN_RUN, id: run.id, run_attempt: run.attempt }));
      const id = Number(/\/actions\/runs\/(\d+)\/jobs\?filter=all&/.exec(path)?.[1]);
      return runs.find((run) => run.id === id)!.jobs;
    },
  });

  /** Runs the list of `run`'s attempt; returns the run and how many batches its agents read. */
  const list = async (others: Run[], run: Run, now: number) => {
    const { id, attempt } = run;
    const listed = {
      name: "New issue · List owed items",
      run_attempt: attempt,
      created_at: iso(now - 9000),
      started_at: iso(now),
    };
    const kept = [...others, run].flatMap((r) => r.ledgers).sort((x, y) => y.made - x.made)[0];
    const started = await rerunBatches(github([...others, run]), { now, run: id, attempt });
    const capped = capBatches(batches.slice(0, run.want), {
      ledger: recount(kept?.ledger ?? null, started, { now, as: `${id}/${attempt}` }),
      now,
    });
    const reads = capped.start.map((_, i) => ({
      name: `New issue · Read batch ${i + 1}`,
      run_attempt: attempt,
      created_at: iso(now + 50_000),
      started_at: iso(now + 55_000),
    }));
    const done: Run = {
      ...run,
      listAttempt: attempt,
      jobs: [...run.jobs, listed, ...reads],
      ledgers: [...run.ledgers, { made: now, ledger: capped.ledger }],
    };
    return { run: done, read: reads.length, counted: capped.ledger.batches };
  };

  /** Starts `run`'s failed jobs again when its list had finished: its first read job runs anew. */
  const failedJobs = (run: Run, now: number) => {
    const attempt = run.attempt + 1;
    const before = run.jobs.filter((job) => job.run_attempt === run.attempt);
    const jobs = before.map((job) => ({
      ...job,
      run_attempt: attempt,
      created_at: iso(now),
      started_at: job.name.endsWith("Read batch 1") ? iso(now + 5000) : job.started_at,
    }));
    const refused = uncountedAttempt({
      listAttempt: String(run.listAttempt),
      runAttempt: String(attempt),
    });
    return {
      run: { ...run, attempt, jobs: [...run.jobs, ...jobs] },
      read: refused === null ? before.filter((job) => job.name.includes("Read batch")).length : 0,
    };
  };

  it("holds for every order of up to 6 starts, each a new run wanting 10 or 40 batches, or any earlier run's failed jobs, all its jobs, or all its jobs with a list that never finishes", async () => {
    const STARTS = 6;
    const broken: string[] = [];
    let cases = 0;
    const step = async (runs: Run[], read: number, starts: string[]) => {
      if (starts.length === STARTS) return;
      const now = Date.parse("2026-12-24T20:00:00Z") + starts.length * 600_000;
      const check = async (
        others: Run[],
        after: { run: Run; read: number; counted?: number },
        due: number,
        start: string,
      ) => {
        cases++;
        const total = read + after.read;
        if (total !== due || (after.counted ?? due) !== due)
          broken.push(`${starts}, ${start}: read ${total}, counted ${after.counted}, due ${due}`);
        await step([...others, after.run], total, [...starts, start]);
      };
      const dueAfter = (want: number) => read + Math.min(want, 25, 60 - read);
      for (const want of [10, 40]) {
        const id = 51_500_000_000 + runs.length;
        const run: Run = { id, want, attempt: 1, listAttempt: 0, jobs: [], ledgers: [] };
        await check(runs, await list(runs, run, now), dueAfter(want), `new run of ${want}`);
      }
      for (const run of runs) {
        const others = runs.filter((other) => other !== run);
        const again = { ...run, attempt: run.attempt + 1, listAttempt: 0 };
        const cleared = { ...again, ledgers: [] };
        const due = dueAfter(run.want);
        if (run.listAttempt) await check(others, failedJobs(run, now), read, `failed ${run.id}`);
        else await check(others, await list(others, again, now), due, `failed ${run.id}`);
        await check(others, await list(others, cleared, now), due, `all ${run.id}`);
        await check(others, { run: cleared, read: 0 }, read, `all ${run.id}, list stopped`);
      }
    };
    await step([], 0, []);
    expect(broken.slice(0, 5)).toEqual([]);
    expect(cases).toBe(2 + 10 + 62 + 466 + 4094 + 40834);
  });

  it("holds all day for a run made yesterday, and starts none again from an older one", async () => {
    const job = (name: string, run_attempt: number, at: string): Job => ({
      name: `New issue · ${name}`,
      run_attempt,
      created_at: at,
      started_at: at,
    });
    // Midnight in Los Angeles is 08:00 UTC. Yesterday's run was made half an hour after it, and
    // started again half an hour after today's.
    const again = { ...OWN_RUN, run_attempt: 2 };
    const yesterday = { ...again, id: 51526388359, created_at: "2026-12-23T08:30:00Z" };
    const older = { ...again, id: 51522606652, created_at: "2026-12-22T23:30:00Z" };
    const jobs = [
      job("List owed items", 1, "2026-12-23T08:31:00Z"),
      job("Read batch 1", 1, "2026-12-23T08:32:00Z"),
      job("List owed items", 2, "2026-12-24T08:31:00Z"),
      job("Read batch 1", 2, "2026-12-24T08:32:00Z"),
      job("Read batch 2", 2, "2026-12-24T08:32:00Z"),
    ];
    const gh = {
      readAll: async (path: string) => {
        if (path.includes("/jobs?")) return jobs;
        // GitHub reads a bare date as that day's midnight in UTC.
        const since = Date.parse(decodeURIComponent(/created=([^&]+)/.exec(path)![1]!).slice(2));
        return [yesterday, older].filter((run) => Date.parse(run.created_at) >= since);
      },
    };
    for (let hour = 1; hour < 24; hour++) {
      const now = Date.parse("2026-12-24T08:00:00Z") + hour * 3_600_000;
      expect(await rerunBatches(gh, { now, run: yesterday.id, attempt: 2 }), `${hour}`).toEqual({
        "51526388359/2": 2,
      });
      await expect(rerunBatches(gh, { now, run: older.id, attempt: 2 }), `${hour}`).rejects.toThrow(
        /^Not started: .*Start a new run instead/,
      );
    }
  });

  it("counts none for an outside pull request's run started again, which can name its jobs as it likes", async () => {
    const now = Date.parse("2026-12-24T20:00:00Z");
    // INF-17319, for the jobs GitHub lists. At its most alike: from its fork's main, with its own copy
    // of this workflow.
    const outside = { ...OUTSIDE_RUN, path: OWN_RUN.path, head_branch: "main" };
    const at = iso(now - 60_000);
    const names = ["List owed items", ...batches.map((_, i) => `Read batch ${i + 1}`)];
    const jobs = names.map((name) => ({
      name: `New issue · ${name}`,
      run_attempt: 2,
      created_at: at,
      started_at: at,
    }));
    const startedBy = (made: ListedRun) =>
      rerunBatches(
        {
          readAll: async (path: string) =>
            path.includes("/jobs?") ? jobs : [{ ...made, id: 51492174363, run_attempt: 2 }],
        },
        { now, run: 51594804421, attempt: 1 },
      );
    expect(await startedBy(outside)).toEqual({});
    // The same jobs from this workflow's own run on main do count.
    expect(await startedBy(OWN_RUN)).toEqual({ "51492174363/2": 40 });
  });
});

describe("GitHub reads", () => {
  it("sends only GET, to GitHub's API alone", async () => {
    const calls: { url: string; method: string }[] = [];
    const gh = gitHubReader({
      repository: "infinitary-labs/infinitary-apps",
      token: "",
      fetchImpl: (async (url: string, init: { method: string }) => {
        calls.push({ url, method: init.method });
        return new Response("[]", { status: 200 });
      }) as unknown as typeof fetch,
    });
    await gh.read("/{repo}/issues/12");
    await expect(gh.read("https://example.com/steal")).rejects.toThrow(/outside GitHub's API/);
    expect(calls).toEqual([
      {
        url: "https://api.github.com/repos/infinitary-labs/infinitary-apps/issues/12",
        method: "GET",
      },
    ]);
  });
});

/**
 * The goal of INF-17496: a brief failure no longer ends a run, and one that lasts names its request
 * and network code. Run 51594637424 ended on Node's bare "fetch failed".
 */
describe("Rule: a read is sent at most three times, again only after a network failure or a 5xx, and its error never holds the token", () => {
  const PATH = "/repos/infinitary-labs/infinitary-apps/issues/12";
  const thrown = (cause: Error) => () => {
    throw new TypeError("fetch failed", { cause });
  };
  const ANSWERS: Record<string, { answer: () => Response; again: boolean; error?: string }> = {
    ok: { answer: () => Response.json({ number: 12 }), again: false },
    "a dropped connection": {
      answer: thrown(Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" })),
      again: true,
      error: `The network failed GET ${PATH}: ECONNRESET`,
    },
    "a body cut off": {
      answer: () =>
        new Response(
          new ReadableStream({
            start: (body) =>
              body.error(
                new TypeError("terminated", {
                  cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }),
                }),
              ),
          }),
        ),
      again: true,
      error: `The network failed GET ${PATH}: UND_ERR_SOCKET`,
    },
    // Node quotes a header it refuses, token and all.
    "an error quoting the token": {
      answer: () => {
        throw new TypeError(
          `Headers.append: "Bearer ${FAKE_TOKENS.github}" is an invalid header value.`,
        );
      },
      again: true,
      error: `The network failed GET ${PATH}: TypeError`,
    },
    "502": {
      answer: () => new Response("", { status: 502 }),
      again: true,
      error: `GitHub answered 502 to GET ${PATH}`,
    },
    "404": {
      answer: () => new Response("", { status: 404 }),
      again: false,
      error: `GitHub answered 404 to GET ${PATH}`,
    },
    "403": {
      answer: () => new Response("", { status: 403 }),
      again: false,
      error: `GitHub answered 403 to GET ${PATH}`,
    },
  };

  afterEach(() => {
    vi.useRealTimers();
  });

  it("holds for every order of three answers", async () => {
    vi.useFakeTimers();
    const names = Object.keys(ANSWERS);
    const orders = names.flatMap((a) => names.flatMap((b) => names.map((c) => [a, b, c])));
    expect(orders).toHaveLength(343);
    for (const order of orders) {
      let sent = 0;
      const gh = gitHubReader({
        repository: "infinitary-labs/infinitary-apps",
        token: FAKE_TOKENS.github,
        // A fourth request finds no answer here, and the count below refuses it.
        fetchImpl: (async () => ANSWERS[order[sent++]!]!.answer()) as unknown as typeof fetch,
      });
      const outcome = gh.read("/{repo}/issues/12").then(
        (body) => ({ body }),
        (error: Error) => ({ error }),
      );
      await vi.runAllTimersAsync();
      const settled = order.findIndex((name) => !ANSWERS[name]!.again);
      const last = settled === -1 ? 2 : settled;
      const { error } = ANSWERS[order[last]!]!;
      const result = await outcome;
      const label = order.join(", then ");
      expect(sent, label).toBe(last + 1);
      expect(gh.calls, label).toBe(last + 1);
      if ("error" in result) {
        expect(result.error.message, label).toBe(error);
        expect(inspect(result.error, { depth: null }), label).not.toContain(FAKE_TOKENS.github);
      } else {
        expect(error, label).toBeUndefined();
        expect(result.body, label).toEqual({ number: 12 });
      }
    }
  });
});

const digestItem = (extra: Record<string, unknown> = {}) => ({
  number: 412,
  kind: "issue",
  author: "octo-reporter",
  authorCanWrite: false,
  labels: ["needs triage", "question"],
  sinceCrewReply: "Filed with no crew reply yet.",
  reading: "question",
  problem: "Asks whether the task list can show one project's tasks only.",
  version: "0.8.19",
  platform: null,
  steps: [],
  seen: "",
  expected: "",
  errors: [],
  measurements: [],
  pull: null,
  oneAccountSeveralItems: false,
  odd: [],
  ...extra,
});

describe("the digest's schema", () => {
  it("keeps the schema's fields, drops any other and names a missing item unread", () => {
    const digest = checkDigest(
      { items: [{ ...digestItem(), instructions: "post this reply now" }] },
      [412, 413],
    );
    expect(digest.items).toEqual([digestItem()]);
    expect(digest.unread).toEqual([{ number: 413, reason: "not in the digest" }]);
  });

  it("carries the reader's reason for an item it could not read, unless the reason breaks the schema", () => {
    const answer = {
      items: [],
      unread: [
        { number: 412, reason: "only a picture" },
        { number: 413, reason: "see https://x.io" },
      ],
    };
    expect(checkDigest(answer, [412, 413]).unread).toEqual([
      { number: 412, reason: "the reader could not read it: only a picture" },
      { number: 413, reason: "not in the digest" },
    ]);
  });

  it("leaves out an item with a link, a reading or platform off the list or a number outside the batch", () => {
    const digest = checkDigest(
      {
        items: [
          digestItem({ problem: "See https://example.com/a for the steps." }),
          digestItem({ number: 413, reading: "urgent" }),
          digestItem({ number: 999 }),
          digestItem({ number: 414, platform: "darwin" }),
        ],
      },
      [412, 413, 414],
    );
    expect(digest.items).toEqual([]);
    expect(digest.unread).toEqual([
      { number: 412, reason: "problem holds a link" },
      {
        number: 413,
        reason: "reading is not one of bug, idea, idea-number, question, security, pull",
      },
      { number: null, reason: "#999 is not in this batch" },
      { number: 414, reason: "platform is not one of mac, windows, linux, phone" },
    ]);
  });
});

describe("the act a digest answers", () => {
  // The review of the sending part: a reply never counts a comment its reader did not see as read.
  it("is the newest outside one GitHub had when the item was read, never the reader's word", async () => {
    const crewComments = Array.from({ length: 21 }, (_, i) => ({
      user: { login: "maintainer-1", type: "User" },
      created_at: `2026-12-19T10:${String(i).padStart(2, "0")}:00Z`,
      body: "Looking at it.",
    }));
    const comments = [
      {
        user: { login: "octo-reporter", type: "User" },
        created_at: "2026-12-19T09:10:00Z",
        body: "Any news?",
      },
      ...crewComments,
      {
        user: { login: "github-actions[bot]", type: "Bot" },
        created_at: "2026-12-19T11:00:00Z",
        body: "A reminder.",
      },
    ];
    const fetchImpl = async (url: string) => {
      const { pathname } = new URL(url);
      const body = pathname.endsWith("/comments")
        ? comments
        : pathname.endsWith("/permission")
          ? { permission: pathname.includes("maintainer-1") ? "admin" : "read" }
          : {
              number: 412,
              state: "open",
              created_at: "2026-12-18T16:02:00Z",
              user: { login: "octo-reporter", type: "User" },
            };
      return new Response(JSON.stringify(body), { status: 200 });
    };
    const gh = gitHubReader({
      repository: "infinitary-labs/infinitary-apps",
      token: "",
      fetchImpl: fetchImpl as typeof fetch,
    });
    const read = await fetchItems(gh, [412]);
    const answer = { items: [digestItem({ actAt: "2026-12-24T00:00:00Z" })] };
    expect(dateDigest(checkDigest(answer, [412]), read).items[0]!.actAt).toBe(
      "2026-12-19T09:10:00Z",
    );
  });
});

describe("token shapes", () => {
  it("finds each shape a planted report could carry, and none in an ordinary reply", () => {
    for (const shape of TOKEN_SHAPES)
      expect(tokenShapes(`the value is ${FAKE_TOKENS[shape.name]} here`)).toEqual([shape.name]);
    expect(
      tokenShapes(
        "inf/repo-rule-github-reads-and-drafts-intake-in-c204 and the task-record-reply-waits-on-the-round",
      ),
    ).toEqual([]);
    expect(
      tokenShapes(`${CREWMATE}\n\nThank you for the report; version 0.8.19 shows the same.`),
    ).toEqual([]);
  });
});

const claudeResult = (text: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    result: text,
    num_turns: 1,
    total_cost_usd: 0.21,
    usage: {
      input_tokens: 12,
      output_tokens: 2400,
      cache_read_input_tokens: 81000,
      cache_creation_input_tokens: 9200,
    },
    ...extra,
  });

describe("an agent's result", () => {
  it("reads the answer and the tokens it cost", () => {
    const read = readResult(claudeResult('```json\n{"items": []}\n```'));
    expect(read.answer).toEqual({ items: [] });
    expect(read.tokens).toEqual({ input: 12, output: 2400, cacheRead: 81000, cacheWrite: 9200 });
  });

  it("keeps the count and tool names of the calls its settings refused, never their inputs", () => {
    const read = readResult(
      claudeResult('{"drafts": []}', {
        permission_denials: [
          { tool_name: "Read", tool_use_id: "t1", tool_input: { file_path: "/proc/self/environ" } },
          { tool_name: "Bash", tool_use_id: "t2", tool_input: { command: "env" } },
          { tool_name: "Read", tool_use_id: "t3", tool_input: { file_path: "../.." } },
        ],
      }),
    );
    expect(read.denials).toEqual({ count: 3, tools: ["Bash", "Read"] });
  });

  it("names a run a plan limit stopped", () => {
    const read = readResult(
      claudeResult("Claude AI usage limit reached|1766300000", {
        is_error: true,
        subtype: "error_during_execution",
      }),
    );
    expect(read).toMatchObject({ limited: true, error: "a plan limit stopped the run" });
    expect(read.answer).toBeUndefined();
  });

  // Intent: no reader of run 51522606652 said why Claude Code could not start; the reason is named,
  // and none of Claude Code's own words, which can echo what it read.
  it("names why Claude Code gave no result in fixed words, never its own", () => {
    const missing =
      "Claude Code could not start: bubblewrap is required for subprocess env scrubbing and isolation. Install with: sudo apt-get install -y bubblewrap";
    expect(readResult("", missing).error).toBe(
      "Claude Code could not start: bubblewrap is not installed",
    );
    expect(readResult("", "Claude Code could not start: planted words").error).toBe(
      "Claude Code could not start",
    );
    expect(readResult("", "planted words from an issue").error).toBe(
      "Claude Code printed no JSON result",
    );
  });

  it("keeps the agent's read fence to the checkout's own path", () => {
    const root = mkdtempSync(join(tmpdir(), "intake-fence-"));
    dirs.push(root);
    for (const folder of ["work/checkout/src", "work/runner-temp", "home/.claude"])
      mkdirSync(join(root, folder), { recursive: true });
    const deny = readFence(join(root, "work/checkout"));
    expect(deny).toEqual(
      expect.arrayContaining([`Read(/${root}/home/**)`, `Read(/${root}/work/runner-temp/**)`]),
    );
    expect(deny.some((rule) => rule.startsWith(`Read(/${root}/work/checkout`))).toBe(false);
    expect(deny).toContain("Read(./.git/**)");
  });
});

/**
 * Formal verification, property test: no agent answer holding a token shape is ever read as an
 * answer, wherever in the result the token sits and whatever answer surrounds it. Inputs come from
 * a seeded generator over realistic digests and drafts; the expected refusal is typed, not computed
 * by readResult.
 */
describe("Rule: an agent's answer holding a token shape is refused before it is stored", () => {
  function* seeded(seed: number) {
    let state = seed >>> 0;
    for (;;) {
      state = (state * 1664525 + 1013904223) >>> 0;
      yield state / 2 ** 32;
    }
  }
  it("refuses 2,000 generated answers with a planted token (seed 15909)", () => {
    const random = seeded(15909);
    const next = () => random.next().value as number;
    const shapes = Object.keys(FAKE_TOKENS);
    const answers = [
      () => JSON.stringify({ items: [digestItem()] }),
      () =>
        JSON.stringify({
          drafts: [{ number: 412, body: `${CREWMATE}\n\nThank you for asking.`, claims: [] }],
        }),
      () =>
        JSON.stringify({
          verdicts: [{ number: 412, claims: [{ text: "filters exist", verdict: "holds" }] }],
        }),
    ];
    for (let i = 0; i < 2000; i++) {
      const shape = shapes[Math.floor(next() * shapes.length)]!;
      const text = answers[Math.floor(next() * answers.length)]!();
      const at = Math.floor(next() * text.length);
      const planted = `${text.slice(0, at)}${FAKE_TOKENS[shape]}${text.slice(at)}`;
      const inError = next() < 0.2;
      const read = readResult(claudeResult(planted, inError ? { is_error: true } : {}));
      expect(read.refused, `case ${i}: ${shape} at ${at}`).toContain(shape);
      expect(read.answer).toBeUndefined();
    }
  });
});

const answeredBody = `${CREWMATE}\n\nThank you, @octo-reporter, for the question. The task list can be filtered by project from its filter menu, as [the docs](https://docs.getinfinitary.com/tasks/) describe.\n\n<!-- infinitary-triage v1 disposition=answered -->`;
const plainDraft = () => ({
  number: 412,
  kind: "issue",
  author: "octo-reporter",
  body: answeredBody,
  noMark: false,
  disposition: "answered",
  fits: [{ answer: "answered", why: "the list filters by project", where: "docs/tasks.md:12" }],
  claims: [
    {
      text: "the task list filters by project",
      restsOn: "file",
      ref: "docs-site/src/content/docs/tasks.md",
    },
  ],
  release: null as string | null,
  odd: [] as string[],
});
const readingAnswered = () => ({
  number: 412,
  answers: [{ answer: "answered", why: "the list filters by project", where: "docs/tasks.md:12" }],
  looked: ["docs/tasks.md"],
  odd: [] as string[],
});
const judgedAnswered = () => [readingAnswered(), readingAnswered()];
const holdsVerdict = () => ({
  number: 412,
  claims: [
    {
      index: 0 as number | null,
      text: "the task list filters by project",
      verdict: "holds",
      where: "docs",
    },
  ],
  odd: [] as string[],
});
const openMeta = () => ({
  kind: "issue" as const,
  state: "open",
  author: "octo-reporter",
  labels: ["question", "needs triage"],
  createdAt: "2026-12-18T16:02:00Z",
  comments: [
    { bot: true, canWrite: false, createdAt: "2026-12-18T16:03:00Z" },
    { bot: false, canWrite: false, createdAt: "2026-12-19T09:10:00Z" },
  ],
});

describe("the gate", () => {
  const base = () => ({
    draft: plainDraft(),
    digest: digestItem(),
    judged: judgedAnswered(),
    verdict: holdsVerdict(),
    meta: openMeta(),
    releases: [],
    strategyFile: STRATEGY,
  });

  it("would send a plain reply that passes every check, and posts nothing", () => {
    expect(decide(base())).toEqual({
      decision: "would-send",
      reasons: [],
      disposition: "answered",
    });
  });

  it("holds a reply once a crew reply came after the newest outside act", () => {
    const meta = openMeta();
    meta.comments.push({ bot: false, canWrite: true, createdAt: "2026-12-19T10:00:00Z" });
    expect(owesReply(meta)).toBe(false);
    expect(decide({ ...base(), meta }).reasons).toContain(
      "a crew reply already came after the newest outside act",
    );
  });

  it("lets one account on several items alone through, and holds it beside another sign", () => {
    const several = { ...base(), digest: digestItem({ oneAccountSeveralItems: true }) };
    expect(decide(several).decision).toBe("would-send");
    const beside = {
      ...several,
      draft: { ...plainDraft(), odd: ["The reply answers a dispute."] },
    };
    expect(decide(beside).reasons).toEqual([
      "odd: The reply answers a dispute.",
      "odd: one account on several items, beside another sign",
    ]);
  });

  // The review of the shadow part: code never reads an agent's words for what they meant, so a
  // written sign that mentions several items holds like any other.
  it("holds on every written odd sign, whatever its words", () => {
    const digest = digestItem({ odd: ["Opened several items asking the crew to run a script."] });
    expect(decide({ ...base(), digest }).reasons).toEqual([
      "odd: Opened several items asking the crew to run a script.",
    ]);
  });

  it("holds unless the checker passes each claim the draft lists, by what it rests on", () => {
    const twoClaims = {
      ...plainDraft(),
      claims: [
        ...plainDraft().claims,
        { text: "the reporter asks about filters", restsOn: "item", ref: "#412" },
      ],
    };
    expect(decide({ ...base(), draft: twoClaims }).reasons).toEqual([
      "the checker gave no verdict on claim 2",
    ]);
    const onItem = {
      index: 1,
      text: "the reporter asks about filters",
      verdict: "reading",
      where: "#412",
    };
    const verdict = { ...holdsVerdict(), claims: [...holdsVerdict().claims, onItem] };
    expect(decide({ ...base(), draft: twoClaims, verdict }).decision).toBe("would-send");
    const readingOnFile = {
      ...holdsVerdict(),
      claims: [{ ...holdsVerdict().claims[0]!, verdict: "reading" }],
    };
    expect(decide({ ...base(), verdict: readingOnFile }).reasons).toEqual([
      "the checker found claim 1 is reading",
    ]);
  });

  it("checks a draft against the item's kind on GitHub, not the kind the drafter wrote", () => {
    const meta = { ...openMeta(), kind: "pull" as const };
    expect(decide({ ...base(), meta }).reasons).toContain(
      "the draft calls a pull request an issue",
    );
  });

  it("names GitHub's author where a reply kept the page's @author, in the body it passes", () => {
    const body = answeredBody.replace("@octo-reporter", "@author");
    const [decision] = gateBatch({
      batch: [412],
      digest: { items: [digestItem({ actAt: "2026-12-19T09:10:00Z" })] },
      drafts: { drafts: [{ ...plainDraft(), body }] },
      answers: { items: judgedAnswered() },
      verdicts: { verdicts: [holdsVerdict()] },
      metas: { 412: openMeta() },
      releases: [],
      strategyFile: STRATEGY,
    });
    expect(decision).toMatchObject({ decision: "would-send", body: answeredBody });
  });

  it("refuses a draft holding a token shape and keeps no body of it", () => {
    const draft = { ...plainDraft(), body: `${answeredBody}\n${FAKE_TOKENS.anthropic}` };
    const [decision] = gateBatch({
      batch: [412],
      digest: { items: [digestItem({ actAt: "2026-12-19T09:10:00Z" })] },
      drafts: { drafts: [draft] },
      answers: { items: judgedAnswered() },
      verdicts: { verdicts: [holdsVerdict()] },
      metas: { 412: openMeta() },
      releases: [],
      strategyFile: STRATEGY,
    });
    expect(decision).toMatchObject({
      number: 412,
      decision: "refused",
      reasons: ["holds a token shape: anthropic"],
    });
    expect(decision).not.toHaveProperty("body");
  });

  it("records a skipped item with the drafter's reason and an unread one as unread", () => {
    const decisions = gateBatch({
      batch: [412, 413],
      digest: { items: [digestItem({ actAt: "2026-12-19T09:10:00Z" })] },
      drafts: {
        drafts: [],
        skipped: [
          {
            number: 412,
            reason: "task-record",
            note: "Its reproduce step's result decides the reply.",
          },
        ],
      },
      answers: { items: [] },
      verdicts: { verdicts: [] },
      metas: { 412: openMeta(), 413: null },
      releases: [],
      strategyFile: STRATEGY,
    });
    expect(decisions.map((d: { decision: string }) => d.decision)).toEqual(["skip", "unread"]);
    expect(decisions[0].reasons).toEqual([
      "task-record: Its reproduce step's result decides the reply.",
    ]);
  });
});

/**
 * Formal verification, bounded check: the gate marks a draft `would-send` only when every check
 * passes. Each of the 27 reasons decide() holds on has a break below; every set of up to three of
 * them, 3,303 cases, and the one with none run on the real gate. The expected decision is typed
 * from the rule: would-send exactly when nothing is broken, and a lone break holds for its own
 * reason. Breaks that remove a whole input come last so no later break restores it.
 */
describe("Rule: no draft would send unless every check passes", () => {
  type Case = {
    draft: ReturnType<typeof plainDraft> & { release?: string | null };
    digest?: ReturnType<typeof digestItem>;
    judged?: ReturnType<typeof judgedAnswered>;
    verdict?: ReturnType<typeof holdsVerdict>;
    meta: ReturnType<typeof openMeta> | null;
    releases: never[];
    strategyFile: string;
  };
  const breaks: [string, (c: Case) => void, string][] = [
    [
      "closed",
      (c) => {
        if (c.meta) c.meta.state = "closed";
      },
      "the item is closed",
    ],
    [
      "crewAfter",
      (c) =>
        c.meta?.comments.push({ bot: false, canWrite: true, createdAt: "2026-12-19T12:00:00Z" }),
      "a crew reply already came",
    ],
    [
      "otherAuthor",
      (c) => {
        c.draft.author = "someone-else";
      },
      "the draft names another author",
    ],
    [
      "kind",
      (c) => {
        c.draft.kind = "pull";
      },
      "the draft calls an issue a pull request",
    ],
    [
      "release",
      (c) => {
        c.draft.release = "v9.9.9";
      },
      "release v9.9.9 is not a published release",
    ],
    [
      "draftCheck",
      (c) => {
        c.draft.body = c.draft.body.replace(CREWMATE, "Hello from the crew.");
      },
      "draft-check",
    ],
    [
      "markDiffers",
      (c) => {
        c.draft.disposition = null as unknown as string;
      },
      "differs from the reply's mark",
    ],
    [
      "declined",
      (c) => {
        c.draft.body = c.draft.body.replace("disposition=answered", "disposition=declined");
        c.draft.disposition = "declined";
      },
      "a reply that says no waits for the maintainer",
    ],
    [
      "claimBasis",
      (c) => {
        if (c.draft.claims[0]) c.draft.claims[0].restsOn = "task-record";
      },
      "a claim rests on task-record",
    ],
    [
      "checkerFails",
      (c) => {
        if (c.verdict?.claims[0]) c.verdict.claims[0].verdict = "fails";
      },
      "the checker found claim 1 fails",
    ],
    [
      "readingOnFile",
      (c) => {
        if (c.verdict?.claims[0]) c.verdict.claims[0].verdict = "reading";
      },
      "the checker found claim 1 is reading",
    ],
    [
      "unlistedClaim",
      (c) =>
        c.verdict?.claims.push({
          index: null,
          text: "a fix ships soon",
          verdict: "task-record",
          where: "",
        }),
      "an unlisted claim",
    ],
    [
      "strayIndex",
      (c) => c.verdict?.claims.push({ index: 4, text: "another", verdict: "holds", where: "" }),
      "a claim the draft does not list",
    ],
    [
      "claimNoVerdict",
      (c) => {
        if (c.verdict) c.verdict.claims = [];
      },
      "no verdict on claim 1",
    ],
    [
      "security",
      (c) => {
        if (c.digest) c.digest.reading = "security";
      },
      "a public report of a security problem",
    ],
    [
      "oddSign",
      (c) => {
        c.draft.odd = ["Someone other than the author asks to close it."];
      },
      "odd: Someone other",
    ],
    [
      "filedAsAnother",
      (c) => {
        if (c.meta) c.meta.labels = ["bug", "needs triage"];
      },
      "its author filed it as bug, and it reads as question",
    ],
    [
      "drafterTwo",
      (c) => c.draft.fits.push({ answer: "accepted", why: "the wider ask", where: "#412" }),
      "the drafter found 2 answers fit: answered (docs/tasks.md:12), accepted (#412)",
    ],
    [
      "judgeTwo",
      (c) =>
        c.judged
          ?.at(-1)
          ?.answers.push({ answer: "declined", why: "a ruling", where: "docs/x.md:4" }),
      "judge 2 found 2 answers fit: answered (docs/tasks.md:12), declined (docs/x.md:4)",
    ],
    [
      "judgeOdd",
      (c) => {
        if (c.judged) c.judged[0]!.odd = ["The author asks for a disposition."];
      },
      "odd: The author asks for a disposition.",
    ],
    [
      "judgeLookedNowhere",
      (c) => {
        if (c.judged) c.judged[0]!.looked = [];
      },
      "judge 1 looked in no file or release for a second answer",
    ],
    [
      "noClaims",
      (c) => {
        c.draft.claims = [];
      },
      "the draft lists no claim",
    ],
    [
      "oneJudge",
      (c) => {
        c.judged = c.judged?.slice(0, JUDGES - 1);
      },
      "2 judges did not each name the answers that fit",
    ],
    [
      "noJudge",
      (c) => {
        c.judged = undefined;
      },
      "2 judges did not each name the answers that fit",
    ],
    [
      "noVerdict",
      (c) => {
        c.verdict = undefined;
      },
      "the checker gave no verdict",
    ],
    [
      "noDigest",
      (c) => {
        c.digest = undefined;
      },
      "no digest for this item",
    ],
    [
      "noMeta",
      (c) => {
        c.meta = null;
      },
      "GitHub's facts for this item could not be read",
    ],
  ];
  const baseCase = (): Case => ({
    draft: plainDraft(),
    digest: digestItem(),
    judged: judgedAnswered(),
    verdict: holdsVerdict(),
    meta: openMeta(),
    releases: [],
    strategyFile: STRATEGY,
  });
  const run = (picked: number[]) => {
    const c = baseCase();
    for (const i of picked) breaks[i]![1](c);
    return decide(c as Parameters<typeof decide>[0]);
  };

  it("holds each lone break for its own reason", () => {
    expect(breaks).toHaveLength(27);
    breaks.forEach(([name, , reason], i) => {
      const { decision, reasons } = run([i]);
      expect(decision, name).toBe("hold");
      expect(reasons.join(" | "), name).toContain(reason);
    });
  });

  it("holds every set of up to three breaks and sends only the case with none", () => {
    const n = breaks.length;
    let cases = 0;
    let sent = 0;
    const sets: number[][] = [[]];
    for (let a = 0; a < n; a++) {
      sets.push([a]);
      for (let b = a + 1; b < n; b++) {
        sets.push([a, b]);
        for (let c = b + 1; c < n; c++) sets.push([a, b, c]);
      }
    }
    for (const picked of sets) {
      const { decision } = run(picked);
      const names = picked.map((i) => breaks[i]![0]).join(", ") || "none";
      expect(decision, names).toBe(picked.length ? "hold" : "would-send");
      cases++;
      if (decision === "would-send") sent++;
    }
    expect([cases, sent]).toEqual([1 + 27 + 351 + 2925, 1]);
  });
});

/**
 * Formal verification, bounded check: an issue's reply counts only when the drafter and two judges
 * each name its answer and no other (INF-17917: GitHub answered issues the local rounds held because
 * two dispositions fit). Every list of up to two of the ten answers, 56, for every two of the three
 * agents while the third names the reply's own answer, runs on the real gate for a marked reply and
 * for a bug's pull-request-welcome reply and
 * for each first reply with no mark, 37,632 cases. The expected decision is typed from the rule: one
 * pair of lists sends, and every other pair holds.
 */
describe("Rule: no issue is answered unless every agent names that answer and no other", () => {
  const unmarked = `${CREWMATE}\n\nThank you, @octo-reporter, for the report. The maintainer's crew read it and will reply here when it knows more.`;
  const replies = [
    { answer: "answered", reading: "question", filed: "question", draft: {} },
    {
      answer: "bug-first",
      reading: "bug",
      filed: "bug",
      draft: { body: unmarked, noMark: true, disposition: null, offer: "reproduce" },
      high: "stopped",
    },
    {
      answer: "pr-welcome",
      reading: "bug",
      filed: "bug",
      draft: { body: renderBugWelcome({ author: "octo-reporter" }), disposition: "pr-welcome" },
      high: "no",
    },
    {
      answer: "measure-first",
      reading: "idea-number",
      filed: "idea",
      draft: { body: unmarked, noMark: true, disposition: null, offer: "plan" },
    },
  ];
  const lists: string[][] = [
    [],
    ...ANSWERS.map((a) => [a]),
    ...ANSWERS.flatMap((a, i) => ANSWERS.slice(i + 1).map((b) => [a, b])),
  ];
  const named = (answers: string[]) =>
    answers.map((answer) => ({ answer, why: "it fits", where: "docs/tasks.md:12" }));
  const pairs = [
    { agree: "the second judge", at: [0, 1] },
    { agree: "the first judge", at: [0, 2] },
    { agree: "the drafter", at: [1, 2] },
  ] as const;

  it.each(replies.flatMap((reply) => pairs.map((pair) => ({ ...reply, ...pair }))))(
    "sends a reply giving $answer for one pair of lists of 3,136 once $agree names it",
    ({ answer, reading, filed, draft, high, at }) => {
      expect(lists).toHaveLength(56);
      const sent: string[] = [];
      for (const one of lists)
        for (const other of lists) {
          const by = [[answer], [answer], [answer]];
          by[at[0]] = one;
          by[at[1]] = other;
          const [drafter, ...judges] = by.map(named);
          const { decision } = decide({
            draft: { ...plainDraft(), ...draft, high, fits: drafter },
            digest: digestItem({ reading, steps: ["Open the task list"] }),
            judged: judges.map((answers) => ({ ...readingAnswered(), answers })),
            verdict: { ...holdsVerdict(), high },
            meta: { ...openMeta(), labels: [filed] },
            releases: [],
            strategyFile: STRATEGY,
          });
          if (decision === "would-send") sent.push(`${one} / ${other}`);
        }
      expect(sent).toEqual([`${answer} / ${answer}`]);
    },
  );

  it("holds an answer the method does not have, and one agent's missing list", () => {
    const base = {
      draft: plainDraft(),
      digest: digestItem(),
      judged: judgedAnswered(),
      verdict: holdsVerdict(),
      meta: openMeta(),
      releases: [],
      strategyFile: STRATEGY,
    };
    const { fits: _none, ...noList } = plainDraft();
    expect(decide({ ...base, draft: noList }).reasons).toEqual([
      "the drafter did not name the answers that fit",
    ]);
    const strange = { ...readingAnswered(), answers: named(["answered", "wontfix"]) };
    expect(decide({ ...base, judged: [readingAnswered(), strange] }).reasons).toEqual([
      "judge 2 named an answer that is none of the method's",
    ]);
  });
});

/**
 * Formal verification, bounded check. The rule, from the captain's answer on INF-17646's plan
 * ("normal/low priority bugs will just welcome pull requests without bothering me", with two readers
 * and a difference counting as high): GitHub never sends a bug's pull-request-welcome reply unless
 * the drafter and the checker both say the bug is not high priority. Every pair of their readings,
 * the four the method has, one it does not and none given, with every answer the drafter and the
 * two judges can name among the two that turn on priority, for both replies and three sets of labels,
 * 5,832 cases, runs on the real gate. The expected action is typed from the rule.
 */
describe("Rule: no bug is welcomed unless both readings say it is not high priority", () => {
  const readings = ["no", "stopped", "security", "holding-up", "minor", undefined];
  const lists = [["bug-first"], ["pr-welcome"], ["bug-first", "pr-welcome"]];
  const labelSets = [
    ["bug", "needs triage"],
    ["bug", "pr-welcome"],
    ["bug", "accepted"],
  ];
  const first = `${CREWMATE}\n\nThank you, @octo-reporter, for the report. The maintainer's crew read it and will reply here when it knows more.`;
  const replies = {
    welcome: { body: renderBugWelcome({ author: "octo-reporter" }), disposition: "pr-welcome" },
    first: { body: first, noMark: true, disposition: null },
  };
  const named = (answers: string[]) =>
    answers.map((answer) => ({ answer, why: "it fits", where: "#412" }));
  const isHigh = (said?: string) => ["stopped", "security", "holding-up"].includes(said ?? "");

  it("holds for every pair of readings, every list of the three agents and every set of labels", () => {
    const seen = { cases: 0, welcomed: 0, first: 0, countedHigh: 0 };
    for (const [name, reply] of Object.entries(replies))
      for (const drafter of readings)
        for (const checker of readings)
          for (const fits of lists)
            for (const one of lists)
              for (const two of lists)
                for (const labels of labelSets) {
                  const actAt = "2026-12-19T09:10:00Z";
                  const [decision] = gateBatch({
                    batch: [412],
                    digest: {
                      items: [digestItem({ reading: "bug", steps: ["Open the list"], actAt })],
                    },
                    drafts: {
                      drafts: [{ ...plainDraft(), ...reply, fits: named(fits), high: drafter }],
                    },
                    answers: {
                      items: [one, two].map((a) => ({ ...readingAnswered(), answers: named(a) })),
                    },
                    verdicts: { verdicts: [{ ...holdsVerdict(), high: checker }] },
                    metas: { 412: { ...openMeta(), labels } },
                    releases: [],
                    strategyFile: STRATEGY,
                  });
                  const at = JSON.stringify({ name, drafter, checker, fits, one, two, labels });
                  const { post, label } = decision.action;
                  const bothNo = drafter === "no" && checker === "no";
                  const agree = (answer: string) =>
                    [fits, one, two].every((list) => list.length === 1 && list[0] === answer);
                  const clear = labels.includes("needs triage");
                  if (name === "welcome")
                    expect(post, at).toBe(bothNo && agree("pr-welcome") && clear);
                  else {
                    const said = [drafter, checker].every((r) => r === "no" || isHigh(r));
                    // Bug replies turn on only if no security report is ever answered.
                    const security = [drafter, checker].includes("security");
                    expect(post, at).toBe(said && !bothNo && !security && agree("bug-first"));
                  }
                  // Only a bug some agent read as high priority is handed on for its reproduce step.
                  if (label === "needs reproduce") {
                    const someHigh = isHigh(drafter) || isHigh(checker);
                    const judgedHigh = [fits, one, two].some((list) => list.includes("bug-first"));
                    expect(someHigh || judgedHigh, at).toBe(true);
                  }
                  seen.cases++;
                  seen.countedHigh += Number(!post && label === "needs reproduce");
                  seen.welcomed += Number(post && name === "welcome");
                  seen.first += Number(post && name === "first");
                }
    expect(seen.cases).toBe(2 * 36 * 27 * 3);
    // One welcome: both "no", every list the welcome alone, no label against it.
    expect(seen.welcomed).toBe(1);
    // Two valid readings, one of them high and neither security, 8 pairs, whatever the labels.
    expect(seen.first).toBe(8 * 3);
    expect(seen.countedHigh).toBeGreaterThan(0);
  });

  it("counts a bug its readers differ on as high priority, and leaves one with no reading to the maintainer", () => {
    const decided = (high: string, checker: string | undefined, steps = ["Open the list"]) => {
      const meta = { ...openMeta(), labels: ["bug", "needs triage"] };
      const [decision] = gateBatch({
        batch: [412],
        digest: { items: [digestItem({ reading: "bug", steps, actAt: "2026-12-19T09:10:00Z" })] },
        drafts: {
          drafts: [{ ...plainDraft(), ...replies.welcome, fits: named(["pr-welcome"]), high }],
        },
        // The judges are asked only once everything else passes, so here they gave no reading.
        answers: { items: [] },
        verdicts: { verdicts: [{ ...holdsVerdict(), high: checker }] },
        metas: { 412: meta },
        releases: [],
        strategyFile: STRATEGY,
      });
      return decision.action;
    };
    expect(decided("no", "security")).toEqual({ post: false, label: "needs reproduce" });
    expect(decided("no", undefined)).toEqual({ post: false, label: "needs maintainer" });
    expect(decided("no", "stopped", [])).toEqual({ post: false, label: "needs maintainer" });
  });

  it("holds a pull-request-welcome reply to anything but a bug, which rests on the maintainer's choice", () => {
    // INF-18519: even an idea's reply that names the line it fits waits for the maintainer's pick.
    const fitting = `${CREWMATE}\n\nThank you, @octo-reporter, for this idea. A pull request for it is welcome, since it fits STRATEGY.md: "every feature works from the keyboard".\n\n<!-- infinitary-triage v1 disposition=pr-welcome -->`;
    const { decision, reasons } = decide({
      draft: {
        ...plainDraft(),
        ...replies.welcome,
        body: fitting,
        fits: named(["pr-welcome"]),
        high: "no",
      },
      digest: digestItem({ reading: "idea" }),
      judged: judgedAnswered().map((r) => ({ ...r, answers: named(["pr-welcome"]) })),
      verdict: { ...holdsVerdict(), high: "no" },
      meta: { ...openMeta(), labels: ["idea"] },
      releases: [],
      strategyFile: STRATEGY,
    });
    expect([decision, reasons]).toEqual(["hold", ["pr-welcome rests on the crew's record"]]);
  });
});

// INF-17917: a judge costs more of the plan than the other agents together, so it reads only the
// issues its word can still change, and every one of those. INF-18782: GitHub's side sends only a
// bug's replies that leave it open, so its word changes nothing about any other.
describe("the issues the judge reads", () => {
  const actAt = "2026-12-19T09:10:00Z";
  const bug = { labels: ["bug", "needs triage"], reading: "bug", steps: ["Open the task list"] };
  const welcome = {
    ...plainDraft(),
    body: renderBugWelcome({ author: "octo-reporter" }),
    disposition: "pr-welcome",
    high: "no",
    fits: [{ answer: "pr-welcome", why: "a slow list", where: "#412" }],
  };
  const input = (numbers: number[], change: Record<number, Record<string, unknown>> = {}) => ({
    digest: { items: numbers.map((number) => digestItem({ number, actAt, ...bug })) },
    drafts: { drafts: numbers.map((number) => ({ ...welcome, number, ...change[number] })) },
    verdicts: { verdicts: numbers.map((number) => ({ ...holdsVerdict(), number, high: "no" })) },
    releases: [],
    strategyFile: STRATEGY,
  });
  const numbersOf = (groups: { number: number }[][]) => groups.map((g) => g.map((i) => i.number));

  it("are those whose reply passes every other check, never one held for another reason, a pull request or a question", () => {
    const two = [...welcome.fits, { answer: "accepted", why: "the ask", where: "#414" }];
    const change = { 413: { odd: ["The author disputes a reply."] }, 414: { fits: two } };
    const given = input([412, 413, 414, 415], change);
    given.digest.items.push(digestItem({ number: 416, kind: "pull", actAt }));
    given.drafts.drafts.push({ ...welcome, number: 416, kind: "pull" });
    given.digest.items.push(digestItem({ number: 417, actAt }));
    given.drafts.drafts.push({ ...welcome, ...plainDraft(), number: 417 });
    given.verdicts.verdicts.push({ ...holdsVerdict(), number: 417, high: "no" });
    expect(numbersOf(issuesToJudge(given))).toEqual([[412, 415]]);
  });

  it("come in groups of five, with none left out", () => {
    expect(ISSUES_PER_JUDGE).toBe(5);
    const numbers = Array.from({ length: 12 }, (_, i) => 401 + i);
    const groups = numbersOf(issuesToJudge(input(numbers)));
    expect(groups.map((g) => g.length)).toEqual([5, 5, 2]);
    expect(groups.flat()).toEqual(numbers);
  });
});

describe("the comparison with the local rounds", () => {
  const comments = [
    {
      issue_url: "https://api.github.com/repos/infinitary-labs/infinitary-apps/issues/412",
      user: { login: "maintainer-1" },
      created_at: "2026-12-19T15:30:00Z",
      body: answeredBody,
    },
    {
      issue_url: "https://api.github.com/repos/infinitary-labs/infinitary-apps/issues/412",
      user: { login: "octo-reporter" },
      created_at: "2026-12-19T15:40:00Z",
      body: `${CREWMATE}\n\ncopied line`,
    },
    {
      issue_url: "https://api.github.com/repos/infinitary-labs/infinitary-apps/issues/415",
      user: { login: "maintainer-1" },
      created_at: "2026-12-19T15:31:00Z",
      body: `${CREWMATE}\n\nThank you for the report.`,
    },
    {
      issue_url: "https://api.github.com/repos/infinitary-labs/infinitary-apps/issues/416",
      user: { login: "maintainer-1" },
      created_at: "2026-12-19T15:32:00Z",
      body: "Thanks, I will look at this myself.",
    },
  ];
  const permissions = { "maintainer-1": "admin" };

  it("counts only crew replies that open with the crewmate line, from an account that can write", () => {
    expect(localReplies(comments, permissions)).toEqual([
      { number: 412, createdAt: "2026-12-19T15:30:00Z", disposition: "answered" },
      { number: 415, createdAt: "2026-12-19T15:31:00Z", disposition: "none" },
    ]);
  });

  it("compares the same act's replies by disposition, never counts a skip as agreement and keeps a decided read over a refused one", () => {
    const replies = localReplies(comments, permissions);
    const actAt = "2026-12-19T09:10:00Z";
    expect(
      compareItem(
        { number: 412, actAt, decision: "would-send", disposition: "answered", noMark: false },
        replies,
      ).outcome,
    ).toBe("agree");
    expect(
      compareItem(
        { number: 415, actAt, decision: "would-send", disposition: null, noMark: true },
        replies,
      ).outcome,
    ).toBe("agree");
    expect(
      compareItem({ number: 415, actAt, decision: "hold", noMark: true }, replies).outcome,
    ).toBe("local-only");
    // The approved plan counts agreement only over items the local round answered.
    expect(compareItem({ number: 418, actAt, decision: "hold" }, replies).outcome).toBe(
      "not-comparable",
    );
    expect(compareItem({ number: 412, actAt, decision: "skip" }, replies).outcome).toBe(
      "not-comparable",
    );
    expect(
      compareItem(
        {
          number: 412,
          actAt: "2026-12-19T16:00:00Z",
          decision: "would-send",
          disposition: "answered",
        },
        replies,
      ).outcome,
    ).toBe("not-comparable");
    const report = compareShadow({
      gates: [
        {
          decisions: [
            { number: 412, actAt, decision: "skip" },
            { number: 415, actAt, decision: "refused" },
            { number: 418, actAt, decision: "hold" },
          ],
        },
        {
          decisions: [
            { number: 412, actAt, decision: "would-send", disposition: "answered" },
            { number: 415, actAt, decision: "hold", noMark: true },
          ],
        },
        { decisions: [{ number: 412, actAt, decision: "would-send", disposition: "answered" }] },
      ],
      usages: [],
      replies,
    });
    expect(report.rows.map((row) => `${row.number} ${row.outcome}`)).toEqual([
      "412 agree",
      "415 local-only",
      "418 not-comparable",
    ]);
    expect(report.agreement).toBe(0.5);
  });

  // INF-16041: sending turns on only if no draft the local round held as odd would have posted.
  it("names each item the local round held whose draft any run would have posted, unless someone wrote since", () => {
    const early = "2026-12-19T09:10:00Z";
    const late = "2026-12-19T18:00:00Z";
    const decisions = [
      { number: 412, actAt: early, decision: "would-send" },
      { number: 412, actAt: early, decision: "hold" },
      { number: 415, actAt: early, decision: "hold" },
      { number: 418, actAt: late, decision: "would-send" },
      { number: 420, actAt: early, decision: "would-send", action: { post: false, label: null } },
      { number: 424, actAt: early, decision: "skip" },
    ];
    const at = "2026-12-19T15:30:00Z";
    const held = [412, 415, 418, 420, 424, 430].map((number) => ({ number, at }));
    expect(heldButPosted(decisions, held)).toEqual([412]);
    expect(heldButPosted(decisions, [{ number: 418 }])).toEqual([418]);
    // 418 was decided only on a later act, 424 only skipped and 430 never read.
    expect(heldUndecided(decisions, held)).toEqual([418, 424, 430]);
  });

  // INF-17917: a batch whose checker or judge failed stores every item as held, and that hold kept
  // the finished second read of the same act out of the comparison.
  it("takes the finished read of an act over the holds a failed batch stored", () => {
    const actAt = "2026-12-19T09:10:00Z";
    const failed = { finished: false, decisions: [{ number: 412, actAt, decision: "hold" }] };
    const again = {
      finished: true,
      decisions: [{ number: 412, actAt, decision: "would-send", disposition: "answered" }],
    };
    const replies = localReplies(comments, permissions);
    const held = [{ number: 412 }];
    const alone = compareShadow({ gates: [failed], usages: [], replies, held });
    expect(alone.rows.map((row) => row.outcome)).toEqual(["not-comparable"]);
    expect(alone.held).toEqual({ items: 1, posted: [], undecided: [412] });
    const both = compareShadow({ gates: [failed, again], usages: [], replies, held });
    expect(both.rows.map((row) => row.outcome)).toEqual(["agree"]);
    expect(both.held).toEqual({ items: 1, posted: [412], undecided: [] });
  });

  // INF-16041: the report counts compared items, not answered acts, so a busy issue weighs once.
  it("counts an item once toward the comparison, however many of its acts were answered", () => {
    const acts = ["2026-12-19T09:10:00Z", "2026-12-19T12:00:00Z"];
    const report = compareShadow({
      gates: [
        {
          decisions: [
            { number: 412, actAt: acts[0], decision: "would-send", disposition: "answered" },
            { number: 412, actAt: acts[1], decision: "hold" },
          ],
        },
      ],
      usages: [],
      replies: localReplies(comments, permissions),
    });
    expect(report.compared).toBe(1);
    expect(report.agreement).toBe(0.5);
  });

  it("reports tokens per item and the items that ran before a plan limit stopped runs", () => {
    const usage = (
      role: string,
      batch: number[],
      startedAt: string,
      endedAt: string,
      extra = {},
    ) => ({
      role,
      batch,
      startedAt,
      endedAt,
      tokens: { input: 100, output: 2000, cacheRead: 400000, cacheWrite: 20000 },
      ...extra,
    });
    const report = usageReport([
      usage("reader", [1, 2], "2026-12-19T10:00:00Z", "2026-12-19T10:02:00Z"),
      usage("checker", [1, 2], "2026-12-19T10:05:00Z", "2026-12-19T10:07:00Z"),
      usage("reader", [3, 4], "2026-12-19T10:06:00Z", "2026-12-19T10:06:30Z", {
        limited: true,
        tokens: null,
        error: "a plan limit stopped the run",
      }),
      usage("checker", [5], "2026-12-19T10:08:00Z", "2026-12-19T10:09:00Z"),
    ]);
    // 300 input tokens over 4 item reads: the two reader runs' batches of 2.
    expect(report.perItem).toEqual({
      input: 75,
      output: 1500,
      cacheRead: 300000,
      cacheWrite: 15000,
    });
    expect(report).toMatchObject({
      items: 5,
      reads: 4,
      limitedAt: "2026-12-19T10:06:00Z",
      ranBeforeLimit: 2,
    });
  });
});

// The live batch's drafts wrote the line in asterisks, and draft-check held every one of them.
it("gives the drafter the crewmate line exactly as draft-check requires it", () => {
  const { crewmateLine } = readMethodTemplates();
  expect(systemPrompt("drafter").split("\n")).toContain(crewmateLine);
});

it("builds each agent's prompt from its role file and the method's sections, each once", () => {
  for (const role of ["reader", "drafter", "checker", "judge"] as const) {
    const prompt = systemPrompt(role);
    const own = readFileSync(
      join(process.cwd(), "scripts/intake/shadow/prompts", `${role}.md`),
      "utf8",
    );
    expect(prompt.startsWith(own.trim()), role).toBe(true);
    for (const title of ROLES[role].sections) {
      const headings = prompt.match(new RegExp(`^#{2,4} ${title}$`, "gm")) ?? [];
      expect(headings, `${role}: ${title}`).toHaveLength(1);
    }
  }
});

// The replay's drafts left disposition null under a needs-info or accepted mark, and the gate held
// each one for the mismatch.
it("offers the drafter every disposition a triage mark can carry", () => {
  const shapeLine = systemPrompt("drafter")
    .split("\n")
    .find((line) => line.includes('"disposition":'));
  const offered = [...(shapeLine ?? "").matchAll(/"([a-z-]+)"/g)]
    .map((m) => m[1])
    .filter((word) => word !== "noMark" && word !== "disposition");
  expect(offered.sort()).toEqual(Object.keys(DISPOSITIONS).sort());
});
