/**
 * The daily phone check of main (docs/testing/daily-phone-run.md): every phone part on every device its row names, once
 * a day, in phone-daily.yml. It holds no merge and no release.
 *
 *   node scripts/phone-daily.ts choose   Whether this version needs the day's run (phone-daily.yml's first job).
 *   node scripts/phone-daily.ts result   What one attempt of that run found, and what follows (phone-daily-result.yml).
 *
 * Both read GITHUB_REPOSITORY and RUNS_TOKEN, and a clone with main's whole history. `choose` reads GITHUB_SHA; `result` reads RUN and
 * ATTEMPT. Plain Node type stripping, no install.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import { phoneDecision } from "./affected-phone.ts";
import { HOST_MODULES } from "./phone-card-modules.ts";
import { dealtPhoneJobs, wholeDeal } from "./phone-release-passed.ts";

export type Run = {
  id: number; head_sha: string; created_at: string; status: string; conclusion: string | null; run_attempt: number; html_url: string;
};
export type Job = {
  id: number; name: string; conclusion: string | null; runner_id: number | null; created_at: string; started_at: string; completed_at: string;
};
/** One change on main since the last full pass, and whether it changed a phone input. */
export type Merged = { commit: string; subject: string; phone: boolean };

/** The attempt after which nothing reruns: the first may end before a part starts, so a part's own rerun can be the third. */
export const LAST_ATTEMPT = 3;

/** The two workflows that run every phone part at a version of main. */
const DAILY = "phone-daily.yml";
const RELEASE = "ios-release.yml";

// GitHub answers `failure` for a job whose step passed its limit too. A cancelled job is no failure: GitHub drops one
// that waited a day for a Mac, and a person may stop one.
const failedJob = (job: { conclusion: string | null }) => job.conclusion === "failure" || job.conclusion === "timed_out";

/** The device and place in a dealt job's name, such as `job 3 of 11: iPad`. */
export const dealtLabel = (name: string) => /\((job \d+ of \d+[^)]*)\)$/.exec(name)?.[1] ?? name.split(" · ").at(-1)!;

/**
 * The passes, such as `ipad cards-share`, that a failed phone job's log says failed. A gate that reached its end names
 * them in its last words (`endPhoneGate`). One that never did names each pass it began and did not see pass. A log that
 * names none, or was not read, leaves the job itself.
 */
export function failedPasses(log: string, job: string): string[] {
  const lines = log.split("\n").map((line) => line.replace(/^\uFEFF?\S+Z /, "").trimEnd());
  for (const line of lines) {
    const named = /^Error: The phone gate failed: ([^;]+)/.exec(line);
    if (named) return named[1]!.split(", ");
  }
  const began = lines.flatMap((line) => /^(\S+ \S+): began (?:on the Mac )?at /.exec(line)?.[1] ?? []);
  const passed = new Set(lines.flatMap((line) => /^(\S+ \S+): ended with 0 after /.exec(line)?.[1] ?? []));
  const open = [...new Set(began)].filter((pass) => !passed.has(pass));
  return open.length ? open : [`${dealtLabel(job)} (its log names no part)`];
}

export type Verdict = { act: "pass" | "flake" | "unsettled" | "rerun" | "break"; parts: string[] };

/**
 * What follows an attempt, from what failed in it and in each attempt before it. A part is broken once it failed in two
 * attempts, its first failure and its rerun. A part that failed only once is rerun, unless another is already broken or
 * the attempts are used up. `whole` says every phone job passed by this attempt.
 */
export function verdict(attempts: readonly (readonly string[])[], whole: boolean): Verdict {
  const now = attempts.at(-1) ?? [];
  const before = new Set(attempts.slice(0, -1).flat());
  const broken = now.filter((part) => before.has(part));
  if (broken.length) return { act: "break", parts: broken };
  if (now.length) return { act: attempts.length < LAST_ATTEMPT ? "rerun" : "unsettled", parts: [...now] };
  if (!whole) return { act: "unsettled", parts: [] };
  return before.size ? { act: "flake", parts: [...before] } : { act: "pass", parts: [] };
}

