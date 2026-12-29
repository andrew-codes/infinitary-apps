import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../../../tests/helpers/database";
import {
  GITHUB_LIMIT_KINDS,
  type GithubLimitKind,
  githubLimitAnswer,
  NAMED_SECONDS,
} from "../../../../../tests/helpers/githubRateLimitAnswers";
import { seedDelivery } from "../../../../../tests/helpers/taskDelivery";
import { RunWatcher } from "../../../orchestrator/runWatch";
import { type ListenedEvent, Scheduler } from "../../../orchestrator/scheduler";
import { InboxStore } from "../../../storage/inboxStore";
import { ScheduleStore } from "../../../storage/scheduleStore";
import { seedTask } from "../../../tasks/seedTask";
import { TaskService } from "../../../tasks/taskService";
import { githubLimitOf } from "./failures";
import { GitHubForge } from "./githubForge";

/**
 * INF-16087's rule, from GitHub's rate-limit page ("If the retry-after
 * response header is present, you should not retry your request until
 * after that many seconds has elapsed ... Otherwise, wait for at least one
 * minute before retrying. If your request continues to fail ..., wait for
 * an exponentially increasing amount of time between retries") and the
 * task's goal (at least a minute, doubling while it repeats): after the
 * k-th refusal in a row for GitHub's rate limit, the next read of a run
 * watch, and the next look through the same GitHub sign-in, goes no sooner
 * than the time GitHub named and than min(2^(k-1), 60) minutes after it,
 * and no later than the first tick once both have passed.
 *
 * A bounded check on the real RunWatcher and Scheduler over the real
 * GitHub client. The run watch: every sequence of up to four answers, each
 * an answer or one of GitHub's five refusals. Looks: two rules on one
 * sign-in through every sequence of up to three rounds, each look an
 * answer, the recorded secondary-limit refusal or a spent allowance, with
 * either look of a round settling first.
 */

const TICK = 60_000;
const START = Date.parse("2026-12-20T10:00:00Z");
const REPO = "kunchenguid/infinitary";
/** The two rules' repositories, both read through one GitHub sign-in. */
const RULES = ["kunchenguid/infinitary-one", "kunchenguid/infinitary-two"];
const RUN = 18_993_001_244;

type Answer = GithubLimitKind | "answers";
const ANSWERS: readonly Answer[] = ["answers", ...GITHUB_LIMIT_KINDS];
/** One kind with no time named and one whose named time outlasts the first three floors. */
const LOOK_ANSWERS: readonly Answer[] = ["answers", "secondary", "spent"];

/** Every sequence of 1 to `bound` answers from `from`, each after `first`. */
function sequences(from: readonly Answer[], bound: number, first: Answer[] = []): Answer[][] {
  const all: Answer[][] = first.length > 0 ? [first] : [];
  let level: Answer[][] = [first];
  for (let length = first.length + 1; length <= bound; length++) {
    level = level.flatMap((before) => from.map((answer) => [...before, answer]));
    all.push(...level);
  }
  return all;
}

/** The rule's wait after the k-th refusal in a row, typed from GitHub's words. */
const floorAfter = (inRow: number) => Math.min(2 ** (inRow - 1), 60) * 60_000;
const namedAfter = (refusals: readonly GithubLimitKind[]) =>
  Math.max(0, ...refusals.map((kind) => NAMED_SECONDS[kind] ?? 0)) * 1000;

const json = (value: unknown) =>
  new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

function githubOver(answer: (path: string) => Response) {
  return new GitHubForge(
    { kind: "github", host: "github.com", owner: "kunchenguid", name: "infinitary", dir: "/r" },
    {
      token: async () => "gho_fixture_owned_by_app",
      apiBaseUrl: "https://api.github.com",
      fetch: (async (input: RequestInfo | URL) => {
        const url = new URL(String(input));
        return answer(`${url.pathname}${url.search}`);
      }) as typeof fetch,
    },
  );
}

