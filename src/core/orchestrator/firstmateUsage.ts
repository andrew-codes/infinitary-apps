import type { HomeUsage } from "../storage/homeUsage";
import { FIRSTMATE_USAGE_TASK_ID, type UsageStore } from "../storage/usageStore";
import type { FirstmateAgentOptions } from "./firstmateAgentOptions";

/**
 * The first mate's side of the usage ledger: its own requests go in under the
 * conversation's id, and when the last of them began comes back out, which is
 * what makes a turn late (docs/orchestrator-contract.md, "A late turn's cut").
 */
export function firstmateUsage(ledger: {
  recordUsage: HomeUsage["recordUsage"];
  usageStore: Pick<UsageStore, "cacheReadings">;
}): Required<Pick<FirstmateAgentOptions, "recordUsage" | "lastRequestAt">> {
  return {
    recordUsage: ({ accountId, model, usage, wokenBy, observed, sessionId, requestStartedAt }) =>
      ledger.recordUsage({
        taskId: FIRSTMATE_USAGE_TASK_ID,
        ...(accountId ? { accountId } : {}),
        ...(model ? { model } : {}),
        usage,
        ...(wokenBy !== undefined ? { wokenBy } : {}),
        ...(observed ? { observed } : {}),
        ...(sessionId ? { sessionId } : {}),
        ...(requestStartedAt !== undefined ? { requestStartedAt } : {}),
      }),
    lastRequestAt: () => {
      const last = ledger.usageStore.cacheReadings(FIRSTMATE_USAGE_TASK_ID, 1)[0];
      return last && (last.requestStartedAt ?? last.at);
    },
  };
}