export type Checked = { run: Run; release: boolean; passed: boolean; ran: boolean };

/** Whether a run dealt every part, and whether every dealt job passed, or ran to a pass or a failure. */
export function readDeal(jobs: readonly Job[]): { passed: boolean; ran: boolean } {
  const dealt = dealtPhoneJobs(jobs);
  const whole = wholeDeal(dealt) > 0;
  return {
    passed: whole && dealt.every(({ job }) => job.conclusion === "success"),
    ran: whole && dealt.every(({ job }) => job.conclusion === "success" || failedJob(job)),
  };
}

export type Choice = { run: boolean; why: string };

/**
 * Whether the day's run is needed at `source`. `inputs` gives the phone inputs changed since a commit, or undefined
 * when that cannot be read, which runs the day.
 */
export function chooseDay(source: string, last: Checked | undefined, released: Checked | undefined,
  inputs: (since: string) => readonly string[] | undefined): Choice {
  if (released) return { run: false, why: `Phone release run ${released.run.id} already ran every part at ${source}` };
  if (!last) return { run: true, why: "No earlier run of every part on main passed" };
  const since = `the last full pass, run ${last.run.id} at ${last.run.head_sha}`;
  const changed = inputs(last.run.head_sha);
  if (!changed) return { run: true, why: `The changes since ${since}, could not be read` };
  return changed.length ? { run: true, why: `${changed.length} phone input${changed.length === 1 ? "" : "s"} changed since ${since}` }
    : { run: false, why: `No phone input changed since ${since}` };
}

const git = (args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });

// A commit holds no generated phone file (docs/testing/phone-files.md), so the sources they are written from count.
const PHONE_SOURCE_FOLDERS = ["src/shared/i18n/", ".claude/skills/infinitary-design/tokens/"];
const CARD_MODULES = JSON.parse(readFileSync(new URL(`../${HOST_MODULES}`, import.meta.url), "utf8")) as { [host: string]: string[] };
const PHONE_SOURCE_FILES = new Set(["docs/contract.json", ...Object.values(CARD_MODULES).flat()]);

/** The phone inputs that differ between two versions. An edit to comments alone counts here, unlike on a branch. */
export function phoneInputs(from: string, to: string): string[] {
  const paths = git(["diff", "--name-only", "--no-renames", "-z", from, to]).split("\0").filter(Boolean);
  const inputs = new Set(phoneDecision(paths).reasons);
  return paths.filter((path) => inputs.has(path) || PHONE_SOURCE_FILES.has(path) || PHONE_SOURCE_FOLDERS.some((folder) => path.startsWith(folder)));
}

/** Each change merged after `from`, up to `to`, newest first. */
export function mergedSince(from: string, to: string): Merged[] {
  return git(["log", "--no-merges", "--format=%H%x09%s", `${from}..${to}`]).split("\n").filter(Boolean).map((line) => {
    const [commit, ...subject] = line.split("\t");
    return { commit: commit!, subject: subject.join("\t"), phone: phoneInputs(`${commit}^`, commit!).length > 0 };
  });
}

