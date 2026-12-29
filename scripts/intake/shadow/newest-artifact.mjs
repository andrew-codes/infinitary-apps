/**
 * Prints the id of the newest run artifact of one name that one workflow's own run on main made and
 * that has not expired, or nothing (docs/outside-intake.md, "On GitHub"): the list step's day ledger
 * and window, and the hand-off's previous list.
 */

import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gitHubReader } from "./github.mjs";

/**
 * Whether `run` is `workflow`'s own on this repository's main. An outside pull request's run
 * is listed as this repository's, can run an edited copy of this workflow's file and can come from a
 * branch called main; only its head repository, the fork, and its event tell it apart. The run's
 * conclusion is left out on purpose: a failed run's ledger still counts the batches it started, and its cursor
 * holds the batches it finished. GitHub documents a run's path as one that may end in "@"
 * and a ref.
 */
export const isOwnRun = (run, workflow) =>
  run.path.split("@")[0] === `.github/workflows/${workflow}` &&
  run.head_branch === "main" &&
  run.head_repository?.id === run.repository.id &&
  run.event !== "pull_request";

/**
 * The artifacts still kept, newest made first. GitHub lists artifacts by id, and ids do not follow
 * creation: on 2026-12-24 one sorted below another made 46 minutes before it.
 */
export const newestFirst = (rows) =>
  rows.filter((row) => !row.expired && row.workflow_run).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));

/**
 * The newest unexpired artifact named `name` from the own runs on main of `workflow`, a file name,
 * or null. It reads every page, since the newest can sit on any.
 */
export async function newestArtifact(gh, name, workflow) {
  const rows = await gh.readAll(`/{repo}/actions/artifacts?name=${encodeURIComponent(name)}&per_page=100`, {
    key: "artifacts",
  });
  for (const row of newestFirst(rows)) if (isOwnRun(await gh.read(`/{repo}/actions/runs/${row.workflow_run.id}`), workflow)) return row;
  return null;
}

async function main() {
  const { values } = parseArgs({ options: { name: { type: "string" }, workflow: { type: "string" }, repository: { type: "string", default: process.env.GITHUB_REPOSITORY } } });
  if (!values.name || !values.workflow) {
    console.error("Usage: newest-artifact.mjs --name NAME --workflow FILE.yml [--repository OWNER/REPO]");
    process.exit(2);
  }
  const gh = gitHubReader({ repository: values.repository, token: process.env.GITHUB_TOKEN });
  const newest = await newestArtifact(gh, values.name, values.workflow);
  // Standard output holds only the id, which the workflow reads; the log gets the rest.
  console.error(newest ? `${values.name}: ${newest.id}, created ${newest.created_at} by run ${newest.workflow_run.id}` : `${values.name}: none kept`);
  if (newest) console.log(newest.id);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(2);
  });
}
