/**
 * Requested checks nobody needs any more (docs/testing/ended-requests.md).
 *
 * A check a task branch requests by hand waits in line for a machine for up to a day. A newer request of the same
 * selection replaces it (.github/actions/replace-older-request), but a branch whose change merged never asks again,
 * and its task has closed, so nobody is left to cancel the run: its jobs kept their places in the phone Macs' line.
 *
 * Two callers end such a run, and both go by the same two readings here: `requestedCheck`, which runs may be ended at
 * all, and `onlyWaiting`, which never touches a run with a job at work.
 *
 * - `ended-requests.yml`, on every push to main, ends the waiting requests of each branch whose change main holds.
 * - `node scripts/ended-requests.mjs <the run's address>`, which a crewmate registers as its task's stop when it
 *   requests a check, ends that one run when the task closes any other way.
 */

import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The checks a task branch requests by hand whose newer request replaces an older one. */
export const REQUESTED = Object.freeze(["phone.yml", "android.yml", "journeys.yml", "verify.yml"]);

/** Every state in which GitHub lists a run that has not ended. */
const LIVE = Object.freeze(["queued", "in_progress", "waiting", "pending", "requested"]);

/** A run's workflow file; GitHub adds the ref after an @ on some answers. */
const fileOf = (run) => String(run.path).split("@")[0].split("/").at(-1);

/**
 * Whether `run` is a check requested by hand on a task's or a diagnostic branch, the only kind ended here. A run on
 * main or a batch's branch, and every run of a release, an alpha, a batch or a push, is somebody else's.
 */
export function requestedCheck(run, defaultBranch) {
  return (
    run.event === "workflow_dispatch" &&
    run.status !== "completed" &&
    REQUESTED.includes(fileOf(run)) &&
    Boolean(run.head_branch) &&
    run.head_branch !== defaultBranch &&
    !run.head_branch.startsWith("infinitary-batch/")
  );
}

/** Whether a run still has a job waiting and none at work, so ending it stops nothing that started. */
export function onlyWaiting(jobs) {
  return jobs.some((job) => job.status !== "completed") && !jobs.some((job) => job.status === "in_progress");
}

/** `git diff --raw` lines as a map from each file to the mode and version it was left at. */
function files(raw) {
  const left = new Map();
  for (const line of raw.split("\n")) {
    if (!line.startsWith(":")) continue;
    const tab = line.indexOf("\t");
    const [, mode, , version] = line.slice(1, tab).split(" ");
    left.set(line.slice(tab + 1), `${mode} ${version}`);
  }
  return left;
}

const RAW = ["--raw", "--no-abbrev", "--no-renames"];

/** Every commit `log` prints under `FORMAT`: its id, its commit time, the offset that time was written in, its message and its files. */
const FORMAT = "--format=%x00%H%x01%ct%x01%cI%x01%B%x01";
function commits(log) {
  return log
    .split("\0")
    .slice(1)
    .map((entry) => {
      const [id, seconds, written, message, raw] = entry.split("\x01");
      return { id, at: Number(seconds) * 1000, utc: /(?:Z|\+00:00)$/.test(written), message: message.trim(), files: files(raw) };
    });
}

/** The lines each of `paths` gained and lost between two commits, or null when one of them has none to compare, as a picture. */
function changedLines(git, from, to, paths) {
  const lines = [];
  let inHunk = false;
  let compared = 0;
  const diff = git(["--literal-pathspecs", "diff", "-U0", "--no-renames", "--no-color", "--no-ext-diff", "--no-textconv", from, to, "--", ...paths]);
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      inHunk = false;
      lines.push(line);
    } else if (line.startsWith("@@")) {
      if (!inHunk) compared += 1;
      inHunk = true;
    } else if (inHunk && line) lines.push(line);
  }
  return compared === paths.length ? lines.join("\n") : null;
}

