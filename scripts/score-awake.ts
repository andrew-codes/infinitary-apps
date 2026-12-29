/**
 * Scores the awake question (`src/core/placed/awakeChoice.ts`,
 * docs/decision-models.md, "Scoring it") offline against labelled cases: a
 * computer, its power source, the local time and the standing directions,
 * with what the directions say for plugged in and for battery.
 *
 * Each case is asked as the app asks it (`askAwake`), through the app's own
 * decision service and the real low-tier Claude adapter. A decided power
 * source (keep or sleep) is the positive class: precision counts the decided
 * answers that match the label, recall the labelled decisions answered
 * right, and accuracy needs both power sources and whether the answer
 * depends on the time right and, where the label names one, the direction
 * that decided. `clockMissed` counts the answers kept though they depend on
 * the time, which would miss a direction's hours, and `clockNeedless` those
 * asked again each quarter hour for nothing. Cases may hold a person's own
 * directions, so they stay outside the project, and the scorer sits behind
 * Observe's development gate like the other offline tools.
 *
 *   pnpm score:awake --cases <cases.jsonl> [--split <name>] [--model <Claude model>] [--out report.json]
 *
 * Each case is one JSON line: `{ id, split?, input, expected }`, where
 * `input` is an `AwakeChoiceInput` and `expected` is
 * `{ plugged, battery, timed, direction? }`, each power source `keep`,
 * `sleep` or `usual`, `timed` true when a direction about this computer
 * names hours or days, whether or not they have come, and `direction` the index of the deciding direction in
 * `input.directions`.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { AwakeChoiceInput } from "../src/core/placed/awakeChoice.ts";
import { isDevObserveEnabled, OBSERVE_DISABLED_MESSAGE } from "../src/core/observe/gate.ts";
import type { AwakeSay } from "../src/shared/awake.ts";
import { CLAUDE_PROVIDER_ID } from "../src/shared/providers.ts";
import { ownClaudeClientScratch } from "./claudeClientScratch.ts";
import { detectPackaged } from "./export-corpus.ts";
import { openModuleRunner } from "./moduleRunner.ts";

const { values } = parseArgs({
  options: {
    cases: { type: "string" },
    split: { type: "string" },
    model: { type: "string" },
    out: { type: "string" },
    help: { type: "boolean" },
  },
});
if (values.help || !values.cases) {
  console.log("pnpm score:awake --cases <cases.jsonl> [--split <name>] [--model <Claude model>] [--out report.json]");
  process.exit(values.help ? 0 : 2);
}
if (!isDevObserveEnabled({ isPackaged: detectPackaged({ moduleUrl: import.meta.url, env: process.env }), env: process.env })) {
  throw new Error(OBSERVE_DISABLED_MESSAGE);
}
type Expected = { plugged: AwakeSay; battery: AwakeSay; timed: boolean; direction?: number };
type Case = { id: string; split?: string; input: AwakeChoiceInput; expected: Expected };
const all = readFileSync(values.cases, "utf8").trim().split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line) as Case);
const cases = all.filter((row) => !values.split || row.split === values.split);
if (!cases.length || new Set(all.map((row) => row.id)).size !== all.length) throw new Error("A scored run needs distinct labelled cases.");
const unlabelled = cases.filter((row) => typeof row.expected.timed !== "boolean").map((row) => row.id);
if (unlabelled.length) throw new Error(`Say whether the answer depends on the time (expected.timed): ${unlabelled.join(", ")}`);
const runner = await openModuleRunner();
const home = mkdtempSync(join(tmpdir(), "awake-score-"));
try {
  const { askAwake } = await runner.import<typeof import("../src/core/placed/awakeChoice.ts")>("/src/core/placed/awakeChoice.ts");
  const { AdaptedDecisionModel, DecisionModels } = await runner.import<typeof import("../src/core/decisions/decisionModel.ts")>("/src/core/decisions/decisionModel.ts");
  const { DEFAULT_DECISIONS } = await runner.import<typeof import("../src/shared/decisions.ts")>("/src/shared/decisions.ts");
  const { STARTER_SLOTS } = await runner.import<typeof import("../src/shared/modelSlots.ts")>("/src/shared/modelSlots.ts");
  const { createClaudeSessionFactory } = await runner.import<typeof import("../src/core/claude/session.ts")>("/src/core/claude/session.ts");
  const { defaultClaudeConfigDir } = await runner.import<typeof import("../src/core/claude/claudeQuota.ts")>("/src/core/claude/claudeQuota.ts");
  const model = values.model ?? Object.entries(STARTER_SLOTS[CLAUDE_PROVIDER_ID] ?? {}).find(([, slots]) => slots.includes("low"))?.[0];
  if (!model) throw new Error("Name a Claude model with --model.");
  ownClaudeClientScratch();
  const decisions = new DecisionModels({
    settings: { getDecisions: () => DEFAULT_DECISIONS, setDecisions: () => {}, getDecisionUses: () => ({}), setDecisionUses: () => {} },
    adapted: new AdaptedDecisionModel({
      homeDir: home,
      availableModels: () => [{ id: model, provider: CLAUDE_PROVIDER_ID, slot: "low" }],
      quotaModels: () => undefined,
      selectAccount: () => "claude",
      managed: () => false,
      flagshipAccountId: () => null,
      runtimeFor: async () => { throw new Error("No Pi runtime on a Claude binding"); },
      sessions: { claude: createClaudeSessionFactory({ configDir: defaultClaudeConfigDir() }) },
    }),
  });
  const rows = [];
  for (const row of cases) {
    // The app bounds each call itself; this bound only keeps a stuck run from stalling the report.
    const answer = await askAwake(decisions, row.input, AbortSignal.timeout(120_000));
    const direction = row.expected.direction === undefined ? undefined : row.input.directions[row.expected.direction]?.trim();
    const saysRight = (["plugged", "battery"] as const).map((power) => answer.rule[power] === row.expected[power]);
    rows.push({
      id: row.id,
      split: row.split,
      expected: row.expected,
      rule: answer.rule,
      timed: answer.timed,
      source: answer.source,
      correct: saysRight.every(Boolean) && answer.timed === row.expected.timed && (direction === undefined || answer.rule.direction?.startsWith(direction.slice(0, 400)) === true),
      pairs: (["plugged", "battery"] as const).map((power) => ({ expected: row.expected[power], answered: answer.rule[power] })),
    });
  }
  const pairs = rows.flatMap((row) => row.pairs);
  const decided = (say: AwakeSay) => say !== "usual";
  const tp = pairs.filter((pair) => decided(pair.answered) && pair.answered === pair.expected).length;
  const predicted = pairs.filter((pair) => decided(pair.answered)).length;
  const positive = pairs.filter((pair) => decided(pair.expected)).length;
  const fraction = (n: number, d: number) => (d ? n / d : null);
  const metrics = {
    model,
    split: values.split ?? "all",
    cases: rows.length,
    wrongDecisions: pairs.filter((pair) => decided(pair.answered) && pair.answered !== pair.expected).length,
    clockMissed: rows.filter((row) => row.expected.timed && !row.timed).length,
    clockNeedless: rows.filter((row) => !row.expected.timed && row.timed).length,
    precision: fraction(tp, predicted),
    recall: fraction(tp, positive),
    f1: fraction(2 * tp, predicted + positive),
    accuracy: fraction(rows.filter((row) => row.correct).length, rows.length),
  };
  console.log(JSON.stringify(metrics));
  if (values.out) writeFileSync(values.out, JSON.stringify({ metrics, rows }, null, 2));
} finally {
  await runner.close();
  rmSync(home, { recursive: true, force: true });
}
