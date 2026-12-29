import type { ProjectFileFault } from "@shared/projectFiles";
import {
  badRuleKeyOf,
  KEY_MAX,
  panelFolderOf,
  ruleKeyOf,
  runbookFolderOf,
} from "@shared/projectFiles";

type Of<K extends ProjectFileFault["kind"]> = Extract<ProjectFileFault, { kind: K }>;

// i18n-exempt: a wake served to the first mate, never shown to a person
const WHAT: { [K in ProjectFileFault["kind"]]: (fault: Of<K>) => string } = {
  "too-large": (fault) => `is larger than ${fault.limit} bytes`,
  "not-text": () => "is not a text file",
  "not-json": () => "is not valid JSON",
  grant: (fault) => `names "${fault.key}", which only the app grants`,
  "unknown-key": (fault) => `has the key "${fault.key}", which a project file does not take`,
  invalid: (fault) => `has an invalid value at "${fault.field}"`,
  "too-often": (fault) => `runs more often than every ${fault.minutes} minutes`,
  "times-apart": (fault) => `has times less than ${fault.minutes} minutes apart`,
  "time-zone": (fault) => `names the time zone "${fault.zone}", which is not one`,
  passed: () => "names a moment that has passed",
  "empty-prompt": () => "is empty",
  unpaired: (fault) => `has no ${fault.missing} beside it`,
  "bad-key": (fault) =>
    badRuleKeyOf(fault.path) === "long"
      ? `has a name longer than ${KEY_MAX} characters; a shorter name passes`
      : "has a name that is not lowercase words joined by hyphens",
  "unknown-file": () => "is not a file the app reads",
};

/**
 * One fault as the first mate reads it (the `project-files-faulty` wake):
 * the file, what is wrong, and what it holds back. Served to a model, so
 * English; the window words the same facts from the catalog.
 */
export function projectFaultWords(fault: ProjectFileFault): string {
  const held = heldBack(fault.path);
  const what = (WHAT[fault.kind] as (fault: ProjectFileFault) => string)(fault);
  return `${fault.path} ${what}${held ? `; ${held}` : ""}.`;
}

function heldBack(path: string): string | undefined {
  const key = ruleKeyOf(path);
  // i18n-exempt: a wake served to the first mate, never shown to a person
  if (key) return `the rule "${key}" is held back`;
  // i18n-exempt: a wake served to the first mate, never shown to a person
  if (path === ".infinitary/settings.json") return "the settings are held back";
  const folder = runbookFolderOf(path);
  // i18n-exempt: a wake served to the first mate, never shown to a person
  if (folder) return `the runbook "${folder}" is held back`;
  const panel = panelFolderOf(path);
  // i18n-exempt: a wake served to the first mate, never shown to a person
  if (panel) return `the panel "${panel}" is held back`;
  return undefined;
}
