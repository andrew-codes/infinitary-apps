import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { EvalCall, EvalRun } from "./approvalHandoff.ts";
import type { BackgroundWait } from "./backgroundWork.ts";
import { type ComparisonCall, type ComparisonTrial, COMPARE_CLIENT_CHANGED, COMPARE_LIMITS, groupBy, ROUND_INPUT_LIMIT } from "./claudeCodeCompareScore.ts";
import type { GateRequest } from "./inputGate.ts";
import type { Sheet } from "./runner.ts";

type Interval = [number, number];
type NativeMessage = { role?: unknown; content?: unknown };
type Frame = { type: string; at: number; request: number; callId?: string; toolName?: string };
export type ComparisonReceipt = { messageId?: string; at?: string; summary?: true; tools?: (string | undefined)[] };
type CaseReading = { ending: string; reason?: string; endedAtStory?: boolean; wallMs: number; frames: Frame[]; native?: NativeMessage[]; backgroundWaits?: BackgroundWait[] };
type GateReading = { requests: GateRequest[]; trialMs: number; totals: { overBound: number; reserved: number; closedBy?: string } };
const interrupted = new Set([
  "provider failure", "no observed model request", "signed_out", "no_headroom", "refused",
  "infrastructure failure", "Claude crewmate client ended", "run budget", "missing served-model evidence", ROUND_INPUT_LIMIT,
  COMPARE_CLIENT_CHANGED,
]);
const bounded = new Set(["case call limit", "model call limit", "input token limit", "trial time limit"]);

function read<T>(path: string): T | undefined {
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) as T : undefined;
}

export function unionMs(intervals: Interval[]): number {
  let end = -Infinity;
  let total = 0;
  for (const [start, stop] of intervals.toSorted((a, b) => a[0] - b[0])) {
    total += Math.max(0, stop - Math.max(end, start));
    end = Math.max(end, stop);
  }
  return total;
}

const HAND_OVER = [
  /\binfinitary-[\w-]+[^;&|\n]*\s--help\b/,
  /\binfinitary-[^;&|\n]*\bguide\b/,
  /\binfinitary-change-axi\s+(?:prepare|merge-card|open)\b/,
  /\binfinitary-card-axi\s+emit\b/,
  /\binfinitary-task-axi\s+progress\b/,
];
/** Whether a shell line calls an Infinitary command for help, a guide, a story or a progress note. */
export function isHandOver(line: string): boolean {
  // A story, a note or a file written on the line may name a command it does not call.
  const called = line
    .replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\s|\)|$)/g, "$3")
    .replace(/\\\n/g, " ")
    .replace(/'[^']*'|"(?:\\[\s\S]|[^"\\])*"/g, "_");
  return HAND_OVER.some((command) => command.test(called));
}
/** The tool calls whose shell line is a hand-over command, by id; nothing where the record keeps no messages. */
function handOverCalls(native: NativeMessage[] | undefined): Set<string> | undefined {
  return native && new Set(native.flatMap(({ role, content }) => role === "assistant" && Array.isArray(content)
    ? (content as { id?: unknown; input?: { command?: unknown }; arguments?: { command?: unknown } }[]).flatMap(({ id, input, arguments: given }) => {
        const line = (input ?? given)?.command;
        return typeof id === "string" && typeof line === "string" && isHandOver(line) ? [id] : [];
      })
    : []));
}

function toolsByRequest(frames: Frame[]) {
  const starts = new Map<string, Frame>();
  const spans: { request: number; id: string; interval: Interval }[] = [];
  for (const frame of frames) {
    if (!frame.callId || !Number.isFinite(frame.at)) continue;
    if (frame.type === "tool_start") starts.set(frame.callId, frame);
    if (frame.type === "tool_end") {
      const start = starts.get(frame.callId);
      if (start) spans.push({ request: start.request, id: frame.callId, interval: [start.at, frame.at] });
      starts.delete(frame.callId);
    }
  }
  return { spans, complete: starts.size === 0 };
}

