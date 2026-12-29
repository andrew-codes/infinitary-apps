import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AccountRecord } from "../../src/core/pi/accountRecord.ts";
import type { AccountModel, Options } from "./runner.ts";
import type { SeatName } from "./claudeCodeCompareChange.ts";
import { COMPARE_LIMITS, COMPARE_MODEL, ROUND_INPUT_LIMIT } from "./claudeCodeCompareScore.ts";
import { type GateRequest, type InputGate, startInputGate } from "./inputGate.ts";

export type CompareSeat = SeatName;
export type CompareCase = { group: string; seat: CompareSeat; digest: string; identity: string };
export type MeteredPhase = {
  env: InputGate["env"];
  remainingMs: number;
  ending: () => string | undefined;
  finish: (wallMs: number, keep: string, ended: boolean) => Promise<void>;
};

export function checkCompareRoles(roles: Record<string, AccountModel>) {
  const { builder, firstmate } = roles;
  if (!builder || !firstmate || builder.accountId !== firstmate.accountId ||
    Object.values(roles).some((role) => role.backend !== "claude" || role.model !== COMPARE_MODEL))
    throw new Error("The comparison needs one Claude account and Opus 5.5 in both roles");
}

/** What says an account's registry row is still the same enabled sign-in. */
const SIGN_IN = ["id", "providerId", "kind", "enabled", "createdAt", "login"] as const satisfies readonly (keyof AccountRecord)[];

/**
 * The named account's sign-in as the app's account registry states it. The running app keeps every
 * account's spent allowances, holds and selection marks in the same file and writes them all day, so
 * a paired run that lasts hours reads only this from it.
 */
export function comparedSignIn(registry: string, accountId: string): string {
  const { accounts } = JSON.parse(registry) as { accounts: AccountRecord[] };
  const row = accounts.find(({ id }) => id === accountId);
  return JSON.stringify(row ? SIGN_IN.map((field) => row[field]) : null);
}

/** The filing and building seats spend the same Infinitary trial budget. */
export function comparisonMeter(ceiling: number, options: Options, upstream?: string) {
  let used = 0;
  let current: { group: string; gate: InputGate; wallMs: number; blocked?: string; abort: () => void } | undefined;
  let invalid = false;
  const close = async () => {
    if (!current) return;
    const { gate } = current;
    await gate.close();
    const totals = gate.totals();
    invalid ||= totals.overBound > 0 || totals.reserved > 0;
    used += totals.counted + totals.reserved;
    current = undefined;
    writeFileSync(join(options.out, "comparison-budget.json"), JSON.stringify({ ceiling, counted: used, invalid }));
  };
  return {
    close,
    async begin(row: CompareCase, scratch: string, abort: () => void): Promise<MeteredPhase | undefined> {
      if (current?.group !== row.group) await close();
      if (invalid || ceiling - used <= 0) return;
      if (!current) {
        const gate = await startInputGate({
          ceiling: Math.min(COMPARE_LIMITS.inputTokens, ceiling - used),
          maxRequests: COMPARE_LIMITS.requests,
          scratch,
          ...(upstream ? { upstream, otherHosts: "refuse" } : {}),
          onRefusal: () => current?.abort(),
        });
        current = { group: row.group, gate, wallMs: 0, abort };
      }
      const phase = current;
      phase.abort = abort;
      const gate = phase.gate;
      const offset = gate.requests().length;
      const remainingMs = Math.max(0, COMPARE_LIMITS.caseMs - phase.wallMs);
      const ending = () => {
        if (phase.blocked) return phase.blocked;
        const reason = gate.totals().closedBy;
        if (reason === "request-ceiling") return "model call limit";
        if (reason === "ceiling") return gate.totals().ceiling < COMPARE_LIMITS.inputTokens ? ROUND_INPUT_LIMIT : "input token limit";
        if (reason) return `input gate refusal: ${reason}`;
        return remainingMs <= 0 ? "trial time limit" : undefined;
      };
      return {
        env: gate.env,
        remainingMs,
        ending,
        finish: async (wallMs, keep, ended) => {
          const reason = ending();
          phase.wallMs += wallMs;
          if (row.seat === "firstmate" && !ended) phase.blocked = reason ?? "first mate did not file the task";
          mkdirSync(keep, { recursive: true });
          const requests: readonly GateRequest[] = gate.requests().slice(offset);
          writeFileSync(join(keep, "meter.json"), JSON.stringify({ requests, totals: gate.totals(), trialMs: phase.wallMs }));
          if (row.seat !== "firstmate") await close();
        },
      };
    },
  };
}
