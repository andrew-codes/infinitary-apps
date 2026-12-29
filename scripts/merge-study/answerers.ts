import {
  AdaptedDecisionModel,
  nativeChoiceAnswer,
  nativeServing,
} from "@core/decisions/decisionModel";
import { MERGE_DECISION_DEADLINE_MS } from "@core/decisions/mergeQuestion";
import { classifyTypeSafe } from "@core/pi/decisionModels";
import { createQuotaHttp } from "@core/quota/http";
import { DECISION_MODEL_CATALOG } from "@shared/decisions";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { ownClaudeClientScratch } from "../claudeClientScratch";
import { type Prediction, result } from "./calibration";
import { type Example, prompt } from "./inputs";

export const haiku = "claude-haiku-5-5";
export const jev = DECISION_MODEL_CATALOG.find((r) => r.id === "jev")!;

export async function claudeScorer(homeDir: string) {
  const { createClaudeSessionFactory } = await import("@core/claude/session");
  const { defaultClaudeConfigDir } = await import("@core/claude/claudeQuota");
  ownClaudeClientScratch();
  const adapter = new AdaptedDecisionModel({
    homeDir,
    availableModels: () => [{ id: haiku, provider: CLAUDE_PROVIDER_ID, slot: "low" }],
    quotaModels: () => undefined,
    selectAccount: () => "claude",
    managed: () => false,
    flagshipAccountId: () => null,
    runtimeFor: async () => {
      throw Error("Expected Claude");
    },
    sessions: { claude: createClaudeSessionFactory({ configDir: defaultClaudeConfigDir() }) },
  });
  return async (example: Example) => {
    const { state, question } = prompt(example);
    const start = performance.now();
    const run = await adapter.decide(
      { purpose: "merge", use: "merge", taskId: `study-${example.row.id}` },
      { facts: state },
      { merge: question },
      AbortSignal.timeout(MERGE_DECISION_DEADLINE_MS),
    );
    const answer = run.answers.merge!;
    return {
      ...result(example, answer.value, answer.outcome, performance.now() - start),
      reason: answer.reason,
      inputTokens: run.usage.reduce(
        (n, { usage: u }) => n + (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0),
        0,
      ),
    };
  };
}

export function localEndpoint(address: string, model: string) {
  const url = new URL(address);
  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "[::1]", "localhost"].includes(url.hostname) ||
    url.href !== `${url.origin}/v1/systemone` ||
    !/^[a-z0-9][a-z0-9_.:/-]*$/i.test(model) ||
    /[-:]cloud$/i.test(model)
  )
    throw Error("Use a local model and a loopback /v1/systemone address");
  return url.href;
}

// A comparison cannot silently substitute Claude on a failed System One call.
async function classify(
  example: Example,
  round: number,
  local?: { endpoint: string; model: string },
) {
  const key = local ? "local" : process.env.TYPESAFE_API_KEY;
  if (!key) throw Error("Missing TYPESAFE_API_KEY");
  const { state, question } = prompt(example, round);
  const model = local?.model ?? jev.model;
  const { served } = nativeServing({ merge: question }, model);
  const start = performance.now();
  const call = await classifyTypeSafe({
    model,
    key,
    endpoint: local?.endpoint ?? jev.endpoint,
    context: { state, questions: served },
    timeoutMs: MERGE_DECISION_DEADLINE_MS,
    signal: AbortSignal.timeout(MERGE_DECISION_DEADLINE_MS),
    http: createQuotaHttp((url, init) => fetch(url, { ...init, redirect: "error" })),
  });
  const ms = performance.now() - start;
  const answer = call.result.answers.merge;
  if (call.failure || call.result.stopReason !== "stop" || answer?.type !== "choice")
    throw Error(
      `System One call failed for ${example.row.id}: ${call.failure ?? call.status ?? "schema"}`,
    );
  return {
    answer,
    ms,
    question,
    served: served.merge,
    usage: call.usage,
    source: call.served ?? model,
  };
}

export async function scoreJev(example: Example, round: number) {
  const { answer, ms, question, served, usage, source } = await classify(example, round);
  const native = nativeChoiceAnswer({
    question,
    served,
    source,
    version: question.version,
    abstainBelow: jev.abstainBelow,
    choice: answer.choice,
    confidence: answer.confidence,
  });
  return {
    ...result(example, native.value, native.outcome, ms),
    source,
    cost: usage?.cost,
    inputTokens: usage?.input,
  };
}

export async function scoreLocal(
  example: Example,
  endpoint: string,
  model: string,
): Promise<Prediction> {
  const id = example.row.id;
  const {
    answer,
    ms,
    question: { criteria },
  } = await classify(example, 0, { endpoint, model });
  const scores = Object.fromEntries(
    Object.keys(criteria).map((key) => {
      const p = answer.probabilities[key];
      if (p === undefined || p < 0 || p > 1 || !Number.isFinite(p))
        throw Error(`Invalid probability for ${id}`);
      return [key, Math.log(Math.max(p, Number.MIN_VALUE))];
    }),
  );
  return { id, ms, scores };
}