function phase(reading: CaseReading, gate: GateReading, receipts: ComparisonReceipt[], appCalls: EvalCall[], firstmate: boolean) {
  const requests = gate.requests.filter(({ kind }) => kind === "metered");
  const requestByMessage = new Map(requests.filter(({ messageId }) => messageId).map((request) => [request.messageId, request]));
  const knownMessages = [...new Set(receipts.flatMap(({ messageId }) => messageId ? [messageId] : []))];
  const tools = toolsByRequest(reading.frames);
  const handOver = handOverCalls(reading.native);
  const idsByMessage = new Map<string, Set<string>>();
  for (const { messageId, tools: ids } of receipts) {
    if (!messageId || !ids?.length) continue;
    const held = idsByMessage.get(messageId) ?? new Set<string>();
    for (const id of ids) if (typeof id === "string") held.add(id);
    idsByMessage.set(messageId, held);
  }
  const summaries = receipts.filter((receipt) => receipt.summary).flatMap(({ at }) => at ? [Date.parse(at)] : []);
  const modelIntervals: Interval[] = [];
  const calls = requests.map((request): ComparisonCall => {
    const ids = idsByMessage.get(request.messageId ?? "");
    const ownTools = tools.spans.filter(({ id }) => ids?.has(id));
    const indexes = new Set(ownTools.map(({ request }) => request));
    const start = request.startedAt;
    const end = request.endedAt;
    if (start !== undefined && end !== undefined) modelIntervals.push([start, end]);
    const next = requests.find(({ startedAt }) => startedAt !== undefined && startedAt > (start ?? Infinity))?.startedAt ?? Infinity;
    return {
      seat: firstmate ? "firstmate" : "builder",
      model: request.meter?.model ?? request.model ?? "unknown",
      startedAt: start ?? 0, endedAt: end ?? null,
      toolMs: !tools.complete || (ids && ownTools.length < ids.size) ? null : unionMs(ownTools.map(({ interval }) => interval)),
      input: request.usage?.fresh ?? (request.settled === "upstream-error" ? 0 : null),
      cacheRead: request.usage?.cacheRead ?? (request.settled === "upstream-error" ? 0 : null),
      cacheWrite5m: request.meter?.cacheWrite5m ?? (request.usage?.cacheWrite === 0 || request.settled === "upstream-error" ? 0 : null),
      cacheWrite1h: request.meter?.cacheWrite1h ?? (request.usage?.cacheWrite === 0 || request.settled === "upstream-error" ? 0 : null),
      output: request.meter?.output ?? (request.settled === "upstream-error" ? 0 : null),
      summaries: summaries.filter((at) => start !== undefined && start <= at && at < next).length,
      commands: appCalls.filter((call) => call.request !== undefined && indexes.has(call.request))
        .map((call) => ({ name: call.name, refused: call.result !== "success" })),
      ...(handOver ? { handOver: [...(ids ?? [])].some((id) => handOver.has(id)) ? 1 : 0 } : {}),
    };
  });
  const complete =
    (requests.length === 0 ? knownMessages.length === 0 : knownMessages.length > 0 || requests.every(({ settled }) => settled === "upstream-error")) &&
    knownMessages.every((id) => requestByMessage.has(id)) && gate.totals.overBound === 0 &&
    gate.totals.reserved === 0 && requests.every(({ settled }) => settled === "usage" || settled === "upstream-error");
  const toolIntervals = tools.spans.map(({ interval }) => interval);
  const busy = modelIntervals.concat(toolIntervals);
  const modelMs = Math.max(0, unionMs(busy) - unionMs(toolIntervals));
  const waits = (reading.backgroundWaits ?? []).map(({ from, to }): Interval => [from, to]);
  return { calls, complete, modelMs: tools.complete ? modelMs : null, toolMs: tools.complete ? unionMs(toolIntervals) : null,
    waitMs: unionMs(busy.concat(waits)) - unionMs(busy),
    counted: requests.reduce((sum, request) => sum + (request.counted ?? request.bound ?? 0), 0) };
}