/**
 * The commit of `main` that carries the change on the branch at `head`, and when it was made, or null.
 *
 * A batch squashes each change into one commit, so the branch's own commits never reach main and only the content
 * tells. The change is what the branch adds over the commit it was built on: where it left main, or the batch or
 * practice version it was rebuilt on (docs/forge.md, "A change rebuilt while it waits"), whose commits carry other
 * tasks' changes. Those versions' refs are gone once the batch merged, so the newest of the branch's commits with a
 * main commit's message, written by the app (always at offset +0000), is that version. A branch that adds nothing
 * over it, such as one that reproduces a fault at main's own version, has no change to have landed.
 *
 * Main carries the change when one commit leaves every file the branch changed as the branch has it, or, where another
 * change edited the same file, gains and loses the same lines. Generated files are left out, since a batch writes them
 * again. Anything else reads as not landed: a missed branch only keeps its place in line.
 */
export function landing(git, main, head) {
  let left;
  try {
    left = git(["merge-base", main, head]).trim();
  } catch (error) {
    // Git's answer for no history in common; anything else, such as a version it does not hold, is a failure.
    if (error.status === 1) return null;
    throw error;
  }
  const landed = commits(git(["log", "--no-merges", ...RAW, FORMAT, `${left}..${main}`]));
  const messages = new Set(landed.map((commit) => commit.message));
  const version = commits(git(["log", "--first-parent", FORMAT, `${left}..${head}`])).find(
    (commit) => commit.utc && messages.has(commit.message),
  );
  const from = version?.id ?? left;
  const changed = files(git(["diff-tree", "-r", ...RAW, from, head]));
  const marks = changed.size > 0 ? git(["check-attr", `--source=${main}`, "linguist-generated", "--", ...changed.keys()]) : "";
  for (const line of marks.split("\n")) {
    const mark = ": linguist-generated: ";
    const at = line.lastIndexOf(mark);
    if (at > 0 && ["set", "true"].includes(line.slice(at + mark.length))) changed.delete(line.slice(0, at));
  }
  if (changed.size === 0) return null;
  const mode = (state) => state?.split(" ")[0];
  for (const commit of landed) {
    if (![...changed].every(([path, state]) => mode(commit.files.get(path)) === mode(state))) continue;
    const others = [...changed].filter(([path, state]) => commit.files.get(path) !== state).map(([path]) => path);
    if (others.length > 0) {
      const own = changedLines(git, from, head, others);
      if (own === null || own !== changedLines(git, `${commit.id}^`, commit.id, others)) continue;
    }
    return { commit: commit.id, at: commit.at };
  }
  return null;
}

/**
 * What to do with each requested check in `runs` once `main` holds its branch's change: every run the change's landing
 * left behind, with the commit that landed it. `heads` is every branch of the project with its version.
 *
 * Left alone, whatever main holds: a diagnostic `tmp/` branch, whose name says no task and which may study a change
 * that merged; a branch another task branch shares its version with, which may be that task's start; and a check asked
 * for after the change landed, which somebody wants for another reason.
 */
export function leftBehind({ git, main, runs, heads }) {
  const landings = new Map();
  return runs.flatMap((run) => {
    const branch = run.head_branch;
    const head = heads.get(branch);
    if (!head || branch.startsWith("tmp/")) return [];
    if ([...heads].some(([other, at]) => at === head && other !== branch && !other.startsWith("tmp/"))) return [];
    if (!landings.has(branch)) landings.set(branch, landing(git, main, head));
    const landed = landings.get(branch);
    return landed && Date.parse(run.created_at) < landed.at ? [{ run, commit: landed.commit }] : [];
  });
}

/** The branches `git ls-remote` lists, each with its version. */
const branches = (listed) =>
  new Map(
    listed
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split("\t"))
      .map(([sha, ref]) => [ref.replace("refs/heads/", ""), sha]),
  );

/**
 * The workflow's step: reads every requested check that has not ended, fetches the branches it needs without their
 * files' contents, and cancels the runs left behind. `dry` writes what it would do and cancels nothing.
 */
