import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { EvalRun } from "./approvalHandoff.ts";
import { openModuleRunner } from "../moduleRunner.ts";

const { values } = parseArgs({ options: { out: { type: "string" }, responses: { type: "string" } } });
if (!values.out || !values.responses) throw new Error("Name out and the recorded responses");
const responses = JSON.parse(readFileSync(values.responses, "utf8")) as Record<string, EvalRun>;
const runner = await openModuleRunner();
try {
  const orient = await runner.import<typeof import("./cardOrient.ts")>("scripts/evals/cardOrient.ts");
  // Each case is rebuilt from its recorded id, which carries its arm, scenario and run.
  const scores = orient.scoreCardOrientResponses(responses);
  mkdirSync(values.out, { recursive: true });
  writeFileSync(join(values.out, "card-orient-scores.json"), JSON.stringify(scores, null, 2));
  for (const [arm, byScenario] of Object.entries(scores.counts))
    for (const [scenario, count] of Object.entries(byScenario))
      if (count.cases)
        console.log(
          `${arm} ${scenario}: ${count.decisions} decisions, ${count.withReason} with a write reason, of ${count.cases} (${count.notEndedNormally} not ended normally)`,
        );
  // Host facts only: whether a card orients and each choice says what follows is read in the recorded calls.
  for (const { id, failures } of scores.scores) if (failures.length) console.log(`fail ${id}: ${failures.join("; ")}`);
} finally {
  await runner.close();
}