/** Run 77 of verify as GitHub lists it, still going or ended green. */
const runJson = (ended: boolean) => ({
  id: RUN,
  name: "verify",
  head_sha: "41163dc192c032c622880d19e1ecc3759cf276ad",
  head_branch: "main",
  run_attempt: 1,
  status: ended ? "completed" : "in_progress",
  conclusion: ended ? "success" : null,
  html_url: `https://github.com/${REPO}/actions/runs/${RUN}`,
  created_at: "2026-12-20T09:58:31Z",
  run_started_at: "2026-12-20T09:58:31Z",
  updated_at: "2026-12-20T09:59:02Z",
});
const JOBS = {
  total_count: 1,
  jobs: [
    {
      id: 52_118_706_115,
      run_id: RUN,
      head_sha: "41163dc192c032c622880d19e1ecc3759cf276ad",
      run_attempt: 1,
      name: "linux-checks",
      status: "in_progress",
      conclusion: null,
      steps: [],
    },
  ],
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

/** One run watch read through GitHub's `answers`, then the run's end, on the minute tick. */
async function watchCase(sequence: readonly Answer[]) {
  const db = freshDatabase();
  let now = START;
  const tasks = new TaskService({ db, strict: true, now: () => now });
  seedTask(tasks, { id: "t1", title: "Fix the verify run", status: "running" });
  seedDelivery(tasks, "t1", {
    runWatches: [
      { runId: RUN, name: "verify", attempt: 1, since: now, nextAt: now, failureSeen: false },
    ],
  });
  const left = [...sequence];
  const reads: { at: number; answer: Answer | "ends" }[] = [];
  const github = githubOver((path) => {
    if (path.includes("/jobs")) return json(JOBS);
    const answer = left.shift() ?? "ends";
    reads.push({ at: now, answer });
    if (answer === "answers" || answer === "ends") return json(runJson(answer === "ends"));
    return githubLimitAnswer(answer, now);
  });
  const outcomes: string[] = [];
  const watcher = new RunWatcher({
    tasks,
    inbox: { woken: () => false },
    read: async (_taskId, runId) => ({
      run: await github.workflows.run(runId),
      list: await github.workflows.jobs(runId),
    }),
    steer: async (_taskId, wake) => {
      if (wake.facts.kind === "run-watch") outcomes.push(wake.facts.outcome);
    },
  });
  for (let poll = 0; poll < 240 && outcomes.length === 0; poll++) {
    vi.setSystemTime(now);
    await watcher.poll(now);
    now += TICK;
  }
  db.close();
  return { reads, outcomes };
}

/**
 * Two rules on one GitHub sign-in, each look through the real client and
 * the gateway's typing, until every answer was given and one more round
 * looked. `laterFirst` settles the second look of a round first.
 */
async function lookCase(sequence: readonly Answer[], laterFirst: boolean) {
  const db = freshDatabase();
  let now = START;
  vi.setSystemTime(now);
  const left = [...sequence];
  const looks: { at: number; rule: string; answer: Answer }[] = [];
  const github = githubOver((path) => {
    const answer = left.shift() ?? "answers";
    looks.push({ at: now, rule: path.split("/").slice(2, 4).join("/"), answer });
    return answer === "answers"
      ? json({ total_count: 0, workflow_runs: [] })
      : githubLimitAnswer(answer, now);
  });
  const listened: ListenedEvent = {
    integration: "github",
    connection: "github-sign-in",
    name: "GitHub",
    event: "workflow_run_failed",
    label: "A workflow run fails",
    every: 2,
    filters: [{ name: "repository", label: "Repository (owner/name)", required: true }],
  };
  let sent = 0;
  const scheduler = new Scheduler({
    store: new ScheduleStore(db),
    notify: () => {},
    inbox: new InboxStore(db),
    broadcastEvent: () => {},
    now: () => now,
    events: {
      find: (integration, event) =>
        integration === listened.integration && event === listened.event ? listened : undefined,
      look: async (_integration, _event, _cursor, filter) => {
        const path = `/repos/${filter?.repository ?? ""}/actions/runs?per_page=10`;
        const first = sent++ === 0;
        const answer = await github.api.call("GET", path);
        if (laterFirst && first) for (let wait = 0; wait < 20; wait++) await Promise.resolve();
        const limited = githubLimitOf(answer, "GET", path, now);
        if (limited) throw limited;
        return { cursor: JSON.stringify({ since: "2026-12-20T10:00:00Z" }), items: [] };
      },
    },
  });
  for (const repository of RULES)
    scheduler.create(
      { kind: "event", integration: "github", event: listened.event, filter: { repository } },
      "Main's run: {{events}}",
      true,
      repository,
    );
  let roundsAfter = 0;
  for (let tick = 0; tick < 240 && roundsAfter < 2; tick++) {
    now += TICK;
    vi.setSystemTime(now);
    const before = looks.length;
    sent = 0;
    scheduler.tick(now);
    await scheduler.settled();
    if (left.length === 0 && looks.length > before) roundsAfter += 1;
  }
  db.close();
  return looks;
}

describe("waits on GitHub's rate limit (INF-16087)", () => {
  // Each check is split by its first answer to keep every test inside the
  // in-memory budget (docs/test-cohorts.md).
  it.each(ANSWERS)(
    "never reads a watched run before GitHub's time or the doubling wait, nor ends the watch, in every case up to four answers starting with %s",
    async (first) => {
      const broken: string[] = [];
      let cases = 0;
      for (const sequence of sequences(ANSWERS, 4, [first])) {
        cases += 1;
        const { reads, outcomes } = await watchCase(sequence);
        const name = sequence.join(" ");
        if (reads.length !== sequence.length + 1 || reads.at(-1)?.answer !== "ends")
          broken.push(`${name}: read ${reads.map((read) => read.answer).join(" ")}`);
        if (outcomes.join() !== "passed") broken.push(`${name}: woke with ${outcomes.join()}`);
        let inRow = 0;
        for (let i = 0; i + 1 < reads.length; i++) {
          const { at, answer } = reads[i] as { at: number; answer: Answer };
          const gap = (reads[i + 1]?.at ?? 0) - at;
          if (answer === "answers") {
            inRow = 0;
            if (gap !== TICK)
              broken.push(`${name}: read ${i + 2} came ${gap / 1000}s after an answer`);
            continue;
          }
          inRow += 1;
          const earliest = Math.max(floorAfter(inRow), namedAfter([answer as GithubLimitKind]));
          if (gap < earliest || gap > earliest + TICK)
            broken.push(
              `${name}: read ${i + 2} came ${gap / 1000}s after refusal ${inRow} in a row, earliest ${earliest / 1000}s`,
            );
        }
      }
      expect(cases).toBe(1 + 6 + 36 + 216);
      expect(broken).toEqual([]);
    },
  );

  it.each(
    LOOK_ANSWERS.flatMap((first) =>
      [false, true].map((laterFirst) => [first, laterFirst] as const),
    ),
  )(
    "never looks through a GitHub sign-in before GitHub's time or the doubling wait, for any rule on it, in every case up to three rounds starting with %s (second look settles first: %s)",
    async (first, laterFirst) => {
      const broken: string[] = [];
      let cases = 0;
      for (const sequence of sequences(LOOK_ANSWERS, 3 * RULES.length, [first])) {
        cases += 1;
        const looks = await lookCase(sequence, laterFirst);
        const name = `${sequence.join(" ")}${laterFirst ? " (second settles first)" : ""}`;
        const rounds = [...new Set(looks.map((look) => look.at))].map((at) =>
          looks.filter((look) => look.at === at),
        );
        let inRow = 0;
        for (let j = 0; j + 1 < rounds.length; j++) {
          const round = rounds[j] ?? [];
          const next = rounds[j + 1] ?? [];
          const gap = (next[0]?.at ?? 0) - (round[0]?.at ?? 0);
          const ruled = next.map((look) => look.rule).sort();
          if (ruled.join() !== RULES.join())
            broken.push(`${name}: round ${j + 2} looked for ${ruled.join()}`);
          const refusals = round
            .map((look) => look.answer)
            .filter((answer): answer is GithubLimitKind => answer !== "answers");
          if (refusals.length === 0) {
            inRow = 0;
            if (gap !== 2 * TICK)
              broken.push(`${name}: round ${j + 2} came ${gap / 1000}s after answers`);
            continue;
          }
          inRow += 1;
          const earliest = Math.max(floorAfter(inRow), namedAfter(refusals));
          if (gap < earliest || gap > Math.max(earliest, 2 * TICK) + TICK)
            broken.push(
              `${name}: round ${j + 2} came ${gap / 1000}s after refused round ${inRow} in a row, earliest ${earliest / 1000}s`,
            );
        }
        if (looks.length < sequence.length) broken.push(`${name}: only ${looks.length} looks`);
      }
      expect(cases).toBe(1 + 3 + 9 + 27 + 81 + 243);
      expect(broken).toEqual([]);
    },
  );
});
