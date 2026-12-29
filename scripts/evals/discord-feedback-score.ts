import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { openModuleRunner } from "../moduleRunner.ts";
import type { EvalRun } from "./approvalHandoff.ts";

const { values } = parseArgs({ options: { out: { type: "string" }, responses: { type: "string", multiple: true } } });
if (!values.out || !values.responses) throw new Error("Name --out and --responses");
// A resumed round's file comes last, so its runs replace the failed ones before it.
const responses = Object.assign({}, ...values.responses.map((path) => JSON.parse(readFileSync(path, "utf8")))) as Record<string, EvalRun>;
const runner = await openModuleRunner();
try {
  const { scoreDiscordFeedback } = await runner.import<typeof import("./discordFeedbackScore.ts")>("scripts/evals/discordFeedbackScore.ts");
  const { summary, scores } = scoreDiscordFeedback(responses);
  if (summary.posts === 0) throw new Error("No trial post matched the responses file");
  mkdirSync(values.out, { recursive: true });
  writeFileSync(join(values.out, "discord-feedback-scores.json"), JSON.stringify({ summary, scores }, null, 2));
  for (const { id, failures } of scores) console.log(`${failures.length ? "miss" : "right"} ${id}${failures.length ? `: ${failures.join("; ")}` : ""}`);
  const number = (value: number | null) => (value === null ? "-" : value.toFixed(2));
  for (const row of summary.perHandling) console.log(`${row.handling}: precision ${number(row.precision)}, recall ${number(row.recall)}, F1 ${number(row.f1)} (${row.expected} expected, ${row.got} given)`);
  console.log(`${summary.handledRight} of ${summary.posts} handled right, accuracy ${number(summary.accuracy)}, macro F1 ${number(summary.macroF1)}; ${summary.leaks.length} private details out, ${summary.wrongJoins.length} wrong joins: ${summary.passed ? "passed" : "not passed"}`);
  if (!summary.passed) process.exitCode = 1;
} finally {
  await runner.close();
}
