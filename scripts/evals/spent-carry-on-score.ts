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
  const scorer = await runner.import<typeof import("./spentCarryOn.ts")>("scripts/evals/spentCarryOn.ts");
  const score = scorer.scoreSpentCarryOn(responses);
  if (score.tasks.length === 0) throw new Error("No spent carry-on cases matched the responses file");
  mkdirSync(values.out, { recursive: true });
  writeFileSync(join(values.out, "spent-carry-on-scores.json"), JSON.stringify(score, null, 2));
  for (const c of score.tasks)
    console.log(
      `${c.carriesOn === c.moved && !c.askedAgain ? "match" : "differs"} ${c.id} ${c.task}: expected ${c.carriesOn ? "carry on" : "wait"}, ${c.moved ? "carried on" : "left waiting"}${c.otherWays.length ? `, also ${c.otherWays.join(", ")}` : ""}${c.askedAgain ? ", asked a settled question again" : ""}`,
    );
  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
  console.log(
    `precision ${pct(score.precision)}, recall ${pct(score.recall)}, F1 ${pct(score.f1)}, accuracy ${pct(score.accuracy)}`,
  );
} finally {
  await runner.close();
}
