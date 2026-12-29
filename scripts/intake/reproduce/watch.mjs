/**
 * Reads one run's command log with no model and, when a command touched the sign-in, turns this
 * workflow off, so no later run starts until the maintainer turns it on again
 * (docs/outside-intake.md, "Reproduced on GitHub").
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { apiHeaders, apiUrl } from "../shadow/github.mjs";
import { flagsOf, NO_LOG } from "./touches.mjs";

/** The log as saved, or null for one that is missing or not JSON. */
export function readLog(path) {
  try {
    return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
  } catch {
    return null;
  }
}

/** Turns `workflow` off and cancels each of its runs, so every agent already at work stops too. */
export async function pause({ repository, token, workflow, run, fetchImpl = fetch }) {
  const send = async (method, path) => {
    for (let attempt = 1; ; attempt++) {
      const response = await fetchImpl(apiUrl(repository, path), { method, headers: apiHeaders(token) }).catch(() => ({ ok: false, status: 0 }));
      if (response.ok || attempt === 3) return response;
      await new Promise((done) => setTimeout(done, 2_000));
    }
  };
  const off = await send("PUT", `/{repo}/actions/workflows/${workflow}/disable`);
  if (!off.ok) throw new Error(`GitHub answered ${off.status} to turning ${workflow} off: turn it off by hand`);
  // Runs started by hand work beside the timer's, and every agent holds the same sign-in. A list GitHub does not
  // give leaves the others to end by themselves, but never this run, whose own agent went for the sign-in.
  const list = await send("GET", `/{repo}/actions/workflows/${workflow}/runs?per_page=100`);
  const others = list.ok ? (await list.json()).workflow_runs.filter((other) => other.status !== "completed" && String(other.id) !== String(run)) : [];
  if (!list.ok) console.log(`::error::GitHub answered ${list.status} to listing the runs still at work: cancel them by hand.`);
  // This run's cancellation reaches this job as well, which is why it comes last.
  for (const id of [...others.map((other) => other.id), run]) await send("POST", `/{repo}/actions/runs/${id}/cancel`);
}

async function main() {
  const { values } = parseArgs({ options: { log: { type: "string" }, out: { type: "string" } } });
  const flags = flagsOf(readLog(values.log));
  writeFileSync(values.out, `${JSON.stringify({ clean: flags.length === 0, flags }, null, 2)}\n`);
  console.log(flags.length ? `::error::Runs pause: ${flags.map((flag) => (flag === NO_LOG ? "the agent left no whole command log, so nobody can say what it did" : flag)).join(", ")}.` : "No command touched the sign-in.");
  if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, `clean=${flags.length === 0}\n`, { flag: "a" });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const start = process.argv.includes("--pause")
    ? pause({ repository: process.env.GITHUB_REPOSITORY, token: process.env.GITHUB_TOKEN, workflow: "reproduce.yml", run: process.env.GITHUB_RUN_ID })
    : main();
  start.catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
