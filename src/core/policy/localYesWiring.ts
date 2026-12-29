import { COMPUTER } from "@shared/deviceNames";
import { ownComputerName } from "../devices/computerName";
import type { CoreEventSink } from "../events";
import type { HostCapabilities } from "../host";
import type { ShellGroups } from "../placed/shellGroups";
import { createLocalYes, type LocalYes } from "./localYes";
import { LocalYesDoorServer } from "./localYesDoor";
import { localYesNotices } from "./localYesNotices";
import type { ManagedPolicyOwner } from "./managedPolicy";

/**
 * The yes at this computer (docs/managed-policy.md, "A yes on this
 * computer"): a window or phone controlling this first mate waits for its
 * person while this computer's own policy asks; only this run writes it.
 */
export function startLocalYes(options: {
  paths: { userData: string };
  host: HostCapabilities;
  policy: Pick<ManagedPolicyOwner, "current" | "subscribe">;
  /** The paired devices, which name this computer once they know it; read late, as they start after the yes. */
  devices: () => { names: { own(): string | undefined } };
  emit: CoreEventSink;
  shellGroups: ShellGroups;
}): { localYes: LocalYes; stop: () => void } {
  const { host, policy, emit } = options;
  let ownName: string = COMPUTER.One;
  void ownComputerName({ packaged: host.app.packaged, env: process.env })
    .then((named) => {
      ownName = named;
    })
    .catch(() => undefined);
  const required = () => policy.current().effective.requireLocalApproval === true;
  const localYes = createLocalYes({
    folder: options.paths.userData,
    required,
    computer: () => options.devices().names.own() ?? ownName,
  });
  // A terminal can answer only while this computer asks. Close the door on a policy change too.
  let door: LocalYesDoorServer | undefined;
  const followPolicy = () => {
    if (!required()) {
      door?.close();
      door = undefined;
    } else if (!door) {
      const next = new LocalYesDoorServer({
        folder: options.paths.userData,
        yes: localYes,
        crewShell: (group) => options.shellGroups.of(group),
      });
      door = next;
      void next.open().then(
        () => {
          if (door !== next) next.close();
        },
        (error) => {
          next.close();
          if (door === next) door = undefined;
          console.warn("[local-yes] terminal unavailable", error);
        },
      );
    }
  };
  followPolicy();
  const stopPolicy = policy.subscribe(() => {
    localYes.policyChanged();
    followPolicy();
  });
  // Its notification asks the person here too, with Allow and Not now, where the host draws one.
  const stopNotices = host.notifications.ask
    ? localYes.addAsker(localYesNotices(localYes, host.notifications.ask))
    : undefined;
  // This computer's window shows its asks; a view never shows another computer's (`VIEW_PUSHES`).
  const stopPush = localYes.subscribe(() => emit("inf:local-yes", localYes.state()));
  return {
    localYes,
    stop: () => {
      stopPolicy();
      door?.close();
      door = undefined;
      stopNotices?.();
      stopPush();
      localYes.stop();
    },
  };
}
