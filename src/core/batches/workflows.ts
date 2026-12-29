import type { BatchRecord } from "@shared/batches";
import type { ForgeCheck, ForgeChecks } from "../forge";

/** A workflow a batch's checks ran, by the host's id for it and the event that started it. */
export type BatchWorkflow = NonNullable<BatchRecord["workflows"]>[number];

const same = (a: { workflow?: number; event?: string }, b: BatchWorkflow) =>
  a.workflow === b.workflow && a.event === b.event;

/**
 * The workflows a finished reading ran, each once in a fixed order; undefined while any row
 * is pending, the reading is incomplete or unreadable, or no row names its workflow (a host
 * whose checks are not workflow runs).
 */
export function workflowsRan(
  checks: Pick<ForgeChecks, "complete" | "problem">,
  items: readonly ForgeCheck[],
): BatchWorkflow[] | undefined {
  if (checks.complete === false || checks.problem) return undefined;
  if (items.some((item) => item.state === "pending")) return undefined;
  const ran: BatchWorkflow[] = [];
  for (const item of items) {
    if (item.workflow === undefined || item.event === undefined) continue;
    const workflow = {
      workflow: item.workflow,
      event: item.event,
      name: item.workflowName ?? item.name,
    };
    if (!ran.some((known) => same(known, workflow))) ran.push(workflow);
  }
  ran.sort((a, b) => a.workflow - b.workflow || a.event.localeCompare(b.event));
  return ran.length ? ran : undefined;
}