export function readComparisonTrialFiles(folder: string) {
  const sheet = read<Sheet>(join(folder, "run-sheet.json"));
  if (!sheet?.comparison) throw new Error("This folder has no paired run sheet");
  const registry = read<{ unchanged: boolean }>(join(folder, "registry-check.json"));
  const budget = read<{ invalid: boolean; counted: number }>(join(folder, "comparison-budget.json"));
  if (!registry?.unchanged || !budget || budget.invalid || budget.counted > sheet.maximumInputTokens)
    throw new Error("The comparison has no intact budget and account record");
  const responses = read<Record<string, EvalRun>>(join(folder, "responses.json")) ?? {};
  const trials: ComparisonTrial[] = [...groupBy(sheet.comparison.cases.map((row, i) => ({ ...row, id: sheet.cases[i]!.id })), ({ group }) => group)]
    .map(([group, seats]) => {
      const [task, repeat, side] = group.split("-") as [string, string, ComparisonTrial["side"]];
      const calls: ComparisonCall[] = [];
      let usageComplete = true;
      let builderRead = true;
      let ending: ComparisonTrial["ending"] = "complete";
      let stopped = false;
      let acceptance: ComparisonTrial["acceptance"] = "not-run";
      let wallMs = 0;
      let modelMs: number | null = 0;
      let toolMs: number | null = 0;
      let waitMs = 0;
      let firstmateMs = 0;
      let countedInput = 0;
      let notStarted = false;
      const commands: ComparisonCall["commands"] = [];
      const builderCommands: ComparisonCall["commands"] = [];
      for (const seat of seats) {
        const info = read<CaseReading>(join(folder, `${seat.id}.json`));
        const gate = read<GateReading>(join(folder, seat.id, "meter.json"));
        const receipts = read<ComparisonReceipt[]>(join(folder, `${seat.id}.receipts.json`)) ?? [];
        const phaseCalls = responses[seat.id]?.calls ?? [];
        const phaseCommands = phaseCalls.map(({ name, result }) => ({ name, refused: result !== "success" }));
        commands.push(...phaseCommands);
        if (seat.seat !== "firstmate") builderCommands.push(...phaseCommands);
        stopped ||= info?.reason === ROUND_INPUT_LIMIT;
        if (info?.reason && bounded.has(info.reason)) ending = "capped";
        else if (ending === "complete" && (info?.ending !== "normal" || (seat.seat !== "plain" && !info.endedAtStory))) ending = "unfinished";
        if (!info || !gate) {
          usageComplete = false;
          if (seat.seat !== "firstmate") builderRead = false;
          notStarted = true;
          continue;
        }
        notStarted ||= Boolean(info.reason && (interrupted.has(info.reason) || info.reason.startsWith("input gate refusal")));
        const firstmate = seat.seat === "firstmate";
        const reading = phase(info, gate, receipts, phaseCalls, firstmate);
        calls.push(...reading.calls);
        usageComplete &&= reading.complete;
        if (!firstmate) builderRead &&= reading.complete;
        countedInput += reading.counted;
        wallMs += info.wallMs;
        if (firstmate) firstmateMs += info.wallMs;
        else {
          modelMs = reading.modelMs;
          toolMs = reading.toolMs;
          waitMs = reading.waitMs;
          acceptance = read<{ acceptance: ComparisonTrial["acceptance"] }>(join(folder, seat.id, "grade.json"))?.acceptance ?? "not-run";
        }
      }
      if (countedInput >= COMPARE_LIMITS.inputTokens || wallMs >= COMPARE_LIMITS.caseMs) ending = "capped";
      // The candidate's own grade would read as a failed task, though the round never let it finish.
      if (stopped) { ending = "stopped"; acceptance = "not-run"; }
      const identity = seats[0]!.identity;
      return { task, repeat: Number(repeat), side, seats: seats.map(({ seat }) => seat), ending, acceptance,
        ...(sheet.comparison!.computer ? { computer: sheet.comparison!.computer } : {}), ...(identity ? { identity } : {}), usageComplete, builderRead, calls, wallMs, modelMs, toolMs, waitMs, firstmateMs, countedInput, notStarted, commands, builderCommands };
    });
  return { trials, version: sheet.version, clientVersion: sheet.comparison.clientVersion,
    model: sheet.roles.builder.model, mergedVersion: sheet.comparison.mergedVersion !== false,
    design: sheet.comparison.design, expectedPairs: sheet.comparison.expectedPairs,
    account: sheet.roles.builder.accountId, countedInput: budget.counted };
}
