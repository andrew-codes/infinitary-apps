import { randomBytes } from "node:crypto";
import { type Fence, fenced } from "@shared/outsideData";
import { ANSWER_CHANGED, isGoneItem, WATCH_FENCE } from "./answerWatch";
import type { IntegrationCaller, IntegrationLook } from "./binding";
import type { IntegrationRow as Row } from "./connectionNames";
import { FIRSTMATE_READER } from "./outsideReads";
import type { IntegrationsServiceOptions } from "./serviceTypes";

/** A fence's random value: 64 bits, which nobody who wrote the fenced words could guess. */
const FENCE_VALUE_BYTES = 8;

/**
 * The label a row's words are kept under for a while, noted against the
 * conversation that reads them so they go when due: a connection's own
 * label that declares its days (X's), or the binding's label for a row
 * with none of its own (Google's). Undefined for words kept no days.
 */
export function keptLabelOf(row: Row): string | undefined {
  if (row.connection.fence) return row.connection.kept ? row.connection.fence : undefined;
  return row.binding.fence;
}

/**
 * A fresh fence for one answer or summary of a kind whose words anyone
 * can write (`IntegrationBinding.fence`): a random value nobody who wrote
 * them could know, and the moment they were read, noted against the
 * conversation that receives them so they go when due (`OutsideReads`).
 * A connection's own fence that keeps no days is not `noted`: its reads
 * never tie a reader to another kind's deletion.
 */
export function freshFence(
  options: Pick<IntegrationsServiceOptions, "now" | "reads" | "panelReads">,
  label: string,
  reader: IntegrationCaller,
  noted = true,
): Fence {
  const at = (options.now ?? Date.now)();
  if (noted) {
    if (reader.kind === "panel") options.panelReads?.(reader.panel.key, label, at);
    else options.reads?.note(reader.kind === "task" ? reader.taskId : FIRSTMATE_READER, at, label);
  }
  return { label, value: randomBytes(FENCE_VALUE_BYTES).toString("hex"), at };
}

/**
 * A look's items fenced for their reader (`IntegrationsService.look`). A
 * rule's events reach the first mate; a panel's, that panel; a hold's
 * rule's, its task. A rule's run also keeps a copy in Automation's history,
 * which the first mate's pass cleans, so that is noted too. A watch's lines
 * are whatever anyone who writes there wrote, fenced from every kind; only
 * its count of lines that went, the app's own words, stays unfenced.
 */
export function fenceLook(
  options: Pick<IntegrationsServiceOptions, "now" | "reads" | "panelReads">,
  row: Row,
  event: string,
  look: IntegrationLook,
  reader: IntegrationCaller,
): IntegrationLook {
  const watchFence = event === ANSWER_CHANGED ? WATCH_FENCE : undefined;
  const label = row.connection.fence ?? row.binding.fence ?? watchFence;
  if (!label) return look;
  const noted = keptLabelOf(row) !== undefined;
  if (reader.kind === "task" && look.items.length > 0 && noted)
    options.reads?.note(FIRSTMATE_READER, (options.now ?? Date.now)(), label);
  return {
    ...look,
    items: look.items.map((item) =>
      event === ANSWER_CHANGED && isGoneItem(item.id)
        ? item
        : { ...item, summary: fenced(item.summary, freshFence(options, label, reader, noted)) },
    ),
  };
}