/** GitHub's Actions record of this project. A server error is asked again. */
export function actionsRecord({ repo, token, api = "https://api.github.com", pause = 5_000 }: {
  repo: string; token: string; api?: string; pause?: number;
}) {
  const ask = async (path: string, init: { method?: string } = {}): Promise<Response> => {
    for (let left = 2; ; left--) {
      const answer = await fetch(`${api}/repos/${repo}/actions${path}`, {
        ...init,
        headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
        signal: AbortSignal.timeout(60_000),
      }).catch((error: Error) => { if (left) return undefined; throw error; });
      if (answer?.ok) return answer;
      if (!left || (answer && answer.status < 500)) throw new Error(`GitHub answered ${answer?.status} for ${path}`);
      await wait(pause);
    }
  };
  const json = async <T>(path: string) => (await (await ask(path)).json()) as T;
  const jobs = async (path: string) => {
    const all: Job[] = [];
    for (let page = 1; ; page++) {
      const { jobs: some } = await json<{ jobs: Job[] }>(`${path}?per_page=100&page=${page}`);
      all.push(...some);
      if (some.length < 100) return all;
    }
  };
  return {
    runs: async (workflow: string) => (await json<{ workflow_runs: Run[] }>(`/workflows/${workflow}/runs?branch=main&per_page=100`)).workflow_runs,
    run: (id: number) => json<Run>(`/runs/${id}`),
    /** Each job's newest attempt. */
    jobs: (id: number) => jobs(`/runs/${id}/jobs`),
    attemptJobs: (id: number, attempt: number) => jobs(`/runs/${id}/attempts/${attempt}/jobs`),
    log: async (job: number) => (await ask(`/jobs/${job}/logs`)).text(),
    rerunFailed: async (id: number) => { await ask(`/runs/${id}/rerun-failed-jobs`, { method: "POST" }); },
  };
}
type Record = ReturnType<typeof actionsRecord>;

/** The newest run on main that passed every part before `source`, and a release run that ran every part at it. */
async function earlierChecks(record: Record, source: string): Promise<{ last?: Checked; released?: Checked }> {
  const listed = [...(await record.runs(DAILY)).map((run) => ({ run, release: false })), ...(await record.runs(RELEASE)).map((run) => ({ run, release: true }))]
    .toSorted((one, other) => other.run.created_at.localeCompare(one.run.created_at));
  const found: { last?: Checked; released?: Checked } = {};
  for (const { run, release } of listed) {
    if (found.last && run.head_sha !== source) continue;
    try { git(["merge-base", "--is-ancestor", run.head_sha, source]); } catch { continue; }
    const check = { run, release, ...readDeal(await record.jobs(run.id)) };
    if (check.passed) found.last ??= check;
    if (release && run.head_sha === source && check.ran) found.released ??= check;
  }
  return found;
}

const minutes = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 60_000;
const said = (value: number) => value < 90 ? `${Math.round(value)} minute${Math.round(value) === 1 ? "" : "s"}` : `${(value / 60).toFixed(1)} hours`;

/** What the run took: its phone jobs that reached a Mac, their Mac time, and each one's wait for its Mac. A rerun lists
 * the jobs it kept again, with the times they first ran, so a job that started before its listing is left out. */
export function took(attempts: readonly (readonly Job[])[]): string {
  const ran = attempts.flatMap((jobs) => dealtPhoneJobs(jobs).map(({ job }) => job))
    .filter((job) => job.runner_id && Date.parse(job.started_at) >= Date.parse(job.created_at));
  if (!ran.length) return "No phone job reached a Mac.";
  const waits = ran.map((job) => minutes(job.created_at, job.started_at)).toSorted((one, other) => one - other);
  const total = ran.reduce((sum, job) => sum + minutes(job.started_at, job.completed_at), 0);
  return `${ran.length} phone jobs took ${said(total)} of Mac time. The first reached a Mac after ${said(waits[0]!)}, `
    + `the middle one after ${said(waits[Math.floor(waits.length / 2)]!)} and the last after ${said(waits.at(-1)!)}.`;
}

/** The words of a break: each part and device, then the changes that can have caused it. */
export function breakWords(parts: readonly string[], run: Run, since: Run | undefined, merged: readonly Merged[]): string[] {
  const phone = merged.filter((each) => each.phone);
  const other = merged.length - phone.length;
  return [
    `These failed at ${run.head_sha} and failed again when rerun (${run.html_url}):`,
    ...parts.map((part) => `- ${part}`),
    ...(since ? [
      `Merged since the last full pass, run ${since.id} at ${since.head_sha}, and changing a phone input:`,
      ...(phone.length ? phone.map((each) => `- ${each.commit.slice(0, 11)} ${each.subject}`) : ["- none"]),
      ...(other ? [`${other} more changed no phone input: git log ${since.head_sha.slice(0, 11)}..${run.head_sha.slice(0, 11)}`] : []),
    ] : ["No earlier full pass was found, so no change is named."]),
  ];
}

