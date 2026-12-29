/**
 * The line that ties a commit on main to the outside issue it was made for (docs/outside-intake.md,
 * "The line in the commit"): `Outside-issue: #N`, with `K of M` when more changes must ship before
 * the issue is answered, and `on iPhone` or `on Android` when it is answered only once that phone
 * app is out. This reads those lines back from git; `thank-yous.mjs` and the rounds both ask it.
 */

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { appOfLine } from "./public-release.mjs";

const LINE = /^Outside-issue: #([1-9]\d*)(?: ([1-9]\d*) of ([1-9]\d*))?(?: on (iPhone|Android))?$/;
const MEANT = /^[ \t]*outside-issue[ \t]*:/i;
/** The batch's merge commit for an outside pull request carries this (`OUTSIDE_PULL_REQUEST_TRAILER`, src/core/releaseNotes/catalog.ts). */
const OUTSIDE_MERGE = "^Infinitary-Outside-Pull-Request: ";

/**
 * The lines of one commit message: `lines` read whole, and `broken`, the issues a line that starts
 * like one but reads as nothing above names, so a slip holds the reply instead of sending it early.
 */
export function readOutsideIssueLines(message) {
  const lines = [];
  const broken = [];
  for (const raw of String(message ?? "").split(/\r?\n/)) {
    if (!MEANT.test(raw)) continue;
    const read = LINE.exec(raw.trimEnd());
    const part = read?.[2] ? Number(read[2]) : null;
    const of = read?.[3] ? Number(read[3]) : null;
    if (read && !(part !== null && part > of)) lines.push({ number: Number(read[1]), part, of, app: read[4] ?? null });
    else broken.push(...[...raw.matchAll(/#([1-9]\d*)/g)].map((match) => Number(match[1])));
  }
  return { lines, broken };
}

/** Whether an issue's lines name every change it needs: with parts, each from 1 to the largest total named. */
export function isComplete(lines) {
  const total = Math.max(0, ...lines.map((line) => line.of ?? 0));
  const parts = new Set(lines.map((line) => line.part));
  return lines.length > 0 && Array.from({ length: total }, (_, i) => i + 1).every((part) => parts.has(part));
}

const gitIn = (cwd) => (args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });

/**
 * Every issue the commits reachable from `ref` name, by number: `{ lines, broken }`, each line with
 * its `commit` and when it was committed.
 *
 * An outside pull request joins main with its author's own commits behind one merge commit, and
 * anyone can type the line there, so those commits are never read; the merge commit's own words are
 * the project's. Children come first in the walk, so a merge an outside author copied into their
 * branch is already left out when it is reached, and cannot leave out main's own commits.
 */
export function outsideIssueWork({ cwd = process.cwd(), ref = "HEAD" } = {}) {
  const git = gitIn(cwd);
  const theirs = new Set();
  const merges = git(["log", "--topo-order", "--merges", `--grep=${OUTSIDE_MERGE}`, "--format=%H", ref, "--"]).split("\n").filter(Boolean);
  for (const merge of merges) {
    if (theirs.has(merge)) continue;
    for (const commit of git(["rev-list", `${merge}^2`, "--not", `${merge}^1`]).split("\n")) if (commit) theirs.add(commit);
  }
  const work = new Map();
  const of = (number) => {
    if (!work.has(number)) work.set(number, { lines: [], broken: false });
    return work.get(number);
  };
  const log = git(["log", "-i", "-E", "--grep=^[[:blank:]]*outside-issue[[:blank:]]*:", "--format=%H%x00%cI%x00%B%x1e", ref, "--"]);
  for (const entry of log.split("\x1e")) {
    const [commit, committedAt, message] = entry.trimStart().split("\0");
    if (!message || theirs.has(commit)) continue;
    const read = readOutsideIssueLines(message);
    for (const { number, ...line } of read.lines) of(number).lines.push({ ...line, commit, committedAt });
    for (const number of read.broken) of(number).broken = true;
  }
  return work;
}

function main() {
  const { values } = parseArgs({ options: { issue: { type: "string" }, ref: { type: "string", default: "origin/main" } } });
  if (!/^[1-9]\d*$/.test(values.issue ?? "")) {
    console.error("Usage: outside-issue.mjs --issue N [--ref origin/main]");
    process.exit(2);
  }
  const { lines, broken } = outsideIssueWork({ ref: values.ref }).get(Number(values.issue)) ?? { lines: [], broken: false };
  const shipped = lines.map((line) => ({ ...line, app: appOfLine(line) }));
  console.log(JSON.stringify({ issue: Number(values.issue), lines: shipped, broken, complete: !broken && isComplete(lines) }, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
