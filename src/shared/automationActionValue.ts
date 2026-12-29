import type { AutomationList, AutomationRule } from "./automation";
import { cutText } from "./textCut";

/** One rule by id, label and state: enough to name it in a change. */
function named(rule: AutomationRule) {
  return { id: rule.id, label: rule.name ?? cutText(rule.prompt, 80), state: rule.state };
}

/** One rule as an edit reads it, its whole prompt included. */
function whole(rule: AutomationRule) {
  return {
    id: rule.id,
    name: rule.name,
    state: rule.state,
    spec: rule.spec,
    prompt: rule.prompt,
    projectId: rule.projectId,
    ...(rule.standingStarts ? { standingStarts: rule.standingStarts } : {}),
    nextFire: rule.nextFire,
    lastFired: rule.lastFired,
    captainRequested: rule.captainRequested,
    ...(rule.stopped ? { stopped: rule.stopped } : {}),
    ...(rule.failing ? { failing: rule.failing } : {}),
    ...(rule.source
      ? {
          source: {
            repository: rule.source.repository,
            files: [rule.source.json, rule.source.md],
            commit: rule.source.commit,
          },
        }
      : {}),
    ...(rule.pending ? { pending: rule.pending } : {}),
  };
}

/** Why the rules are the last ones read, when the list cannot be read now. */
function unreadable(list: AutomationList) {
  return list.state === "unavailable" ? { unavailable: list.reason } : {};
}

/**
 * The automation lines' current value in `app_state`: every rule briefly,
 * never its prompt, since the list grows with the rules and the first mate's
 * conversation keeps each answer. With `runs`, each rule also carries when it
 * runs and what stops it. The read `automation.rule` answers one rule whole.
 */
export function automationValue(
  current: unknown,
  { runs = false }: { runs?: boolean } = {},
): Record<string, unknown> {
  const list = current as AutomationList;
  return {
    rules: list.rules.map((rule) => ({
      ...named(rule),
      ...(runs
        ? {
            nextFire: rule.nextFire,
            lastFired: rule.lastFired,
            ...(rule.stopped ? { stopped: rule.stopped } : {}),
            ...(rule.failing ? { failing: rule.failing } : {}),
          }
        : {}),
    })),
    ...unreadable(list),
  };
}

/**
 * What a change to one rule answers: that rule alone, whole after an edit,
 * or null once the list no longer holds it.
 */
export function changedAutomation(
  current: unknown,
  id: unknown,
  as: "named" | "whole",
): Record<string, unknown> {
  const list = current as AutomationList;
  const rule = list.rules.find((entry) => entry.id === id);
  return {
    rule: rule ? (as === "whole" ? whole(rule) : named(rule)) : null,
    ...unreadable(list),
  };
}
