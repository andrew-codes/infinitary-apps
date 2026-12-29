import { isDeepStrictEqual } from "node:util";
import type { SshProgram } from "@core/devices/ssh";
import { sshStep } from "@core/terminalStep/sshStep";
import {
  type AdminAnswer,
  type AdminOffer,
  type AdminRequest,
  type AdminResult,
  type AdminSource,
  singlePassword,
} from "@shared/adminStep";
import type { ThisMac } from "@shared/devices";
import { parseRemoteLoginAddress } from "@shared/remoteLogin";

/** Capture the connection, not a dispatcher that might point at another first mate after a switch. */
export type AdminConnection = {
  current: () => ThisMac | null;
  ask: (request: AdminRequest) => Promise<AdminAnswer>;
  signal?: AbortSignal;
};

function target(connection: AdminConnection) {
  const view = connection.current();
  if (
    !view ||
    view.role !== "view" ||
    !view.deviceId ||
    !view.adminSteps ||
    view.controlOff ||
    view.contact !== "in-reach" ||
    view.readOnly ||
    connection.signal?.aborted
  )
    return null;
  return { deviceId: view.deviceId, name: view.name, address: view.address };
}

export async function readAdminStep(
  connection: AdminConnection | null,
  source: AdminSource,
): Promise<AdminOffer | null> {
  if (!connection) return null;
  const here = target(connection);
  if (!here) return null;
  const answer = await connection.ask({ kind: "read", source });
  if (answer.kind !== "read" || !isDeepStrictEqual(here, target(connection))) return null;
  const { step } = answer;
  const address = parseRemoteLoginAddress(`${step.user}@${here.address}`);
  return {
    ...here,
    address: address ?? here.address,
    step: address ? step : { ...step, key: null },
  };
}

export async function runAdminStep(
  connection: AdminConnection | null,
  ssh: SshProgram,
  shown: AdminOffer,
  password: Uint8Array,
): Promise<AdminResult> {
  let grant: Promise<AdminAnswer> | undefined;
  let exit: number | null = null;
  let outcome: AdminResult = "unknown";
  try {
    if (
      !connection ||
      !shown.step.key ||
      shown.step.platform === "win32" ||
      !singlePassword(password)
    )
      return "changed";
    const here = target(connection);
    const fresh = await readAdminStep(connection, shown.step.source);
    if (!here || !fresh || !isDeepStrictEqual(fresh, shown)) return "changed";
    const stillHere = () => isDeepStrictEqual(here, target(connection));
    const result = await sshStep(
      { ...ssh, ...(connection.signal ? { remoteAccessSignal: () => connection.signal! } : {}) },
      fresh,
      password,
      async () => {
        if (!stillHere()) return false;
        grant = connection.ask({ kind: "start", step: fresh.step });
        return (await grant).kind === "started" && stillHere();
      },
    );
    exit = result.exit;
    outcome = result.result;
  } finally {
    password.fill(0);
    // The SSH connection may close while the paired grant is in flight.
    const answer = await grant;
    if (connection && answer?.kind === "started") {
      const finished = await connection.ask({ kind: "finish", runId: answer.runId, exit });
      if (finished.kind !== "finished") outcome = "unknown";
    }
  }
  return outcome;
}
