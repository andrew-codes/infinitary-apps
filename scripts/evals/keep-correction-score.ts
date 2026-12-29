import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { EvalRun } from "./approvalHandoff.ts";
import { openModuleRunner } from "../moduleRunner.ts";

const { values } = parseArgs({
  options: { out: { type: "string" }, responses: { type: "string", multiple: true } },
});
if (!values.out || !values.responses?.length) throw new Error("Name --out and --responses");
const responses: Record<string, EvalRun> = {};
for (const file of values.responses)
  for (const [id, run] of Object.entries(JSON.parse(readFileSync(file, "utf8")) as Record<string, EvalRun>)) {
    if (responses[id]) throw new Error(`Two responses files hold ${id}`);
    responses[id] = run;
  }
const runner = await openModuleRunner();
try {
  const scorer = await runner.import<typeof import("./keepCorrectionScore.ts")>(
    "scripts/evals/keepCorrectionScore.ts",
  );
  const { rows, ...scores } = scorer.scoreKeepCorrection(responses);
  if (rows.length === 0) throw new Error("The responses files hold no case");
  mkdirSync(values.out, { recursive: true });
  writeFileSync(join(values.out, "keep-correction-scores.json"), JSON.stringify({ ...scores, rows }, null, 2));
  for (const row of rows) console.log(`${row.id} ${row.ended ? row.outcome : "did not end"}: ${row.offered ?? "-"}`);
  console.log(JSON.stringify(scores, null, 2));
} finally {
  await runner.close();
}
