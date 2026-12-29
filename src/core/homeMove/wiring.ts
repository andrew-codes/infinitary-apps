import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  approvesSecretUses,
  deviceLabel,
  deviceRunsWork,
  isControllingComputer,
  wordedDeviceLabel,
} from "@shared/devices";
import { hostOfSignInKey } from "@shared/forgeAccounts";
import {
  HOME_DIAL_ORDER,
  HOME_MOVE_ADDED_ADDRESS_CHANGE,
  HOME_MOVE_ARRIVE_STEPS_CHANGE,
  HOME_MOVE_CHANGE,
  HOME_MOVE_PACKS_CHANGE,
  HOME_MOVE_PROGRAMS_CHANGE,
  HOME_MOVE_REACH_CHANGE,
  HOME_MOVE_REACH_DEVICES_CHANGE,
  HOME_MOVE_REACH_PHONE_CHANGE,
  HOME_MOVE_RESUME_CHANGE,
  HOME_MOVE_SECRETS_CHANGE,
  type HomeDialAsk,
} from "@shared/homeMove";
import { forgeSignInHost } from "@shared/integrations";
import { catalogEntry } from "@shared/providers";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { CLEANUP_LOOK_OFFER } from "@shared/runbooks";
import { STANDBY_SECRETS_HYBRID_CHANGE } from "@shared/standby";
import { askingView, askingViewLists } from "../askedFromAView";
import { defaultClaudeConfigDir } from "../claude/claudeQuota";
import { DeviceOutOfReachError } from "../connection/connection";
import type { CoreServices } from "../coreServices";
import { ownComputerName } from "../devices/computerName";
import { runDnsSd, SYSTEM_DNS_SD } from "../devices/dnsSd";
import { localNetworkRefused } from "../devices/nearby";
import type { CoreEventSink } from "../events";
import { sealedSignInValues } from "../forge/signInValues";
import type { HostCapabilities } from "../host";
import { hostEnv } from "../hostEnv";
import { forgeHostIntegrationIds } from "../integrations/providers/forgeHosts";
import { type McpRuns, parseRuns } from "../integrations/providers/mcp/runs";
import { hostPlatform } from "../platform";
import { MOVE_FROM_A_VIEW } from "../secrets/fromAWindow";
import { sealedFor } from "../standby/sealedSecrets";
import { readStandIns } from "../standIns";
import type { ViewWindows } from "../viewWindows";
import { DEVICE_REACH_WAIT_MS, type DevicesReachHost, devicesReach } from "./devicesReach";
import { serviceBeside } from "./joinHere";
import { leaveBehind } from "./leaveBehind";
import { type HomeHandOver, type LocalTask, OutgoingHomeMove } from "./outgoing";
import { pinnedReach, pinnedReachThrough } from "./reach";
import { HOME_MOVING } from "./record";
import { moveSecretsHost } from "./secrets";
import { askSignInsAgain, forgeAccountId } from "./signInAgain";

/**
 * Stops everything the first mate does but its connection to its devices,
 * for the move's last copy (docs/devices.md, "Moving the first mate"): no
 * timer, turn, crewmate or program it started writes the record from here.
 * The rest goes with the process, which the move ends.
 */
async function quiesce(services: CoreServices, stopCopies: () => void): Promise<void> {
  // The copies on other computers stop following before the last copy.
  stopCopies();
  services.jobs.disposeAll();
  services.ticker.stop();
  services.corrections?.stop();
  services.stopWorkPresentation();
  services.stopAsks();
  services.scheduler.stop();
  const firstmate = services.firstmate.dispose();
  const crew = services.supervisor.disposeAll();
  const placedCopies = services.placed.stopCopies();
  (services.browserData ?? services.browsers)?.closeAll();
  services.taskCommands?.close();
  void services.integrations.dispose();
  services.taskProtocol.dispose();
  services.quota.stop();
  const usageSent = services.stopLivenessSweep();
  const panels = services.personal.dispose();
  services.sql.dispose();
  services.automaticPlacement.dispose();
  const records = services.recordReader.dispose();
  await Promise.all([firstmate, crew, placedCopies, records, usageSent, panels]);
  // After the last turn and crewmate, which may still close a task as they
  // end: each close's sweep records the jobs it kept as this computer's,
  // which the stop then names under the entry it makes.
  await services.leftovers.allSettled();
  // After the crew too, whose last callbacks may still keep an answer.
  await services.placed.answersWritten();
  services.stopGitRoute();
}

