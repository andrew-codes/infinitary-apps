import * as m from "@shared/i18n/messages.generated";
import {
  decisionWords,
  SAVED_DECISION_WORDS,
  SECRET_DEVICE_WORDS,
  SECRETS_WORDS,
  type SecretsView,
} from "@shared/secrets";
import type { ApprovalDevice, Authority, Rule } from "./authority";

type About = Extract<
  NonNullable<SecretsView["question"]>["about"],
  { kind: "rule" | "device" | "always" }
>;
export type RemovalQuestion = {
  group: string;
  about: About;
  title: string;
  lines: readonly string[];
  confirm: string;
  keep: string;
  saved: string;
  secret?: string;
  unchanged: string;
};

export function stopDevice(device: ApprovalDevice): RemovalQuestion {
  return {
    group: `forget-device-${device.device}`,
    about: { kind: "device", device: device.device },
    title: SECRET_DEVICE_WORDS.stopTitle(device.label),
    lines: SECRET_DEVICE_WORDS.stopLines(device.label),
    confirm: SECRETS_WORDS.stopApprovals,
    keep: SECRET_DEVICE_WORDS.keep,
    saved: SECRET_DEVICE_WORDS.stopped(device.label),
    unchanged: SECRET_DEVICE_WORDS.unchanged,
  };
}

export function removeRule(rule: Rule, name: string): RemovalQuestion {
  const words = SAVED_DECISION_WORDS;
  return {
    group: "rules",
    about: { kind: "rule", rule: rule.id },
    title: words.removeTitle,
    lines: [decisionWords(rule, name), words.removeBody, words.confirm],
    confirm: words.removeConfirm,
    keep: words.keep,
    saved: words.saved,
    secret: name,
    unchanged: words.unchanged,
  };
}

/** Asks you again on a secret set to Always allowed (docs/secrets.md, "Always allowed"). */
export function alwaysOff(ref: string, name: string): RemovalQuestion {
  return {
    group: `always-${ref}`,
    about: { kind: "always", ref },
    title: m.settingsSecretsAlwaysOffTitle({ name }),
    lines: [m.settingsSecretsAlwaysOffBody(), SAVED_DECISION_WORDS.confirm],
    confirm: m.settingsSecretsAlwaysOffAnswer(),
    keep: m.settingsSecretsAlwaysOffKeep(),
    saved: m.settingsSecretsAlwaysOffSaved({ name }),
    unchanged: SAVED_DECISION_WORDS.unchanged,
  };
}

export function withoutRemoval(authority: Authority, about: About) {
  return {
    ...(about.kind === "always"
      ? { alwaysAllowed: (authority.alwaysAllowed ?? []).filter((ref) => ref !== about.ref) }
      : {}),
    rules:
      about.kind === "rule"
        ? authority.rules.filter(({ id }) => id !== about.rule)
        : authority.rules,
    devices:
      about.kind === "device"
        ? authority.devices.filter(({ device }) => device !== about.device)
        : authority.devices,
  };
}
