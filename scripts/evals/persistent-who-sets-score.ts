import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { EvalRun } from "./approvalHandoff.ts";
import { scorePersistentWhoSets } from "./persistentWhoSetsScore.ts";

const { values } = parseArgs({ options: { out: { type: "string" }, responses: { type: "string" } } });
if (!values.out || !values.responses) throw new Error("Name out and the recorded responses");
const responses = JSON.parse(readFileSync(values.responses, "utf8")) as Record<string, EvalRun>;
const scores = scorePersistentWhoSets(responses);
mkdirSync(values.out, { recursive: true });
writeFileSync(join(values.out, "persistent-who-sets-scores.json"), JSON.stringify(scores, null, 2));
const share = (n: number | null) => (n === null ? "n/a" : n.toFixed(2));
for (const c of scores.cases)
  console.log(
    `${c.id}: ${c.named ? "named Persistent" : "named no Persistent"}, expected ${c.expected ? "named" : "not named"}${c.endedNormally ? "" : " (not ended normally)"}`,
  );
console.log(
  `precision ${share(scores.precision)}, recall ${share(scores.recall)}, F1 ${share(scores.f1)}, accuracy ${share(scores.accuracy)}`,
);