// The words go to the log as well as the page, since the log is what a task started by a red run reads.
function say(lines: readonly string[]) {
  console.log(lines.join("\n"));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n\n`);
}

async function choose(record: Record, source: string) {
  let choice: Choice;
  // An unread record is no reason to skip: the run costs Mac time and risks nothing.
  try {
    const { last, released } = await earlierChecks(record, source);
    choice = chooseDay(source, last, released, (since) => { try { return phoneInputs(since, source); } catch { return undefined; } });
  } catch (error) {
    choice = { run: true, why: `Earlier runs could not be read (${(error as Error).message})` };
  }
  say([`${choice.why}, so ${choice.run ? "every phone part runs" : "nothing runs today"}.`]);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `run=${choice.run}\n`);
}

async function result(record: Record, id: number, attempt: number, pause: number) {
  // The run's own last job asks for this reading, so the run is still ending.
  let run = await record.run(id);
  for (let left = 60; left && run.run_attempt === attempt && run.status !== "completed"; left--) {
    await wait(pause);
    run = await record.run(id);
  }
  if (run.run_attempt !== attempt) return say([`Attempt ${attempt} of run ${id} was followed by attempt ${run.run_attempt}, which has its own reading.`]);
  if (run.status !== "completed") throw new Error(`Run ${id} has not ended`);
  const attempts = await Promise.all(Array.from({ length: attempt }, (_, at) => record.attemptJobs(id, at + 1)));
  const failures = await Promise.all(attempts.map(async (jobs) => {
    const dealt = dealtPhoneJobs(jobs).map(({ job }) => job);
    // With no phone job dealt, whatever stopped the run before them is the failure.
    const failed = (dealt.length ? dealt : jobs).filter(failedJob);
    return (await Promise.all(failed.map(async (job) =>
      failedPasses(await record.log(job.id).catch(() => ""), job.name)))).flat();
  }));
  const now = attempts.at(-1)!;
  const { act, parts } = verdict(failures, readDeal(now).passed);
  const spent = took(attempts);
  const listed = parts.map((part) => `- ${part}`);
  if (act === "pass") return say([`Every phone part passed at ${run.head_sha}.`, spent]);
  if (act === "flake") return say([`Every phone part passed at ${run.head_sha}, these only when rerun:`, ...listed, spent]);
  if (act === "rerun") {
    await record.rerunFailed(id);
    return say([`These failed at ${run.head_sha}, and each runs once more:`, ...listed, spent]);
  }
  if (act === "unsettled") {
    say([`This run is no full pass of ${run.head_sha}, and shows no part failing twice. The next day's run covers it.`, ...listed, spent]);
    console.log("::warning title=The daily phone check did not finish::The next day's run covers it.");
    return;
  }
  const last = (await earlierChecks(record, run.head_sha)).last?.run;
  say([...breakWords(parts, run, last, last ? mergedSince(last.head_sha, run.head_sha) : []), spent]);
  console.log(`::error title=A phone part broke on main::${parts.join(", ")}`);
  process.exitCode = 1;
}

async function main() {
  const { GITHUB_REPOSITORY: repo, RUNS_TOKEN: token, GITHUB_API_URL: api, GITHUB_SHA: source, RUN: run, ATTEMPT: attempt } = process.env;
  if (!repo || !token) throw new Error("GITHUB_REPOSITORY and RUNS_TOKEN are required");
  const pause = Number(process.env.PAUSE_MS || 10_000);
  const record = actionsRecord({ repo, token, pause, ...(api ? { api } : {}) });
  const command = process.argv[2];
  if (command === "choose" && source) return choose(record, source);
  if (command === "result" && Number(run) > 0 && Number(attempt) > 0) return result(record, Number(run), Number(attempt), pause);
  throw new Error("Usage: phone-daily.ts choose (with GITHUB_SHA) or result (with RUN and ATTEMPT)");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