/**
 * The new home's asks for each sign-in the old home had (`askSignInsAgain`):
 * now, and again whenever the accounts or the hosts where projects live
 * change, so a card goes once its sign-in is here. A host where projects
 * live is in use while a project here lives there or an automation rule
 * waits on its events.
 */
export function askSignInsAgainAt(
  services: CoreServices,
  subscribe: (sink: CoreEventSink) => () => void,
): void {
  const cards = services.supervisor.cards.hostCards;
  const ask = () =>
    askSignInsAgain(
      services.paths.userData,
      {
        providers: () => services.vault.list().map((account) => account.providerId),
        forges: () =>
          services.forges
            .view()
            // Unknown or unavailable is not absent: only the host's own refusal asks again.
            .signIns.filter((signIn) => signIn.state !== "needs_reauth")
            .map((signIn) => forgeAccountId(signIn.key ?? signIn.host, signIn.user)),
        // Each account is asked for on its own: a project uses only the one it records, and
        // one that records none the host's first account, the old home's own host key. An
        // account the old home named no number for is in use by any project on its host.
        forgeInUse: ({ key, user }) =>
          services.repos.list().some((repo) => {
            const host = repo.host?.name;
            if (!host || host !== hostOfSignInKey(key)) return false;
            if (!user) return true;
            return repo.forgeAccount ? repo.forgeAccount === user : key === host;
          }) || forgeHostIntegrationIds(key).some((id) => services.scheduler.listeners(id) > 0),
      },
      {
        ask: (id, signIn, from) => cards.addSignInAgainCard(id, signIn, from),
        revise: (id, signIn, from) =>
          cards.addSignInAgainCard(id, signIn, from, { reviseOnly: true }),
        clear: (id) => cards.clearAuthDecisionCard(id),
      },
    );
  ask();
  subscribe((channel) => {
    if (channel === "inf:quota" || channel === "inf:forges") ask();
  });
}

/**
 * Your other devices the move asks to check its new computer (`devicesReach`): computers that run work by
 * `inf:home:dial`, and windows and phones by the home's own window ask, each listing its own change.
 */
export function devicesReachHost(
  services: Pick<CoreServices, "computers" | "workDevices">,
  viewWindows: Pick<ViewWindows, "ask"> | undefined,
): DevicesReachHost {
  const viewAsk =
    (change: string) =>
    async (deviceId: string, name: string, dialAsk: HomeDialAsk): Promise<unknown> =>
      (
        await viewWindows?.ask({ deviceId, name }, "inf:devices:reach", [dialAsk], undefined, {
          change,
          waitMs: DEVICE_REACH_WAIT_MS,
        })
      )?.result;
  return {
    devices: () => services.computers.list(),
    work: {
      speaks: (deviceId) =>
        services.workDevices.inReach(deviceId) &&
        (services.workDevices
          .version(deviceId)
          ?.changes?.includes(HOME_MOVE_REACH_DEVICES_CHANGE) ??
          false),
      ask: (deviceId, dialAsk) => services.workDevices.ask(deviceId, HOME_DIAL_ORDER, [dialAsk]),
    },
    window: {
      speaks: (deviceId) =>
        viewWindows !== undefined &&
        services.workDevices.viewSupports(deviceId, HOME_MOVE_REACH_DEVICES_CHANGE),
      ask: viewAsk(HOME_MOVE_REACH_DEVICES_CHANGE),
    },
    phone: {
      speaks: (deviceId) =>
        viewWindows !== undefined &&
        services.workDevices.phoneSupports(deviceId, HOME_MOVE_REACH_PHONE_CHANGE),
      ask: viewAsk(HOME_MOVE_REACH_PHONE_CHANGE),
    },
  };
}

