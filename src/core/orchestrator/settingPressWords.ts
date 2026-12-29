import { createHash } from "node:crypto";
import type { DeviceAbility } from "@shared/deviceAbilities";
import { offersStandby } from "@shared/deviceActs";
import {
  approvesSecretUses,
  type DeviceView,
  deviceLabelSaid,
  deviceRunsWork,
} from "@shared/devices";
import { lastSwitch } from "@shared/firstMateRoles";
import { type Said, said } from "@shared/i18n/said";
import type { KeptJobView } from "@shared/keptJobs";
import type { SettingPressAction } from "@shared/settingPress";
import { runsForAnotherFirstmate } from "@shared/sshConnection";

/**
 * What the home reads to write a setting's card and to check its press. Every
 * read is synchronous, so the last check and the change share one step.
 */
export type SettingFacts = {
  devices: () => readonly DeviceView[];
  homeName: () => string;
  abilitiesUnreadable: () => boolean;
  keepsCopy: (deviceId: string) => boolean;
  /** Whether this home can keep copies on other computers now, its organization's policy included. */
  copiesOpen: () => boolean;
  scheduler: {
    isOn: (computerId: string | null) => boolean;
    canTurn: () => boolean;
    waiting: (computerId: string | null) => number;
  };
  keptJobs: () => readonly KeptJobView[];
};

/** A setting the home would refuse to change, with the words that say why. */
export class SettingRefused extends Error {
  constructor(readonly why: Said) {
    super(why.m);
  }
}

export type SettingOffer = {
  /** One card per setting, so asking again, or for the opposite, revises it. */
  id: string;
  title: Said;
  paragraphs: Said[];
  label: Said;
  danger: boolean;
  /** Runs wait there and the card says they start: the press answers that question. */
  startWaiting?: true;
  /** The last switch on: Settings asks to remove the computer instead, and so does the card. */
  remove?: string;
  stands: string;
};

