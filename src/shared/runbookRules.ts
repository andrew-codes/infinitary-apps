import { z } from "zod";
import type { AutomationSpec } from "./automation";
import {
  PROJECT_RULE_KEY,
  projectRuleFileSchema,
  projectRuleWhenSchema,
  specOfWhen,
} from "./projectFiles";

/**
 * The folder inside a runbook that holds the automation rules it brings
 * (docs/runbooks.md, "Rules a runbook brings"): each rule a pair,
 * `<key>.json` and `<key>.md`, in the project rule-file format.
 */
export const RUNBOOK_RULES_FOLDER = "rules";

const [every, daily, weekly] = projectRuleWhenSchema.options;

/**
 * When a runbook's rule runs: a project rule file's `when`, where `once`
 * may leave out its time to run as soon as the runbook brings it.
 */
export const runbookRuleWhenSchema = z.discriminatedUnion("kind", [
  every,
  daily,
  weekly,
  z.strictObject({ kind: z.literal("once"), at: z.iso.datetime({ offset: true }).optional() }),
]);

export const runbookRuleFileSchema = projectRuleFileSchema.extend({ when: runbookRuleWhenSchema });

/** A once rule with no time: it runs at the first tick after it is brought. */
export type AtOnceSpec = { kind: "once"; at?: undefined };

/** One rule a runbook's folder brings, as its pair says it. */
export type RunbookRule = {
  key: string;
  name: string;
  spec: AutomationSpec | AtOnceSpec;
  prompt: string;
};

/**
 * The id a brought rule keeps (docs/automation.md, "Rules a runbook
 * brings"): the runbook a copy replaces, or the runbook itself, with the
 * rule's key, so a personal copy keeps the built-in's rule and its history.
 * A key the same as the runbook's id is the id alone, which is how the
 * Heartbeat runbook's rule keeps `heartbeat`. A rule anyone makes has an
 * eight-character hex id, which never holds a slash.
 */
export function runbookRuleId(runbook: string, key: string): string {
  return key === runbook ? runbook : `${runbook}/${key}`;
}

/** Whether a brought rule's file leaves its time out, so it runs once as soon as it is brought. */
export function runsAtOnce(spec: RunbookRule["spec"]): spec is AtOnceSpec {
  return spec.kind === "once" && spec.at === undefined;
}

/**
 * The rules in one runbook's `rules` folder, from its files by name, or the
 * reason the runbook cannot be read. A daily or weekly rule without a zone
 * takes `zone`, the zone of the computer that reads it.
 */
export function readRunbookRules(
  files: ReadonlyMap<string, string>,
  zone: string,
): { rules: RunbookRule[] } | { error: string } {
  const keys = new Set<string>();
  for (const name of files.keys()) {
    const match = /^(.+)\.(json|md)$/.exec(name);
    const key = match?.[1];
    // i18n-exempt: an unreadable runbook's reason, as an added one's is shown (docs/runbooks.md)
    if (!key || !PROJECT_RULE_KEY.test(key) || key.length > 64)
      return { error: `${RUNBOOK_RULES_FOLDER}/${name} is not a rule's .json or .md file.` };
    keys.add(key);
  }
  const rules: RunbookRule[] = [];
  for (const key of [...keys].sort()) {
    const json = files.get(`${key}.json`);
    const md = files.get(`${key}.md`);
    const path = `${RUNBOOK_RULES_FOLDER}/${key}`;
    // i18n-exempt: an unreadable runbook's reason, as an added one's is shown (docs/runbooks.md)
    if (json === undefined) return { error: `${path}.md has no ${key}.json beside it.` };
    // i18n-exempt: an unreadable runbook's reason, as an added one's is shown (docs/runbooks.md)
    if (md === undefined) return { error: `${path}.json has no ${key}.md beside it.` };
    let value: unknown;
    try {
      value = JSON.parse(json);
    } catch {
      // i18n-exempt: an unreadable runbook's reason, as an added one's is shown (docs/runbooks.md)
      return { error: `${path}.json is not valid JSON.` };
    }
    const parsed = runbookRuleFileSchema.safeParse(value);
    if (!parsed.success)
      // i18n-exempt: an unreadable runbook's reason, as an added one's is shown (docs/runbooks.md)
      return { error: `${path}.json has fields a rule file does not take.` };
    const prompt = md.trim();
    // i18n-exempt: an unreadable runbook's reason, as an added one's is shown (docs/runbooks.md)
    if (!prompt) return { error: `${path}.md is empty.` };
    const when = parsed.data.when;
    if (when.kind === "once" && when.at === undefined) {
      rules.push({ key, name: parsed.data.name, spec: { kind: "once" }, prompt });
      continue;
    }
    const read = specOfWhen(`${path}.json`, when as z.infer<typeof projectRuleWhenSchema>, zone);
    if ("faults" in read)
      // i18n-exempt: an unreadable runbook's reason, as an added one's is shown (docs/runbooks.md)
      return { error: `${path}.json names a schedule Automation does not take.` };
    rules.push({ key, name: parsed.data.name, spec: read.spec, prompt });
  }
  return { rules };
}
