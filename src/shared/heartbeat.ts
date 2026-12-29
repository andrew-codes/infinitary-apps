/**
 * The wake a copy of the Heartbeat runbook made before runbooks brought
 * rules names in its manifest's `wakes` (docs/runbooks.md, "Rules a runbook
 * brings"): such a copy holds no rule file of its own, so it brings the
 * built-in's rule. The built-in brings its rule from its `rules` folder and
 * names no wake.
 */
export const HEARTBEAT_WAKE = "heartbeat";

/**
 * The id of the rule the Heartbeat runbook brings: its rule file's key,
 * which is the runbook's id, so the id is the runbook's alone
 * (`runbookRuleId`). A rule anyone makes gets an eight-character hex id, so
 * this id never names another rule. The Scheduler gives this rule the
 * heartbeat's own beat timing (docs/automation.md, "The heartbeat").
 */
export const HEARTBEAT_RULE_ID = "heartbeat";
