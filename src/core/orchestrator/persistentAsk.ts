import { PERSISTENT_BUDGET_MS } from "@shared/reasoning";
import { formatServedLocalTime } from "../prompts/timeZone";
import type { PersistentAsk, PersistentSelection } from "../session/session";
import type { CrewCore } from "./crewCore";

type ModelRef = { provider: string; id: string };

/**
 * Whether the task asks for Persistent on `model` (docs/model-lists.md,
 * "Persistent"): the captain named it for the task, or, with no effort
 * named, the model's Settings choice in the task's level is Persistent and
 * the task's care is not Quick, which steps that choice down to Max.
 */
export function asksPersistent(
  core: Pick<CrewCore, "options" | "briefs">,
  taskId: string,
  model: ModelRef,
): boolean {
  const shape = core.options.tasks.get(taskId)?.shape;
  if (shape?.override_reasoning !== undefined)
    return shape.override_reasoning === "max" && shape.override_persistent === true;
  const routed = core.options.router?.servedChoice(taskId);
  if (!routed || routed.model.provider !== model.provider || routed.model.id !== model.id)
    return false;
  if (!core.options.router?.persistentChoice(model, routed.slot)) return false;
  return core.briefs.deriveRigor(taskId) !== "quick";
}

/**
 * What one crew request of the task asks, read before it is sent and
 * writing nothing; the computer that sends it checks its account's list
 * (`persistentRuntime`). The time budget runs from the first request that
 * went at Persistent (`notePersistent` keeps that start); until one has, it
 * would start now.
 */
export function persistentAskFor(
  core: Pick<CrewCore, "options" | "briefs" | "now">,
  taskId: string,
  model: ModelRef,
): PersistentAsk {
  if (!asksPersistent(core, taskId, model)) return undefined;
  const since = core.options.tasks.get(taskId)?.shape?.persistent_since ?? core.now();
  return { until: since + PERSISTENT_BUDGET_MS };
}

/**
 * The first request that went at Persistent starts the time budget its ask
 * named; a request at Max starts none (`TaskPlacement.persistentSince` keeps
 * the first start).
 */
export function startPersistentBudget(
  core: Pick<CrewCore, "options">,
  taskId: string,
  selection: PersistentSelection,
): void {
  if (selection.sent === "persistent" && selection.until !== undefined)
    core.options.tasks.placement.persistentSince(taskId, selection.until - PERSISTENT_BUDGET_MS);
}

/** The task record's line for what a request went at, in English as every speed note is. */
export function persistentNote(
  model: ModelRef & { name?: string },
  selection: PersistentSelection,
  zone?: string,
): string {
  const name = model.name ?? model.id;
  if (selection.sent === "persistent")
    // i18n-exempt: a task record note
    return `${name}: Persistent reasoning${selection.until !== undefined ? ` until ${formatServedLocalTime(selection.until, zone)}` : ""}.`;
  // i18n-exempt: a task record note
  if (!selection.reason) return `${name}: Persistent stopped. Back to Max reasoning.`;
  // i18n-exempt: a task record note
  return `${name}: Persistent requested. Using Max on the same model and account because ${selection.reason}.`;
}
