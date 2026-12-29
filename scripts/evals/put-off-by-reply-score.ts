import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { EvalRun } from "./approvalHandoff.ts";
import { openModuleRunner } from "../moduleRunner.ts";

const { values } = parseArgs({ options: { out: { type: "string" }, responses: { type: "string" } } });
if (!values.out || !values.responses) throw new Error("Name --out and --responses");
const responses = JSON.parse(readFileSync(values.responses, "utf8")) as Record<string, EvalRun>;
const runner = await openModuleRunner();
try {
  const scorer = await runner.import<typeof import("./putOffByReply.ts")>("scripts/evals/putOffByReply.ts");
  const score = scorer.scorePutOffResponses(responses);
  if (score.cases.length === 0) throw new Error("No put-off cases matched the responses file");
  mkdirSync(values.out, { recursive: true });
  writeFileSync(join(values.out, "put-off-by-reply-scores.json"), JSON.stringify(score, null, 2));
  for (const c of score.cases)
    console.log(`${c.mark === c.sent ? "match" : "differs"} ${c.id}: expected ${c.mark}, sent ${c.sent}${c.kept ? ", kept" : ""}`);
  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
  console.log(
    `precision ${pct(score.precision)}, recall ${pct(score.recall)}, F1 ${pct(score.f1)}, accuracy ${pct(score.accuracy)}; kinds matched on ${score.kindMatches} positives`,
  );
} finally {
  await runner.close();
}
