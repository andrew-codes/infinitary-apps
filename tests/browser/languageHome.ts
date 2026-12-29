import type { AccountView } from "@shared/accounts";
import {
  AUTOMATION_UNREADABLE,
  type AutomationList,
  type AutomationRule,
  automationRuleSchema,
} from "@shared/automation";
import type { CustomApiView } from "@shared/customApi";
import type { DeviceSignIns } from "@shared/signIns";
import type { Answers } from "./bridge";
import { ADDRESSES } from "./devicesTab";

const NOW = Date.now();
const HOUR = 3_600_000;

const rule = (
  fields: Partial<AutomationRule> &
    Pick<AutomationRule, "id" | "name" | "state" | "spec" | "prompt">,
) =>
  automationRuleSchema.parse({
    revision: 1,
    nextFire: null,
    lastFired: null,
    captainRequested: true,
    ...fields,
  });

const RULES = [
  rule({
    id: "rule_morning",
    name: "Morning summary",
    state: "enabled",
    spec: { kind: "daily", hour: 8, minute: 0, timeZone: "America/Los_Angeles" },
    prompt: "Summarize what changed in the project since yesterday. It is {{scheduled time}}.",
    nextFire: NOW + 20 * HOUR,
  }),
  rule({
    id: "rule_weekly",
    name: "Check for outdated packages",
    state: "paused",
    spec: { kind: "weekly", days: [1], hour: 9, minute: 30, timeZone: "America/Los_Angeles" },
    prompt: "List the packages with a newer version and what each update changes.",
  }),
  rule({
    id: "rule_draft",
    name: "Friday wrap-up",
    state: "draft",
    spec: { kind: "weekly", days: [5], hour: 16, minute: 0, timeZone: "America/Los_Angeles" },
    prompt: "Write a short summary of this week's finished tasks.",
  }),
  rule({
    id: "rule_once",
    name: "Release notes reminder",
    state: "completed",
    spec: { kind: "once", at: NOW - HOUR },
    prompt: "Remind me to send the release notes. It is {{scheduled time}}.",
    lastFired: NOW - HOUR,
  }),
];

export const UNREADABLE: AutomationList = {
  state: "unavailable",
  reason: AUTOMATION_UNREADABLE,
  rules: RULES,
};

/** A team gateway saved on the first mate's computer, its one model checked. */
const SAVED: CustomApiView = {
  accountId: "team-gateway",
  label: "Team gateway",
  baseUrl: "https://llm.example.test/v1",
  mode: "public",
  protocol: "openai-completions",
  keyPresent: true,
  noKey: false,
  headers: [],
  enabled: true,
  allowStorageDefault: false,
  certificates: [],
  models: [
    { id: "qwen3-coder-480b", context: 262_144, output: 8192, checked: true, state: "checked" },
  ],
};

const ACCOUNT: AccountView = {
  id: "team-gateway",
  providerId: "fm-custom-0123456789abcdef",
  kind: "api_key",
  label: "Team gateway",
  enabled: true,
  connected: true,
  pinned: false,
  createdAt: Date.now() - 86_400_000,
};

/** Computers as people name them when they join; the report had six or more. */
export const NAMES = [
  "Studio Mac mini",
  "Build Mac Studio",
  "MacBook Air",
  "Linux workstation",
  "Windows PC",
  "Office iMac",
  "Spare Mac mini",
  "Render box",
];

/** Each in reach, taking the home's connections and following none yet, so each is offered. */
const COMPUTERS: DeviceSignIns[] = NAMES.map((name, index) => ({
  deviceId: `computer-${index + 1}`,
  name,
  onThisMac: false,
  reach: "in-reach",
  customApi: true,
  customFromHome: true,
  signIns: {
    providers: [],
    accounts: [],
    quota: null,
    custom: [],
    forges: { signIns: [], hosts: [] },
  },
  flows: [],
}));

export const authored = new Set([
  ...NAMES,
  SAVED.label,
  `${ADDRESSES.current} · studio.local`,
  ...RULES.flatMap((r) => [r.name ?? "", r.prompt]),
]);
export function withSettings(home: Answers): Answers {
  return {
    ...home,
    "inf:accounts:custom:list": [SAVED],
    "inf:accounts:list": [ACCOUNT],
    "inf:devices:addresses": { ...ADDRESSES, name: "studio.local" },
    "inf:devices:shown": { shown: true },
    "inf:devices:sign-ins": COMPUTERS,
    "inf:secrets:shown": { shown: true },
    "inf:automation:list": UNREADABLE,
    "inf:automation:history": () => [],
    "inf:automation:preview": () => ({ dates: [] }),
    "inf:automation:notes": () => [],
  };
}