function slug(id: string): string {
  // Two ids that differ only in punctuation must not share a card.
  const tail = createHash("sha256").update(id).digest("hex").slice(0, 8);
  const lead = id
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${lead}-${tail}`;
}

type Drawn = Omit<SettingOffer, "id" | "stands"> & {
  /** The facts that must still hold where they are fewer than the words, such as a count that may move. */
  holds?: readonly unknown[];
};

function offer(id: string, target: unknown, drawn: Drawn): SettingOffer {
  const { holds, ...words } = drawn;
  const facts = holds ?? [words.title, words.paragraphs, words.remove ?? null];
  return {
    id,
    ...words,
    stands: createHash("sha256")
      .update(JSON.stringify([target, facts]))
      .digest("hex")
      .slice(0, 16),
  };
}

const refuse = (why: Said): never => {
  throw new SettingRefused(why);
};

function listed(facts: SettingFacts, deviceId: unknown): DeviceView {
  return facts.devices().find((each) => each.id === deviceId) ?? refuse(said("devicesPressGone"));
}

function abilityOffer(facts: SettingFacts, value: Record<string, unknown>): SettingOffer {
  const device = listed(facts, value.deviceId);
  const ability = value.ability as DeviceAbility;
  const on = value.on === true;
  const label = deviceLabelSaid(device);
  const id = `app-device-ability-${ability}-${slug(device.id)}`;
  const target = [device.id, ability, on];
  if (facts.abilitiesUnreadable()) refuse(said("settingsDevicesAbilityUnreadable"));
  const { abilities } = device;
  if (!abilities) return refuse(said("settingsDevicesAbilityUnreadable"));
  if (abilities[ability].fixed) refuse(said("devicesPressFixed", { device: label }));
  if (abilities[ability].on === on) refuse(said("devicesPressAlready"));
  if (on)
    return offer(id, target, {
      title:
        ability === "control"
          ? said("devicesAbilityCardControlOnTitle", { device: label })
          : said("devicesAbilityCardWorkOnTitle", { device: label }),
      paragraphs: [
        ability === "control"
          ? said("devicesAbilityCardControlOn")
          : said("devicesAbilityCardWorkOn"),
        said("devicesAbilityCardOnlyYou"),
      ],
      label: said("devicesAbilityCardTurnOn"),
      danger: false,
    });
  const roles = {
    control: abilities.control.on,
    work: abilities.work.on,
    run: facts.keepsCopy(device.id),
  };
  const title =
    ability === "control"
      ? said("devicesAbilityCardControlOffTitle", { device: label })
      : said("devicesAbilityCardWorkOffTitle", { device: label });
  if (lastSwitch(roles, ability))
    return offer(id, target, {
      title,
      paragraphs: [said("settingsDevicesLastAbilityAsk", { device: label })],
      label: said("settingsDevicesRemoveButton"),
      danger: true,
      remove: device.id,
    });
  const runs = device.runs ?? [];
  return offer(id, target, {
    title,
    paragraphs:
      ability === "control"
        ? [
            said("devicesAbilityCardControlOff"),
            ...(approvesSecretUses(device) ? [said("settingsDevicesControlOffSecrets")] : []),
            said("devicesPressFromThere", { device: label }),
          ]
        : [
            said("devicesAbilityCardWorkOff"),
            ...(runs.length > 0
              ? [
                  said("settingsDevicesWorkOffProjects", {
                    projects: runs.join(", "),
                    home: facts.homeName(),
                  }),
                ]
              : []),
          ],
    label: said("settingsDevicesAbilityTurnOff"),
    danger: true,
  });
}

function schedulerOffer(facts: SettingFacts, value: Record<string, unknown>): SettingOffer {
  const computerId = value.deviceId as string | null;
  const on = value.on === true;
  const device = computerId === null ? undefined : listed(facts, computerId);
  const label = device ? deviceLabelSaid(device) : facts.homeName();
  if (device && !deviceRunsWork(device.kind)) refuse(said("devicesPressFixed", { device: label }));
  if (!facts.scheduler.canTurn()) refuse(said("settingsDevicesSchedulerUnreadable"));
  if (facts.scheduler.isOn(computerId) === on) refuse(said("devicesPressAlready"));
  const id = `app-device-scheduler-${device ? slug(device.id) : "home"}`;
  const target = [computerId, on];
  if (on)
    return offer(id, target, {
      title: said("devicesPressSchedulerOnTitle", { device: label }),
      paragraphs: [said("settingsDevicesSchedulerLine", { device: label })],
      label: said("devicesAbilityCardTurnOn"),
      danger: false,
    });
  const waiting = facts.scheduler.waiting(computerId);
  const title = said("settingsDevicesSchedulerOffAsk", { device: label });
  return offer(id, target, {
    title,
    paragraphs: [
      said("devicesPressSchedulerOff"),
      ...(waiting > 0 ? [said("settingsDevicesSchedulerOffWaiting", { count: waiting })] : []),
      said("settingsDevicesSchedulerOffGoing"),
    ],
    label: said("settingsDevicesAbilityTurnOff"),
    danger: true,
    ...(waiting > 0 ? { startWaiting: true as const } : {}),
    // Settings' own question stays good while the count moves; whether any run waits is the fact.
    holds: [title, waiting > 0],
  });
}

function copyOffer(facts: SettingFacts, value: Record<string, unknown>): SettingOffer {
  const device = listed(facts, value.deviceId);
  const label = deviceLabelSaid(device);
  if (!facts.copiesOpen()) refuse(said("devicesPressNoCopies"));
  // A computer that left for another first mate keeps its other switches in Settings, so only this card refuses it.
  if (!deviceRunsWork(device.kind) || runsForAnotherFirstmate(device.ssh))
    refuse(said("devicesPressFixed", { device: label }));
  if (facts.keepsCopy(device.id)) refuse(said("devicesPressAlready"));
  if (!offersStandby(device, false)) refuse(said("settingsDevicesAbilityFixedRemoving"));
  return offer(`app-standby-keep-${slug(device.id)}`, device.id, {
    title: said("devicesPressCopyTitle", { device: label }),
    paragraphs: [said("settingsDevicesAbilityRunLine")],
    label: said("devicesPressCopyKeep"),
    danger: false,
  });
}

function forgetOffer(facts: SettingFacts, value: Record<string, unknown>): SettingOffer {
  const job =
    facts.keptJobs().find((each) => each.id === value.id) ?? refuse(said("devicesPressJobGone"));
  if (!job.removeFailed) refuse(said("devicesPressJobRemove"));
  return offer(`app-kept-job-forget-${slug(job.id)}`, job.id, {
    title: said("devicesPressForgetTitle", { job: job.label }),
    paragraphs: [said("devicesPressForget", { computer: job.computerName })],
    label: said("devicesPressForgetIt"),
    danger: true,
  });
}

/**
 * A setting's card as the home's facts stand now, or `SettingRefused` where
 * Settings would refuse the change. The one owner of these cards' words,
 * refusals and what a press must find unchanged: the ask, the check before the
 * card closes and the check in the change's own step all read it.
 */
export function settingOffer(
  facts: SettingFacts,
  action: SettingPressAction,
  value: Record<string, unknown>,
): SettingOffer {
  switch (action) {
    case "device-ability":
      return abilityOffer(facts, value);
    case "device-scheduler":
      return schedulerOffer(facts, value);
    case "standby-keep":
      return copyOffer(facts, value);
    case "kept-job-forget":
      return forgetOffer(facts, value);
  }
}
