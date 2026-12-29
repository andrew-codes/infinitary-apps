import { approvesSecretUses, type DeviceView, isControllingComputer } from "@shared/devices";
import type { FmEvent } from "@shared/events";
import { saidLine } from "@shared/i18n/said";
import type { HomeDevices } from "../devices/homeDevices";
import type { TaskEnvironments } from "../environments/taskEnvironments";
import type { CoreEventSink } from "../events";
import type { HostCapabilities } from "../host";
import type { IntegrationsService } from "../integrations/service";
import type { AppPaths } from "../paths";
import type { PlacedSessions } from "../placed/placedSessions";
import type { ScheduleRecord } from "../storage/scheduleStore";
import type { PageKeys } from "./bringSource";
import { appCommandFolders } from "./commandFolders";
import { SIGNED_SECRET_REMOVALS } from "./fromAWindow";
import { hostSecretsInstall, startSecrets } from "./wiring";

/** How much of an unnamed rule's prompt names it on a card. */
const RULE_NAME_SHOWN = 60;

type SecretsOptions = Parameters<typeof startSecrets>[0];

/**
 * The home's Secrets (docs/secrets.md), built once the crew it raises cards
 * through holds the stack, with which paired devices may approve a use.
 */
export function startHomeSecrets({
  host,
  paths,
  placed,
  beforeAct,
  supervisor,
  tasks,
  environments,
  emit,
  homeName,
  deviceById,
  workDevices,
  devices,
  broadcastEvent,
  alwaysOff,
  pageKeys,
  integrations,
  rules,
}: {
  host: Pick<HostCapabilities, "secrets" | "app">;
  paths: Pick<AppPaths, "userData" | "worktreesDir">;
  placed: Pick<PlacedSessions, "copyFolder">;
  beforeAct: SecretsOptions["beforeUse"];
  supervisor: SecretsOptions["supervisor"];
  tasks: SecretsOptions["tasks"];
  environments: Pick<TaskEnvironments, "insideOf">;
  emit: CoreEventSink;
  homeName: () => string;
  deviceById: (id: string) => DeviceView | undefined;
  workDevices: HomeDevices["work"];
  devices: HomeDevices["pairing"];
  broadcastEvent: (event: FmEvent) => void;
  /** The home's own policy turns Always allowed off (`SecretsSettingsOptions.alwaysOff`). */
  alwaysOff: () => boolean;
  pageKeys: () => PageKeys | undefined;
  integrations: Pick<IntegrationsService, "keyHandOver">;
  /** Every automation rule, once the scheduler stands. */
  rules: () => readonly ScheduleRecord[] | undefined;
}) {
  const approvingComputer = (id: string) => {
    const device = deviceById(id);
    return !!device && isControllingComputer(device) && approvesSecretUses(device);
  };
  const { secrets, secretBrings } = startSecrets({
    host: host.secrets,
    install: hostSecretsInstall(host.app),
    userData: paths.userData,
    worktreesDir: paths.worktreesDir,
    commandFolders: appCommandFolders(host.app),
    placedCopyFolder: (computer, task) => placed.copyFolder(computer, task),
    environmentOf: (task) => environments.insideOf(task),
    beforeUse: beforeAct,
    alwaysOff,
    pageKeys,
    supervisor,
    tasks,
    emit,
    homeName,
    computerName: (device) => deviceById(device)?.name,
    approvingComputer,
    approvingMac: (id) =>
      workDevices.viewSupports(id, SIGNED_SECRET_REMOVALS) && approvingComputer(id),
    approves: (id) => {
      const device = devices.list().find((listed) => listed.id === id);
      return !device || approvesSecretUses(device);
    },
    controller: (id) => {
      const device = deviceById(id);
      return !!device && isControllingComputer(device) && device.abilities?.control.on !== false;
    },
    connections: integrations.keyHandOver,
    listening: (connection) =>
      (rules() ?? [])
        .filter((rule) => rule.connection === connection && rule.state !== "completed")
        .map((rule) => rule.name?.trim() || rule.prompt.trim().slice(0, RULE_NAME_SHOWN)),
    note: (line) => broadcastEvent({ type: "firstmate_note", ...saidLine(line), tone: "info" }),
  });
  for (const place of integrations.keyHandOver.places()) secrets.registerPlace(place);
  workDevices.onViewDevice(() => emit("inf:secrets:changed", {}));
  return { secrets, secretBrings };
}