/** Where the old home keeps a move's files and its mark, inside its data folder. */
export function homeMoveStaging(userData: string): string {
  return join(userData, HOME_MOVING);
}

export function outgoingHomeMove(
  services: CoreServices,
  host: HostCapabilities,
  emit: CoreEventSink,
  onHomeMoved: (handOver: HomeHandOver | null) => void,
  stopCopies: () => void = () => {},
  /** The windows this home asks, by the same asks the first mate's own go through. */
  viewWindows?: Pick<ViewWindows, "ask">,
): OutgoingHomeMove {
  const userData = services.paths.userData;
  const ownName = () => ownComputerName({ packaged: host.app.packaged, env: process.env });
  const standIns = readStandIns(host.app.packaged, process.env);
  const { homeMoveOfferMs } = standIns;
  // The sealing key's store is the standby lock's, which this computer's work half reads too.
  const lock = host.secrets?.standbyLock;
  // Only macOS asks before an app dials the local network, and only its dns-sd says so.
  const dnsSd = standIns.dnsSd || (hostPlatform() === "darwin" ? SYSTEM_DNS_SD : undefined);
  return new OutgoingHomeMove({
    userData,
    ...(homeMoveOfferMs !== undefined ? { offerMs: homeMoveOfferMs } : {}),
    homeDir: homedir(),
    claudeDir: defaultClaudeConfigDir(hostEnv()),
    appVersion: host.app.version,
    ownName,
    computer: (deviceId) => {
      const device = services.computers.list().find((each) => each.id === deviceId);
      // Named as its row in Settings, Devices names it. This computer's own
      // work service, beside the first mate after a join that failed, is no
      // computer to move to.
      return device && device.id !== serviceBeside(userData, (id) => services.devices.keyPinOf(id))
        ? {
            name: deviceLabel(device),
            shown: wordedDeviceLabel(device),
            runsWork: deviceRunsWork(device.kind),
          }
        : undefined;
    },
    ask: async (deviceId, channel, args) => {
      const signal = services.policy.remoteAccessSignal(["work-computers"]);
      const checkReach = () => {
        if (signal.aborted) throw new DeviceOutOfReachError(undefined, { deviceId });
      };
      checkReach();
      try {
        const answer = await services.workDevices.ask(deviceId, channel, args);
        checkReach();
        return answer;
      } catch (error) {
        checkReach();
        throw error;
      }
    },
    inReach: (deviceId) =>
      !services.policy.remoteAccessSignal(["work-computers"]).aborted &&
      services.workDevices.inReach(deviceId),
    speaksMove: (deviceId) =>
      services.workDevices.inReach(deviceId) &&
      // The record crosses only in packs (`home-move-packs`), and only to a
      // computer that listens for the reach check (`home-move-reach`).
      [HOME_MOVE_CHANGE, HOME_MOVE_PACKS_CHANGE, HOME_MOVE_REACH_CHANGE].every(
        (change) => services.workDevices.version(deviceId)?.changes?.includes(change) ?? false,
      ),
    speaksAddedAddress: (deviceId) =>
      services.workDevices.version(deviceId)?.changes?.includes(HOME_MOVE_ADDED_ADDRESS_CHANGE) ??
      false,
    speaksResume: (deviceId) =>
      services.workDevices.version(deviceId)?.changes?.includes(HOME_MOVE_RESUME_CHANGE) ?? false,
    speaksPrograms: (deviceId) =>
      services.workDevices.version(deviceId)?.changes?.includes(HOME_MOVE_PROGRAMS_CHANGE) ?? false,
    speaksArriveSteps: (deviceId) =>
      services.workDevices.version(deviceId)?.changes?.includes(HOME_MOVE_ARRIVE_STEPS_CHANGE) ??
      false,
    pinOf: (deviceId) => services.devices.keyPinOf(deviceId),
    dial: pinnedReach,
    // A window here dials a Tailscale address through this built-in Tailscale after the move, so the check does too.
    dialTailscale: () =>
      services.tailscale.status().state === "running"
        ? pinnedReachThrough((target, timeoutMs, signal) =>
            services.tailscale.dial(target, timeoutMs, signal),
          )
        : null,
    devicesReach: (to, ask) => devicesReach(devicesReachHost(services, viewWindows), to, ask),
    remoteAccessSignal: () => services.policy.remoteAccessSignal(["work-computers"]),
    ...(dnsSd
      ? { localNetworkRefused: (signal) => localNetworkRefused(runDnsSd(dnsSd), signal) }
      : {}),
    homeNumber: () => services.devices.homeNumber(),
    raiseHomeNumber: (homeNumber) => services.devices.raiseHomeNumber(homeNumber),
    homeKey: () => services.devices.identity().pin,
    addMovedHome: (name, destinationId) => services.devices.addMovedHome(name, destinationId),
    removeMovedHome: (deviceId) => services.devices.removeMovedHome(deviceId),
    keptJobs: services.leftovers.keptJobs,
    leaveBehind: (deviceId, leave) =>
      leaveBehind(userData, services.devices, deviceId, leave, (line) =>
        console.warn(`[home-move] ${line}`),
      ),
    localTasks: async (to, signal) => {
      const found: LocalTask[] = [];
      for (const record of services.tasks.listActive()) {
        if (services.supervisor.moves.computerOf(record) !== RUNS_ON_THIS_MAC) continue;
        const handle = `${record.key || record.id} "${record.title}"`;
        const move = record.shape?.computer_move;
        const moving = move
          ? {
              to: move.to,
              ...(move.problem ? { problem: `${handle} cannot move: ${move.problem}` } : {}),
            }
          : undefined;
        signal?.throwIfAborted();
        const options = await services.supervisor.moves.readMoveOptions(record.id, new Set([to]));
        // Movable means movable to this computer: its own refusal shows before the click.
        const destination = options.ok
          ? options.destinations.find((each) => each.id === to)
          : undefined;
        const unavailable = options.ok
          ? (destination?.unavailable ??
            (destination ? undefined : "that computer cannot take it."))
          : undefined;
        found.push({
          id: record.id,
          handle,
          ...(moving ? { moving } : {}),
          ...(options.ok && !unavailable
            ? { movable: true }
            : {
                movable: false,
                refusal: options.ok ? `${handle} cannot move: ${unavailable}` : options.text,
                ...(destination?.unanswered ? { unanswered: true as const } : {}),
              }),
        });
      }
      return found;
    },
    moveTask: (taskId, to) => services.supervisor.moves.requestComputerMove(taskId, to, "captain"),
    cancelTask: (taskId) => {
      void services.supervisor.moves.cancelComputerMove(taskId, "captain");
    },
    projects: () => {
      const projects = services.repos
        .list()
        .filter((repo) => repo.kind !== "personal")
        .map((repo) => ({ id: repo.id, path: repo.path }));
      // The local-only repository of tasks with no project crosses like a project.
      const own = services.paths.defaultWorkspaceDir;
      if (existsSync(join(own, ".git")) && !projects.some((project) => project.path === own))
        projects.push({ id: "default-workspace", path: own });
      return projects;
    },
    providers: () => {
      const seen = new Map<string, string>();
      for (const account of services.vault.list())
        if (!seen.has(account.providerId))
          seen.set(account.providerId, catalogEntry(account.providerId)?.name ?? account.label);
      return [...seen].map(([id, name]) => ({ id, name: name.slice(0, 64) }));
    },
    forges: () => {
      const rows = services.forges.view().signIns;
      // A host with several accounts names each by its login, so each asks on its own line.
      return rows.map((signIn) => ({
        host: signIn.key ?? signIn.host,
        ...(signIn.user ? { user: signIn.user } : {}),
        name:
          signIn.login && rows.filter((row) => row.host === signIn.host).length > 1
            ? `${signIn.name} (${signIn.login})`
            : signIn.name,
      }));
    },
    firstMateProvider: () => services.settings.getFirstmateModel()?.provider ?? null,
    signInsThere: async (deviceId) => {
      const there = await services.deviceSignIns.signInsOf(deviceId);
      if (!there) return null;
      return {
        providers: there.accounts.map((account) => account.providerId),
        forges: (there.forges?.signIns ?? []).map((signIn) =>
          forgeAccountId(signIn.key ?? signIn.host, signIn.user),
        ),
      };
    },
    sshComputers: () =>
      services.devices.sshConnections().map((each) => {
        const device = services.computers.list().find((one) => one.id === each.deviceId);
        return { id: each.deviceId, name: device ? deviceLabel(device) : each.address };
      }),
    secretsKept: () => {
      const dir = join(userData, "secrets");
      return existsSync(dir) && readdirSync(dir).length > 0;
    },
    ...(lock
      ? { sealSignIns: () => services.forges.sealForLeaving(sealedSignInValues(lock)) }
      : {}),
    secretsGoTo: (deviceId) => sealedFor(userData, deviceId),
    moveSecrets: moveSecretsHost(
      userData,
      services.secrets,
      (deviceId) =>
        services.workDevices.inReach(deviceId) &&
        (services.workDevices.version(deviceId)?.changes?.includes(HOME_MOVE_SECRETS_CHANGE) ??
          false),
      host.secrets?.approver,
      (deviceId) =>
        services.workDevices.version(deviceId)?.changes?.includes(STANDBY_SECRETS_HYBRID_CHANGE) ??
        false,
      () => {
        const paired = askingView();
        if (!paired || !viewWindows || !askingViewLists(MOVE_FROM_A_VIEW)) return undefined;
        const controller = services.computers.list().find((device) => device.id === paired);
        if (!controller) return undefined;
        return {
          paired,
          active: () =>
            services.workDevices.viewSupports(paired, MOVE_FROM_A_VIEW) &&
            services.devices
              .list()
              .some(
                (device) =>
                  device.id === paired &&
                  isControllingComputer(device) &&
                  approvesSecretUses(device),
              ),
          ask: async (challenge) =>
            (
              await viewWindows.ask(
                { deviceId: paired, name: deviceLabel(controller) },
                "inf:devices:confirm-move",
                [challenge],
                undefined,
                { change: MOVE_FROM_A_VIEW },
              )
            ).result,
        };
      },
    ),
    integrationsSignedIn: () =>
      services.integrations
        .view()
        .integrations.filter((integration) => integration.account !== null)
        .map((integration) => {
          const forgeHost = forgeSignInHost(integration);
          // Google's sign-in and an MCP server's keys live in Secrets where this run keeps them (docs/secrets.md, "App services").
          const inSecrets =
            services.secrets.shown() &&
            (integration.kind === "google" || integration.kind === "mcp");
          return {
            name: integration.name,
            ...(forgeHost ? { forgeHost } : {}),
            ...(inSecrets ? { inSecrets } : {}),
          };
        }),
    localServers: () =>
      services.integrations.view().integrations.flatMap((integration) => {
        if (integration.kind !== "mcp" || integration.runs === undefined) return [];
        let runs: McpRuns;
        try {
          runs = parseRuns(integration.runs);
        } catch {
          return [];
        }
        if (runs.kind !== "program") return [];
        const path = runs.env.PATH;
        return [
          {
            name: integration.name,
            program: runs.command,
            ...(path === undefined ? {} : { path }),
          },
        ];
      }),
    quiesce: () => quiesce(services, stopCopies),
    hold: (why) => services.workDevices.hold(why),
    tellMoved: (moved) => services.workDevices.tellMoved(moved),
    onMoved: (handOver) => onHomeMoved(handOver),
    onStopped: () => onHomeMoved(null),
    emit: (progress) => emit("inf:home-move:progress", progress),
    stagingDir: homeMoveStaging(userData),
    cleanupOffered: () => services.runbooks.offers().has(CLEANUP_LOOK_OFFER),
    askLook: (look) =>
      services.firstmate.notifyOp({ facts: { kind: "move-space-asked", ...look } }, "agent"),
  });
}
