/**
 * Picks the issues of one batch the judge reads, with no model (docs/outside-intake.md, "On
 * GitHub"): those whose reply GitHub's side may send and every other check passes, since the judge's word changes nothing
 * about the rest and costs more of the plan than the other agents together. It hands on digests
 * alone, so the judge's job never holds a draft.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { AWAITS_JUDGE, gateBatch, mayReply } from "./gate.mjs";

/**
 * How many issues share one judge. With 5 it looked twice as often for each issue as with 20, on the
 * same input tokens, since what it read for the others stays in its context.
 */
export const ISSUES_PER_JUDGE = 5;

/** The digests a judge reads, in groups of `ISSUES_PER_JUDGE`. */
export function issuesToJudge({ digest, drafts, verdicts, releases, strategyFile }) {
  const issues = (digest?.items ?? []).filter((item) => item.kind === "issue");
  // The gate reads GitHub's own facts later; here each issue counts as open and owed its reply.
  const metas = Object.fromEntries(issues.map((item) => [item.number, { kind: "issue", state: "open", author: item.author, labels: item.labels, createdAt: item.actAt, comments: [] }]));
  const decisions = gateBatch({ batch: issues.map((item) => item.number), digest: { items: issues }, drafts, answers: null, verdicts, metas, releases, strategyFile });
  const waiting = new Set(decisions.filter((d) => mayReply(d) && d.reasons.length === 1 && d.reasons[0] === AWAITS_JUDGE).map((d) => d.number));
  const picked = issues.filter((item) => waiting.has(item.number));
  return Array.from({ length: Math.ceil(picked.length / ISSUES_PER_JUDGE) }, (_, i) => picked.slice(i * ISSUES_PER_JUDGE, (i + 1) * ISSUES_PER_JUDGE));
}

function main() {
  const { values } = parseArgs({ options: { digest: { type: "string" }, drafts: { type: "string" }, verdicts: { type: "string" }, releases: { type: "string" }, strategy: { type: "string" }, out: { type: "string" } } });
  if (!values.digest || !values.drafts || !values.verdicts || !values.releases || !values.strategy || !values.out) {
    console.error("Usage: judge-items.mjs --digest F --drafts F --verdicts F --releases F --strategy STRATEGY.md --out F");
    process.exit(2);
  }
  const read = (file) => JSON.parse(readFileSync(file, "utf8"));
  const groups = issuesToJudge({ digest: read(values.digest), drafts: read(values.drafts), verdicts: read(values.verdicts), releases: read(values.releases), strategyFile: values.strategy });
  writeFileSync(values.out, `${JSON.stringify({ groups }, null, 2)}\n`);
  console.log(`To judge: ${groups.flat().length} issues in ${groups.length} groups.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
