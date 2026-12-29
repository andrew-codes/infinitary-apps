/**
 * Scores the call replay's words judge on its labelled cases
 * (`scripts/live-voice/judgeCases.ts`) with precision, recall, F1 and accuracy
 * for each question, and exits with a failure when one is under
 * `JUDGE_FLOOR`. It spends one model call on the key in its environment, so it
 * runs by hand:
 *   OPENROUTER_API_KEY=… node scripts/live-voice-judge.ts --judge-model <model> --out <folder>
 * The replay (`scripts/live-voice-replay.ts`) runs the same score before any
 * call and holds none when the judge is under its floor.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { calibrate, chatJudge } from "./live-voice/judge.ts";
import { JUDGE_CASES } from "./live-voice/judgeCases.ts";

const { values } = parseArgs({
  options: { "judge-model": { type: "string" }, out: { type: "string" } },
});
const judge = chatJudge(
  { OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY, OPENAI_API_KEY: process.env.OPENAI_API_KEY },
  values["judge-model"],
);
if (!judge || !values.out) {
  console.error("Name --judge-model and --out <folder>, with OPENROUTER_API_KEY or OPENAI_API_KEY set");
  process.exit(2);
}
const score = await calibrate(judge, JUDGE_CASES);
mkdirSync(values.out, { recursive: true });
writeFileSync(join(values.out, "judge.score.json"), `${JSON.stringify(score, null, 2)}\n`);
for (const [question, one] of Object.entries(score.questions))
  console.log(
    `${question}: precision ${one.precision?.toFixed(2)}, recall ${one.recall?.toFixed(2)}, F1 ${one.f1?.toFixed(2)}, accuracy ${one.accuracy?.toFixed(2)}`,
  );
console.log(score.meetsFloor ? "meets its floor" : `under its floor: ${score.underFloor.join("; ")}`);
if (!score.meetsFloor) process.exitCode = 1;