export async function endRequests({ github, context, core, git, dry = false }) {
  const { owner, repo } = context.repo;
  const main = context.payload.repository.default_branch;
  const runs = new Map();
  for (const status of LIVE)
    for (const run of await github.paginate(github.rest.actions.listWorkflowRunsForRepo, { owner, repo, event: "workflow_dispatch", status, per_page: 100 }))
      if (requestedCheck(run, main)) runs.set(run.id, run);
  const lines = [];
  const ended = [];
  if (runs.size > 0) {
    const heads = branches(git(["ls-remote", "origin", "refs/heads/*"]));
    const versions = new Set([main, ...[...runs.values()].map((run) => run.head_branch)].map((branch) => heads.get(branch)).filter(Boolean));
    git(["fetch", "--quiet", "--no-tags", "--filter=blob:none", "origin", ...versions]);
    for (const { run, commit } of leftBehind({ git, main: heads.get(main), runs: [...runs.values()], heads })) {
      const what = `run ${Number(run.id)} (${fileOf(run)}), whose change is on ${main} as ${commit}`;
      const jobs = await github.paginate(github.rest.actions.listJobsForWorkflowRun, { owner, repo, run_id: run.id, per_page: 100 });
      if (!onlyWaiting(jobs)) {
        lines.push(`Left ${what}: one of its jobs has started, or none waits.`);
        continue;
      }
      const waiting = jobs.filter((job) => job.status !== "completed").length;
      if (!dry) {
        try {
          await github.rest.actions.cancelWorkflowRun({ owner, repo, run_id: run.id });
        } catch (error) {
          if (error.status !== 409) throw error;
          lines.push(`Left ${what}: it ended between this reading and the cancel.`);
          continue;
        }
      }
      ended.push(run.id);
      lines.push(`${dry ? "Would cancel" : "Cancelled"} ${what}, freeing ${waiting} waiting ${waiting === 1 ? "job" : "jobs"}.`);
    }
  }
  const words = [`${runs.size} requested ${runs.size === 1 ? "check has" : "checks have"} not ended; ${ended.length} left behind by a merged change.`, ...lines];
  for (const line of words) core.info(line);
  await core.summary.addRaw(`${words.join("\n\n")}\n`).write();
  return ended;
}

/**
 * Git in an empty repository of its own in `folder`, beside the step's checkout, whose shallow history would hide where
 * a branch left main. The token rides each call's environment, never the saved config.
 */
export function projectGit({ folder, url, token }) {
  const auth = Buffer.from(`x-access-token:${token}`).toString("base64");
  const env = {
    ...process.env,
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: `http.${new URL(url).origin}/.extraheader`,
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${auth}`,
  };
  const git = (args) => execFileSync("git", ["-C", folder, ...args], { encoding: "utf8", env, maxBuffer: 1024 * 1024 * 1024 });
  execFileSync("git", ["init", "--quiet", folder]);
  git(["remote", "add", "origin", url]);
  return git;
}

const RUN_ADDRESS = /^https:\/\/(?:github\.com|api\.github\.com\/repos)\/([\w.-]+\/[\w.-]+)\/actions\/runs\/(\d+)$/;

/** The stop a task registers with its request: cancels that run when it is a requested check whose jobs all still wait. */
export function endRequest(address, gh) {
  const [, repository, id] = RUN_ADDRESS.exec(address) ?? [];
  if (!id) throw new Error(`Name the run by its address, such as https://github.com/owner/project/actions/runs/123; got ${address}`);
  const at = `repos/${repository}/actions/runs/${id}`;
  const run = JSON.parse(gh(["api", at]));
  if (run.status === "completed") return `Run ${id} has ended already.`;
  if (!requestedCheck(run, JSON.parse(gh(["api", `repos/${repository}`])).default_branch))
    return `Left run ${id}: it is not a check requested on a task's branch.`;
  const jobs = JSON.parse(gh(["api", "--paginate", "--slurp", `${at}/jobs?per_page=100`])).flatMap((page) => page.jobs);
  if (!onlyWaiting(jobs)) return `Left run ${id}: one of its jobs has started, or none waits.`;
  gh(["api", "--method", "POST", `${at}/cancel`]);
  return `Cancelled run ${id}, whose jobs were all still waiting.`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const gh = (args) => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  try {
    console.log(endRequest(process.argv[2] ?? "", gh));
  } catch (error) {
    // The app keeps a failed stop with its task's leftovers, whose reader needs gh's own reason, such as a spent allowance.
    console.error(error.stderr || error.message);
    process.exitCode = 1;
  }
}
