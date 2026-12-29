import { inSeatCommands } from "../axi/appToolWords";

/**
 * The pointer a wake about a task carries to the Automation rule whose run
 * led to it (docs/automation.md, "A rule's pointer on a wake"): the rule's
 * id and name, never its prompt. The first mate last saw a rule's prompt on
 * that rule's own wake, and a compaction since may have dropped it, so the
 * pointer says where to read it whole; a prompt still in view is not served
 * again.
 */

/** A rule as a wake names it. */
export type WakeRule = { id: string; name: string };

/** The first mate's read that answers one rule whole by its id (`APP_READS`, src/core/pi/appReads.ts). */
export const AUTOMATION_RULE_READ = "automation.rule";

/** The pointer's sentence; `task` names the task the wake is about, by key where the wake names several. */
// i18n-exempt: a wake served to the first mate's model
export function rulePointerText(rule: WakeRule | undefined, task = "This task"): string {
  if (!rule) return "";
  // i18n-exempt: a wake served to the first mate's model
  return ` ${task}'s work came from a run of the automation "${rule.name}" (rule ${rule.id}). Follow that rule's prompt for it; if the prompt is not in your context whole, read it first with ${inSeatCommands(`app_state read ${AUTOMATION_RULE_READ}, args {"id":"${rule.id}"}`)}.`;
}
