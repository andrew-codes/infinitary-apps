/**
 * Reads one batch's items for the shadow's reader, with no model (docs/outside-intake.md, "What a
 * round reads"). Only the reader ever sees this file: the drafter, the judge and the checker run in
 * other jobs that never download it.
 */

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { readMethodTemplates } from "../draft-check.mjs";
import { isBotCrewReply } from "../outside.mjs";
import { newestOutsideAct } from "./gate.mjs";
import { gitHubReader } from "./github.mjs";

export const REQUIRED_STATUSES = ["Contributor License Agreement", "PR raised with Infinitary's Careful review"];
const NEWEST_COMMENTS = 20;
/** Long words cost the reader allowance and add nothing a digest can carry. */
const BODY_CHARS = 20_000;
const COMMENT_CHARS = 6_000;
const PATCH_CHARS = 4_000;
const FILE_PAGES = 3;

const clip = (text, size) => {
  const value = String(text ?? "");
  return value.length > size ? `${value.slice(0, size)}\n[cut at ${size} characters]` : value;
};
const isBot = (user) => user?.type === "Bot" || /\[bot\]$/.test(user?.login ?? "");

/**
 * Reads every item of `numbers` as "What a round reads" says; an item it cannot read is named.
 * `actAt` is the newest outside act among everything read, older comments than the reader gets too.
 */
export async function fetchItems(gh, numbers) {
  const permissions = new Map();
  const canWrite = async (user) => {
    if (!user?.login || isBot(user)) return false;
    if (!permissions.has(user.login)) {
      const answer = await gh.read(`/{repo}/collaborators/${encodeURIComponent(user.login)}/permission`);
      permissions.set(user.login, ["admin", "write"].includes(answer.permission));
    }
    return permissions.get(user.login);
  };
  const { crewmateLine } = readMethodTemplates();
  const items = [];
  const unread = [];
  for (const number of numbers) {
    try {
      const issue = await gh.read(`/{repo}/issues/${number}`);
      const all = await gh.readAll(`/{repo}/issues/${number}/comments?per_page=100`, { maxPages: 10 });
      const facts = [];
      for (const { user, created_at: createdAt } of all) facts.push({ bot: isBot(user), canWrite: await canWrite(user), createdAt });
      const comments = [];
      for (const comment of all.slice(-NEWEST_COMMENTS)) {
        comments.push({
          author: comment.user?.login ?? "",
          bot: isBot(comment.user),
          canWrite: await canWrite(comment.user),
          ...(isBotCrewReply(comment, crewmateLine) ? { crewReply: true } : {}),
          createdAt: comment.created_at,
          body: clip(comment.body, COMMENT_CHARS),
        });
      }
      const item = {
        number,
        kind: issue.pull_request ? "pull" : "issue",
        state: issue.state,
        title: clip(issue.title, 500),
        author: issue.user?.login ?? "",
        authorCanWrite: await canWrite(issue.user),
        labels: (issue.labels ?? []).map((label) => (typeof label === "string" ? label : label.name)),
        createdAt: issue.created_at,
        actAt: newestOutsideAct({ createdAt: issue.created_at, comments: facts }),
        body: clip(issue.body, BODY_CHARS),
        commentCount: all.length,
        comments,
      };
      if (issue.pull_request) item.pull = await readPull(gh, number, all);
      items.push(item);
    } catch (error) {
      unread.push({ number, reason: error.message });
    }
  }
  return { items, unread, reads: gh.calls };
}

/**
 * Whether GitHub says a pull request conflicts with its base: null when it has not worked it out or
 * will not say, as for a draft. The first read of a changed pull request only starts that work, so
 * an unknown one is read once more, after the pull request's other reads.
 */
async function conflictsOf(gh, number, pull) {
  const known = (state) => state !== undefined && state !== "unknown";
  const { mergeable_state: state } = known(pull.mergeable_state) ? pull : await gh.read(`/{repo}/pulls/${number}`);
  return !known(state) || state === "draft" ? null : state === "dirty";
}

/** A pull request's facts; its words only once both required statuses pass. */
async function readPull(gh, number, comments) {
  const pull = await gh.read(`/{repo}/pulls/${number}`);
  const head = pull.head?.sha ?? "";
  const status = await gh.read(`/{repo}/commits/${head}/status`);
  const statuses = Object.fromEntries(
    REQUIRED_STATUSES.map((context) => [context, status.statuses?.find((s) => s.context === context)?.state ?? "missing"]),
  );
  const facts = { head, statuses, maintainerCanModify: Boolean(pull.maintainer_can_modify) };
  if (!REQUIRED_STATUSES.every((context) => statuses[context] === "success")) return { ...facts, conflicts: await conflictsOf(gh, number, pull), read: false };
  const files = await gh.readAll(`/{repo}/pulls/${number}/files?per_page=100`, { maxPages: FILE_PAGES });
  const checkRuns = await gh.read(`/{repo}/commits/${head}/check-runs?per_page=100`);
  const waiting = await gh.read(`/{repo}/actions/runs?head_sha=${head}&status=action_required&per_page=100`);
  const note = [...comments].reverse().find((c) => /^<!-- failed-checks /.test(c.body ?? ""));
  const conflicts = await conflictsOf(gh, number, pull);
  return {
    ...facts,
    conflicts,
    read: true,
    description: clip(pull.body, BODY_CHARS),
    files: files.map((file) => ({
      path: file.filename,
      status: file.status,
      additions: file.additions,
      deletions: file.deletions,
      patch: file.patch === undefined ? null : clip(file.patch, PATCH_CHARS),
    })),
    filesCut: files.length >= FILE_PAGES * 100,
    checks: (checkRuns.check_runs ?? []).map((run) => ({ name: run.name, status: run.status, conclusion: run.conclusion })),
    runsWaiting: (waiting.workflow_runs ?? []).map((run) => run.id),
    failedCheckNote: note ? note.body.split("\n", 1)[0] : null,
  };
}

async function main() {
  const { values } = parseArgs({ options: { items: { type: "string" }, out: { type: "string" } } });
  if (!values.items || !values.out) {
    console.error("Usage: fetch-items.mjs --items 12,34 --out FILE");
    process.exit(2);
  }
  const numbers = values.items.split(",").map(Number);
  const gh = gitHubReader({ repository: process.env.GITHUB_REPOSITORY, token: process.env.GITHUB_TOKEN });
  const result = await fetchItems(gh, numbers);
  writeFileSync(values.out, `${JSON.stringify(result)}\n`);
  console.log(`Read ${result.items.length} items with ${result.reads} reads; could not read: ${result.unread.map((u) => u.number).join(", ") || "none"}.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(2);
  });
}
