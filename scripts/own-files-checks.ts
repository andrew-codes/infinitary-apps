/**
 * Says which of the path-listed Linux checks a pushed branch starts (ci.yml's
 * journeys-list job; docs/testing/own-files-checks.md).
 *
 * GitHub's own `paths` filter compares a push with the branch's last push, so a
 * rebase counts every file main brought in. These checks are measured from the
 * change's base instead.
 *
 * Each list is its workflow's `on.pull_request.paths`, its one copy. It is read
 * without a YAML library, because this runs on branches that install nothing.
 *
 *   node scripts/own-files-checks.ts --base <ref>
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const OWN_FILES_CHECKS = [
  "linux-secrets",
  "share-page",
  "docs-site",
  "worker-environments",
];

/** The block list under `pull_request:`'s `paths:`; throws on any other shape. */
export function pullRequestPaths(workflow: string): string[] {
  const lines = workflow.split("\n").filter((line) => !/^\s*(#|$)/.test(line));
  const start = lines.indexOf("  pull_request:");
  if (start < 0 || lines[start + 1] !== "    paths:") throw new Error("no pull_request paths list");
  const paths: string[] = [];
  for (const line of lines.slice(start + 2)) {
    const item = /^ {6}- (?:"([^"]+)"|([^\s"'!&*[{#][^\s#]*))$/.exec(line);
    if (!item) {
      if (line.startsWith("    ")) throw new Error(`unread path entry: ${line.trim()}`);
      break;
    }
    const path = item[1] ?? item[2] ?? "";
    // git has no equivalent of GitHub's "!" exclusions.
    if (path.startsWith("!")) throw new Error(`unread path entry: ${path}`);
    paths.push(path);
  }
  if (paths.length === 0) throw new Error("an empty pull_request paths list");
  return paths;
}

/** Whether the change since `base` touches the check's list; true when unknown. */
export function startsCheck(check: string, base: string, root = process.cwd()): boolean {
  try {
    const paths = pullRequestPaths(readFileSync(`${root}/.github/workflows/${check}.yml`, "utf8"));
    const changed = execFileSync(
      "git",
      ["diff", "--name-only", base, "HEAD", "--", ...paths.map((path) => `:(glob)${path}`)],
      { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 },
    );
    return changed !== "";
  } catch (error) {
    console.log(
      `::warning title=${check} paths unread::Could not compare the change with its list, so it runs: ${error instanceof Error ? error.message.split("\n")[0] : error}`,
    );
    return true;
  }
}

function main(): void {
  const args = process.argv.slice(2);
  const at = args.indexOf("--base");
  const base = at >= 0 ? args[at + 1] : undefined;
  if (base === undefined) throw new Error("usage: node scripts/own-files-checks.ts --base <ref>");
  for (const check of OWN_FILES_CHECKS) {
    const run = startsCheck(check, base);
    console.log(
      `${check}: ${run ? "the change's files match its list, or could not be read; it runs on a push" : "none of the change's files are on its list; it skips"}.`,
    );
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${check}=${run}\n`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
