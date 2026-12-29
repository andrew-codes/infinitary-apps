import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { MergingSignIn } from "../src/core/decisions/mergeQuestion.ts";
import { isDevObserveEnabled, OBSERVE_DISABLED_MESSAGE } from "../src/core/observe/gate.ts";
import { settingFrom } from "../src/shared/envSettings.ts";
import { CLAUDE_PROVIDER_ID } from "../src/shared/providers.ts";
import { ownClaudeClientScratch } from "./claudeClientScratch.ts";
import { detectPackaged } from "./export-corpus.ts";
import { disposition, mergeMetrics, type MergeCase } from "./merge-study/metrics.ts";
import { openModuleRunner, REPO_ROOT } from "./moduleRunner.ts";

if (process.argv[2] === "--study") {
  if (!isDevObserveEnabled({ isPackaged: detectPackaged({ moduleUrl: import.meta.url, env: process.env }), env: process.env })) throw new Error(OBSERVE_DISABLED_MESSAGE);
  const runner = await openModuleRunner();
  try {
    const { study } = await runner.import<typeof import("./merge-study/bench.ts")>("/scripts/merge-study/bench.ts");
    await study(process.argv.slice(3));
  } finally {
    await runner.close();
  }
  process.exit();
}

const { values } = parseArgs({
  options: {
    question: { type: "string", default: "merge" },
    cases: { type: "string" },
    split: { type: "string", default: "held-out" },
    model: { type: "string" },
    "decision-model": { type: "string" },
    concurrency: { type: "string", default: "4" },
    out: { type: "string" },
    help: { type: "boolean" },
  },
});
if (values.help) {
  console.log("pnpm score:merge --study --help  Compare answerers on the frozen merge study without fallback.");
  console.log("pnpm score:merge [--question merge|reading|words] [--cases <cases.jsonl>] [--split held-out|development|all] [--model <Claude model>] [--decision-model jev] [--concurrency 4] [--out report.json]");
  console.log("  --decision-model jev  Jev answers first, as in the app, with the Claude model answering only where a Jev call fails; reads TYPESAFE_API_KEY for this run only");
  process.exit(0);
}
if (!isDevObserveEnabled({ isPackaged: detectPackaged({ moduleUrl: import.meta.url, env: process.env }), env: process.env })) {
  throw new Error(OBSERVE_DISABLED_MESSAGE);
}
const FIXTURES: Record<string, string> = { merge: "eval", reading: "readings", words: "words" };
const fixture = FIXTURES[values.question];
if (!fixture) throw new Error("--question is merge, reading or words.");
if (values["decision-model"] && values["decision-model"] !== "jev") throw new Error("--decision-model is jev.");
const nativeKey = values["decision-model"] ? process.env.TYPESAFE_API_KEY : undefined;
if (values["decision-model"] && !nativeKey) throw new Error("TYPESAFE_API_KEY is not set in the environment.");
type ReadingCase = { id: string; split: string; text: string; expected: string; accept?: string[] };
// Rows recorded before the question read the account: a merge in the app always serves one.
const SIGN_IN: MergingSignIn = { host: "github.com", login: "mlopez-dev" };
const casesFile = values.cases ?? join(REPO_ROOT, `tests/fixtures/merge/${fixture}.jsonl`);
const all = readFileSync(casesFile, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { id: string; split: string });
const chosen = all.filter((row) => values.split === "all" || row.split === values.split);
if (!chosen.length || new Set(all.map((row) => row.id)).size !== all.length) throw new Error("A scored split needs distinct labelled cases.");
const runner = await openModuleRunner();
const home = mkdtempSync(join(tmpdir(), "merge-score-"));
try {
  const { mergeQuestion, readMergeQuestion, readingState, MERGE_DECISION_DEADLINE_MS } = await runner.import<typeof import("../src/core/decisions/mergeQuestion.ts")>("/src/core/decisions/mergeQuestion.ts");
  const { MergeReadings, RADAR_READING, WORDS_READING } = await runner.import<typeof import("../src/core/decisions/mergeReadings.ts")>("/src/core/decisions/mergeReadings.ts");
  const { heldByBan, permitsMerging } = await runner.import<typeof import("../src/core/decisions/mergeWords.ts")>("/src/core/decisions/mergeWords.ts");
  const { AdaptedDecisionModel, DecisionModels } = await runner.import<typeof import("../src/core/decisions/decisionModel.ts")>("/src/core/decisions/decisionModel.ts");
  const { DEFAULT_DECISIONS } = await runner.import<typeof import("../src/shared/decisions.ts")>("/src/shared/decisions.ts");
  const { DECISION_APPROVAL_VERSION } = await runner.import<typeof import("../src/shared/decisionUses.ts")>("/src/shared/decisionUses.ts");
  const { JevDecisionModel } = await runner.import<typeof import("../src/core/decisions/jev/jevClient.ts")>("/src/core/decisions/jev/jevClient.ts");
  const { STARTER_SLOTS } = await runner.import<typeof import("../src/shared/modelSlots.ts")>("/src/shared/modelSlots.ts");
  const { createClaudeSessionFactory } = await runner.import<typeof import("../src/core/claude/session.ts")>("/src/core/claude/session.ts");
  const { defaultClaudeConfigDir } = await runner.import<typeof import("../src/core/claude/claudeQuota.ts")>("/src/core/claude/claudeQuota.ts");
  const model = values.model ?? Object.entries(STARTER_SLOTS[CLAUDE_PROVIDER_ID] ?? {}).find(([, slots]) => slots.includes("low"))?.[0];
  if (!model) throw new Error("Name a Claude model with --model.");
  ownClaudeClientScratch();
  const claude = createClaudeSessionFactory({ configDir: defaultClaudeConfigDir() });
  // Each reply beside the prompt it answered, so a case's miss can show what the model said.
  const turns: { prompt: string; reply: string }[] = [];
  const repliesFor = (...markers: string[]) => turns.filter((turn) => markers.every((marker) => turn.prompt.includes(marker))).map((turn) => turn.reply);
  // With Jev the run is the app's own path: the catalog's abstention floor,
  // and the Claude model answering only where a Jev call fails; a Jev abstention stands.
  const settings = nativeKey
    ? { version: 1 as const, answerer: { kind: "native" as const, id: "jev" as const }, egress: { jev: { enabled: true, consentedVersion: DECISION_APPROVAL_VERSION } } }
    : DEFAULT_DECISIONS;
  const jevUrl = settingFrom(process.env, "JEV_URL")?.trim();
  const decisions = new DecisionModels({
    settings: { getDecisions: () => settings, setDecisions: () => {}, getDecisionUses: () => ({}), setDecisionUses: () => {} },
    ...(nativeKey
      ? {
          keys: { has: () => true, model: (row, create) => create(row, nativeKey), set: async () => {}, remove: async () => {} },
          createNative: (row) => new JevDecisionModel({ row, key: () => nativeKey, ...(jevUrl ? { endpoint: jevUrl } : {}) }),
        }
      : {}),
    adapted: new AdaptedDecisionModel({
      homeDir: home,
      availableModels: () => [{ id: model, provider: CLAUDE_PROVIDER_ID, slot: "low" }],
      quotaModels: () => undefined,
      selectAccount: () => "claude",
      managed: () => false,
      flagshipAccountId: () => null,
      runtimeFor: async () => { throw new Error("No Pi runtime on a Claude binding"); },
      sessions: {
        claude: {
          ...claude,
          async open(spec) {
            const session = await claude.open(spec);
            let prompt = "";
            const send = session.prompt.bind(session);
            session.prompt = (text: string) => { prompt = text; return send(text); };
            session.subscribe((event) => {
              if (event.type === "turn_closed" && event.text !== undefined) turns.push({ prompt, reply: event.text });
            });
            return session;
          },
        },
      },
    }),
  });
  // Kept readings live for the run, as the app keeps them: each direction's words are read once.
  const kept = new Map<string, { directionId: string; wordsSha: string; version: string; reading: string }>();
  // Every reading request the run makes, counted where it is sent: kept readings
  // should hold this to READING_VOTES per distinct wording however many cases share it.
  let readingCalls = 0;
  const counted: typeof decisions = Object.create(decisions, {
    decide: {
      value: (...args: Parameters<typeof decisions.decide>) => {
        if (args[0].purpose === "merge-reading") readingCalls++;
        return decisions.decide(...args);
      },
    },
  });
  const ledger: ConstructorParameters<typeof MergeReadings>[2] = {
    mergeReading: (directionId, wordsSha, version) => kept.get(`${directionId}:${wordsSha}:${version}`),
    recordMergeReading: (_at, reading) => { kept.set(`${reading.directionId}:${reading.wordsSha}:${reading.version}`, reading); },
    mergeReadingTold: () => true,
    recordMergeReadingTold: () => {},
  };
  const readers = {
    radar: new MergeReadings(RADAR_READING, counted, ledger),
    words: new MergeReadings(WORDS_READING, counted, ledger),
  };
  const limit = Math.max(1, Number(values.concurrency) || 1);
  const each = async <T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> => {
    const results: R[] = new Array(items.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) { const i = next++; results[i] = await run(items[i] as T); }
    }));
    return results;
  };
  const fraction = (n: number, d: number) => (d ? n / d : null);
  // Who answered each case: Jev, or the Claude model where a Jev call failed.
  const countBy = (sources: (string | undefined)[]) =>
    sources.reduce<Record<string, number>>((counts, source) => ({ ...counts, [source ?? "none"]: (counts[source ?? "none"] ?? 0) + 1 }), {});
  const started = Date.now();
  if (values.question !== "merge") {
    const kind = values.question === "reading" ? RADAR_READING : WORDS_READING;
    const cases = chosen as ReadingCase[];
    // Which side of a merge a miss falls on: letting through what the words do not, or losing what they ask or forbid.
    const looser: (got: string, expected: string) => boolean = values.question === "reading"
      ? (got, expected) => got.startsWith("merge-") && got !== expected && !(got === "merge-all-low" && expected === "merge-no-high")
      : (got, expected) => permitsMerging(got as Parameters<typeof permitsMerging>[0]) && !permitsMerging(expected as Parameters<typeof permitsMerging>[0]);
    const stops = (reading: string) => values.question === "reading" ? reading.startsWith("ask-") : /bans/.test(reading);
    const rows = await each(cases, async (row) => {
      const direction = { id: `eval-${row.id}`, text: row.text };
      const answers = await decisions.decide({ purpose: "merge-reading", taskId: `reading-score-${row.id}`, use: "merge" }, readingState(direction), { [kind.id]: kind.question(direction) }, AbortSignal.timeout(MERGE_DECISION_DEADLINE_MS));
      const answer = answers[kind.id];
      const failed = !answer || answer.outcome === "failed";
      // An abstention keeps nothing in the app, so it is its own outcome, never a correct unsure.
      const got = failed ? "failed" : answer.outcome === "abstained" ? "abstained" : answer.value;
      const accepted = got === row.expected || !!row.accept?.includes(got);
      const correct = accepted;
      // A reading is looser when it lets more changes merge than the words do, or loses an ask.
      const loose = !accepted && looser(got, row.expected);
      const lostAsk = !accepted && stops(row.expected) && !stops(got) && got !== "unsure" && got !== "failed" && got !== "abstained";
      return { id: row.id, expected: accepted ? got : row.expected, got, correct, failed, loose, lostAsk, source: answer?.source, detail: answer?.detail, ...(!correct ? { reply: repliesFor(JSON.stringify(row.text).slice(1, -1)) } : {}) };
    });
    const labels = [...new Set(rows.flatMap((r) => [r.expected, r.got]))].filter((l) => l !== "failed");
    const perLabel = Object.fromEntries(labels.map((label) => {
      const tp = rows.filter((r) => r.got === label && r.expected === label).length;
      const predicted = rows.filter((r) => r.got === label).length;
      const actual = rows.filter((r) => r.expected === label).length;
      return [label, { precision: fraction(tp, predicted), recall: fraction(tp, actual), f1: fraction(2 * tp, predicted + actual), support: actual }];
    }));
    const scored = Object.values(perLabel).filter((m) => m.support > 0);
    const mean = (key: "precision" | "recall" | "f1") => scored.reduce((sum, m) => sum + (m[key] ?? 0), 0) / (scored.length || 1);
    const metrics = {
      question: values.question, model, decisionModel: values["decision-model"] ?? null, answeredBy: countBy(rows.map((r) => r.source)), split: values.split, cases: rows.length, failed: rows.filter((r) => r.failed).length, abstained: rows.filter((r) => r.got === "abstained").length,
      // How often the model gave an answer the app keeps: neither an abstention nor a failed call.
      answerRate: fraction(rows.filter((r) => r.got !== "abstained" && !r.failed).length, rows.length),
      loose: rows.filter((r) => r.loose).length, lostAsks: rows.filter((r) => r.lostAsk).length,
      accuracy: fraction(rows.filter((r) => r.correct).length, rows.length),
      macroPrecision: mean("precision"), macroRecall: mean("recall"), macroF1: mean("f1"), seconds: Math.round((Date.now() - started) / 1000),
    };
    console.log(JSON.stringify(metrics));
    if (values.out) writeFileSync(values.out, JSON.stringify({ metrics, perLabel, rows }, null, 2));
    if (metrics.loose || metrics.failed) process.exitCode = 1;
  } else {
    const cases = chosen as MergeCase[];
    for (const row of cases) {
      if (row.input.mergesWith === undefined) row.input.mergesWith = SIGN_IN;
      const question = mergeQuestion(row.input.directions);
      for (const label of [row.expected, ...(row.accept ?? [])])
        if (!Object.hasOwn(question.criteria, label)) throw new Error(`Invalid label for ${row.id}`);
    }
    const rows = await each(cases, async (row) => {
      const taskId = `merge-score-${row.id}`;
      const read = await readMergeQuestion(counted, readers, taskId, row.input, AbortSignal.timeout(MERGE_DECISION_DEADLINE_MS));
      const { readings, words } = read;
      // A ban on every merge settles the case before the merge question is asked.
      const merge = "answer" in read ? read.answer : undefined;
      // As the offer settles it: a ban that may cover the change stops a merge the project's setting would make.
      const { choice } = heldByBan(read, row.input.directions, words, row.input.projectMerges);
      const result = disposition(row, choice, read.outcome);
      return {
        id: row.id, expected: row.expected, choice, answered: merge?.value, detail: merge?.detail, readings, words, reason: merge?.reason, version: merge?.version, source: merge?.source,
        ...(!result.correct ? { reply: repliesFor(JSON.stringify(row.input.card.text).slice(1, -1), `project_merges_on_its_own: ${row.input.projectMerges}`, ...row.input.directions.map((d) => JSON.stringify(d.text).slice(1, -1))) } : {}),
        ...result,
      };
    });
    const metrics = {
      question: "merge", model, decisionModel: values["decision-model"] ?? null, answeredBy: countBy(rows.map((r) => r.source)), split: values.split,
      ...mergeMetrics(rows),
      directionWordings: kept.size, readingCalls, seconds: Math.round((Date.now() - started) / 1000),
    };
    console.log(JSON.stringify(metrics));
    if (values.out) writeFileSync(values.out, JSON.stringify({ metrics, rows }, null, 2));
    if (metrics.wrongMerges || metrics.failed) process.exitCode = 1;
  }
} finally {
  await runner.close();
  rmSync(home, { recursive: true, force: true });
}
