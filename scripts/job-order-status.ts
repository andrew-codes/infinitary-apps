import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchVersion, githubApi, type Run, tokenEnv } from "./change-status.ts";

/**
 * Says whether the job order stand-ins run on this version
 * (docs/testing/job-order.md).
 *
 *   node scripts/job-order-status.ts --base <change base>
 *
 * ci.yml's code checks: writes `run=true` to the step's outputs when the
 * change touches what the check reads, unless the stand-ins passed at an
 * earlier version of the branch where all of it was the same. About 55 small
 * jobs each wait for a machine, and 15 of a day's 17 runs repeated a pass
 * (INF-20199). Nothing after the branch check runs them, so every doubt runs
 * them again.
 *
 * No package is imported: it runs before the install.
 */

const CI = ".github/workflows/ci.yml";

/** ci.yml's last job order job, after what started the run. */
export const JOB = " · Job order (Linux)";

/**
 * The scripts the check runs, this one included, with each file they import.
 * The stand-ins themselves are matched by name, and ci.yml by its parts.
 */
export const SCRIPTS = [
  "scripts/generate-job-order.ts",
  "scripts/check-job-order.ts",
  "scripts/github-errors.ts",
  "scripts/job-order-status.ts",
  "scripts/change-status.ts",
];

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

/**
 * ci.yml's job order parts: the step that runs this script, its output, the
 * job-order-* jobs and the job-order job. Each runs from its first line
 * through the last deeper line before the next key or item. YAML lets a comment
 * inside a block stand at any indent, so one ends no block; the comment above
 * the next job has no deeper line after it and is not part of this one. A
 * shape this does not know, and a YAML alias, whose text stands elsewhere in
 * the file, give the whole file.
 */
export function jobOrderParts(yaml: string): string {
  const lines = yaml.split("\n");
  const indent = (line: string) => line.search(/\S/);
  const block = (start: number) => {
    const first = indent(lines[start] ?? "");
    let end = start + 1;
    for (let at = end; at < lines.length; at++) {
      const line = lines[at] ?? "";
      if (line.trim() === "") continue;
      if (indent(line) > first) end = at + 1;
      else if (!line.trim().startsWith("#")) break;
    }
    return lines.slice(start, end).join("\n");
  };
  const blocks = (first: RegExp) => lines.flatMap((line, at) => (first.test(line) ? [block(at)] : []));
  const steps = blocks(/^ {6}- /).filter((step) => /^ {6}(- | {2})id: job-order$/m.test(step));
  const outputs = blocks(/^ {6}job-order: /);
  const jobs = blocks(/^ {2}["']?job-order/);
  const parts = [...outputs, ...steps, ...jobs].join("\n");
  const known = steps.length === 1 && outputs.length === 1 && jobs.some((job) => job.startsWith("  job-order:\n"));
  return known && !/(^|[\s[{,])\*\w/m.test(parts) ? parts : yaml;
}

/** What the check reads that differs between two versions, read tree to tree. */
export function jobOrderChanges(base: string, head: string, root = ROOT, env?: NodeJS.ProcessEnv): string[] {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 });
  const changed = git("diff", "--name-only", "--no-renames", "-z", base, head).split("\0").filter(Boolean);
  return changed.filter((file) => {
    if (file !== CI) return SCRIPTS.includes(file) || /^\.github\/workflows\/.*job-order/.test(file);
    const at = (version: string) => jobOrderParts(git("show", `${version}:${CI}`));
    return at(base) !== at(head);
  });
}

type BranchRun = Run & { event: string };
type Job = { name: string; conclusion: string | null };

/**
 * Whether a run proves the job order of its own version. A pull request's run
 * checks a merge commit, which its head_sha does not name.
 */
export function proves(run: Pick<BranchRun, "event" | "conclusion">, jobs: readonly Job[]): boolean {
  return (
    ["push", "workflow_dispatch"].includes(run.event) &&
    run.conclusion === "success" &&
    jobs.some((job) => job.name.endsWith(JOB) && job.conclusion === "success")
  );
}

/**
 * The newest pass on the branch, when nothing the check reads changed since.
 * The runs between that kept a pass skipped the stand-ins, so they are passed over.
 */
async function keptPass(
  branch: string,
  head: string,
  env: NodeJS.ProcessEnv,
  { token, call }: ReturnType<typeof githubApi>,
): Promise<string | undefined> {
  const { workflow_runs: runs = [] } = (await call(
    "GET",
    `/actions/workflows/ci.yml/runs?branch=${encodeURIComponent(branch)}&per_page=30`,
  )) as { workflow_runs?: BranchRun[] };
  for (const run of runs) {
    if (run.conclusion !== "success") continue;
    const jobs: Job[] = [];
    // A run with stand-ins holds more jobs than one page lists.
    for (let page = 1; jobs.length === (page - 1) * 100; page++) {
      const read = (await call("GET", `/actions/runs/${run.id}/jobs?per_page=100&page=${page}`)) as { jobs?: Job[] };
      if (!read.jobs?.length) break;
      jobs.push(...read.jobs);
    }
    if (!proves(run, jobs)) continue;
    if (!fetchVersion(ROOT, run.head_sha, token)) {
      console.log(`The passed version ${run.head_sha} can no longer be fetched, so its pass cannot be read.`);
      return undefined;
    }
    const since = jobOrderChanges(run.head_sha, head, ROOT, env);
    if (since.length === 0) return `The job order passed at ${run.head_sha.slice(0, 7)}, and nothing it reads changed since: ${run.html_url}`;
    console.log(`The pass at ${run.head_sha} does not hold; changed since:\n${since.join("\n")}`);
    return undefined;
  }
  return undefined;
}

async function decide(base: string): Promise<void> {
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  // The blobless checkout fetches ci.yml's old versions on demand, so these reads carry the run's token.
  const env = process.env.GITHUB_TOKEN ? tokenEnv(process.env.GITHUB_TOKEN) : process.env;
  const files = jobOrderChanges(base, head, ROOT, env);
  if (files.length === 0) {
    console.log("The change edits nothing the job order check reads, so no stand-in runs.");
    return;
  }
  console.log(`The change edits what the job order check reads:\n${files.join("\n")}`);
  const branch = process.env.GITHUB_REF_NAME;
  // A pull request's version is a merge commit no earlier run names.
  if (branch && process.env.GITHUB_EVENT_NAME !== "pull_request") {
    try {
      const kept = await keptPass(branch, head, env, githubApi());
      if (kept) {
        console.log(`::notice title=Job order kept::${kept}`);
        return;
      }
    } catch (error) {
      console.log(`Could not read an earlier pass, so none holds: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  console.log("The stand-ins run on this version.");
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, "run=true\n");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [flag, base] = process.argv.slice(2);
  if (flag !== "--base" || !base) throw new Error("Name the change's base: --base <ref>");
  await decide(base);
}
