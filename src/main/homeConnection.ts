import { openCommandDoor } from "@core/axi/commandDoor";
import {
  type BrowserDoorFiles,
  type BrowserDoorOptions,
  startBrowserDoor,
} from "@core/connection/browserDoor";
import { type ConnectionOptions, startConnection } from "@core/connection/connection";
import { CONTRACT_CHANGES, changeLists } from "@core/connection/contractChanges";
import type { Core } from "@core/index";
import { loopbackCaller } from "@core/placed/loopbackCaller";
import { LOCAL_YES_CALLER_UNREAD, LOCAL_YES_CREW_REFUSED } from "@core/policy/localYesDoor";
import { tailscaleCallerOf } from "@core/tailscale/callerTag";
import { deviceLabel } from "@shared/devices";
import { PROTOCOL_VERSION } from "@shared/protocolVersion";
import { tailscaleCallerLabel } from "@shared/tailscale";

export function openHomeConnection(
  core: Core,
  nameNow: () => string | undefined,
  options: Pick<
    ConnectionOptions,
    | "localDoorOpened"
    | "localDoorRun"
    | "protocolVersion"
    | "viewFloor"
    | "changes"
    | "speaks"
    | "appVersion"
  > & {
    /** The built window and web bridge the browser door serves (docs/browser-door.md); absent, no door. */
    browserFiles?: BrowserDoorFiles;
    /** The window's frame hosts, which the door serves its paired browsers (docs/browser-door.md, "Frames"). */
    browserFrames?: BrowserDoorOptions["frames"];
  },
) {
  const { browserFiles, browserFrames, ...connectionOptions } = options;
  const browsers = core.services.pairedBrowsers;
  // The captain's own command enters at the local door, as the
  // captain, while its switch in Integrations is on (docs/axi-commands.md).
  const commandDoor = openCommandDoor(core);
  const connection = startConnection({
    dispatch: core.dispatch,
    events: core.events,
    devices: core.services.resetFarewells.answering(core.services.devices),
    policy: core.services.policy,
    localDoor: core.paths.localDoorDir,
    ...connectionOptions,
    // A paired browser is a window held while its key is (docs/browser-door.md).
    browsers: {
      any: () => browsers.pairing.any(),
      holds: (id) => browsers.pairing.holds(id),
      remove: (id) => browsers.pairing.remove(id),
      subscribe: (listener) => browsers.pairing.subscribe(listener),
      // The key its frame paths carry on the door (docs/browser-door.md, "Frames").
      frameKey: (id) => browsers.framesFor(id)?.keyOf(id) ?? null,
    },
    // Where devices find this computer: every address a link may carry.
    address: () => core.services.devices.listenHosts(),
    port: core.services.devices.port,
    // The name the person chose for this computer, read on each welcome (docs/devices.md, "A name the person chooses").
    name: () => core.services.devices.names.own() ?? nameNow(),
    // What a command on another Mac gets from this one, and what a
    // computer that names its system gets (docs/devices.md).
    app: () => core.services.appBundle(),
    build: (system, chip, kind) => core.services.farBuild(system, chip, kind),
    // What a computer matched to this run from source builds (docs/devices.md, "Matching the home's build").
    source: () => core.services.homeSource(),
    ...(commandDoor ? { command: commandDoor.serve } : {}),
    // The yes at this computer (docs/managed-policy.md, "A yes on this computer").
    localYes: core.services.localYes,
    deviceName: (deviceId) => {
      const device = core.services.devices.list().find((each) => each.id === deviceId);
      if (device) return deviceLabel(device) || undefined;
      return browsers.pairing.nameOf(deviceId);
    },
    crewAtDoor: async (ends) => {
      const groups = core.services.shellGroups;
      const reading = await loopbackCaller(ends, {
        appPid: process.pid,
        ...(groups ? { shells: (group: number) => groups.of(group) } : {}),
      });
      if (reading.status === "checked") return reading.crew ? LOCAL_YES_CREW_REFUSED : undefined;
      return reading.status === "unreadable" ? LOCAL_YES_CALLER_UNREAD : undefined;
    },
  });
  core.services.tailscale.onIncomingSocket((socket) => connection.acceptSocket?.(socket));
  const door = browserFiles
    ? startBrowserDoor({
        browsers: browsers.pairing,
        files: () => browserFiles,
        accept: (request, socket, head, browser) => {
          if (!connection.acceptBrowser?.(request, socket, head, browser.id)) return;
          // Shown on the browser's row; who gets in was decided by its key and Origin alone.
          const caller = tailscaleCallerLabel(tailscaleCallerOf(request.socket));
          browsers.noteConnection(browser.id, 1, caller);
          socket.once("close", () => browsers.noteConnection(browser.id, -1));
        },
        allows: () => browsers.allows(),
        tailscale: () => browsers.doorTailscale(),
        tailnet: () => browsers.doorTailnet(),
        onServed: () => browsers.noteServed(),
        shown: (said) => browsers.pushes.noteShown(said),
        port: browsers.port,
        ...(browserFrames ? { frames: browserFrames } : {}),
        facts: () => ({
          protocolVersion: connectionOptions.protocolVersion ?? PROTOCOL_VERSION,
          appVersion: connectionOptions.appVersion ?? "0.0.0",
          ...changeLists(connectionOptions.changes ?? CONTRACT_CHANGES.names),
        }),
      })
    : null;
  if (door) browsers.attachDoor(door);
  // The door follows the Tailscale name and certificate, and the policy, as they change.
  const stopBrowsers = browsers.subscribe(() => void door?.reconcile());
  const stopPolicy = core.services.policy.subscribe(() => void door?.reconcile());
  return {
    ...connection,
    close: async () => {
      stopBrowsers();
      stopPolicy();
      await door?.close();
      await core.services.tailscale.close();
      commandDoor?.close();
      await connection.close();
    },
  };
}
