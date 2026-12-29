import type { NetworkInterfaceInfo } from "node:os";
import { join } from "node:path";
import type { DeviceKind } from "@shared/devices";
import { HOME_CAPABILITIES, PROTOCOL_VERSION } from "@shared/ipc";
import { afterEach } from "vitest";
import { type HomeConnection, startConnection } from "../../src/core/connection/connection";
import { DevicePairing } from "../../src/core/devices/pairing";
import type { CoreDispatch } from "../../src/core/dispatcher";
import { CoreEventBus } from "../../src/core/events";
import { type HelperIO, joinHome } from "../../src/core/helper/join";
import type { HelperRun } from "../../src/core/helper/run";
import { claimedPort } from "./claimedPort";
import { scratchDir } from "./scratchDirs";
import type { SocketForward } from "./socketForward";

export const BUILDER = { name: "builder", uid: 502 };
const OTHER_UID = 501;

const standIn = (async (channel) => {
  if (channel === "inf:app:healthcheck")
    return {
      ok: true,
      version: "9.9.9",
      platform: "test-os",
      protocolVersion: PROTOCOL_VERSION,
      capabilities: [...HOME_CAPABILITIES],
    };
  throw new Error(`Rejected ${channel}`);
}) as CoreDispatch;

export function helperHomeFixture() {
  const connections: HomeConnection[] = [];
  const pairings: DevicePairing[] = [];
  const runs: HelperRun[] = [];
  const forwards: SocketForward[] = [];
  afterEach(async () => {
    for (const run of runs.splice(0)) run.stop();
    await Promise.all(forwards.splice(0).map((forward) => forward.close()));
    await Promise.all(connections.splice(0).map((connection) => connection.close()));
    for (const pairing of pairings.splice(0)) pairing.dispose();
  });

  async function home(
    options: {
      ownUid?: number;
      protocolVersion?: string;
      now?: () => number;
      onJoined?: ConstructorParameters<typeof DevicePairing>[0]["onJoined"];
      /** This Mac's own network addresses as the home reads them; none unless a test gives some. */
      network?: () => NodeJS.Dict<NetworkInterfaceInfo[]>;
      /** The home takes every device for one on another Mac. */
      joinsFromAnotherMac?: boolean;
    } = {},
  ) {
    let port = await claimedPort();
    const pairing = new DevicePairing({
      dir: join(scratchDir("infinitary-helper-home-"), "devices"),
      onProblem: () => {},
      interfaces: options.network ?? (() => ({})),
      port,
      ownUid: options.ownUid ?? OTHER_UID,
      ...(options.now ? { now: options.now } : {}),
      ...(options.onJoined ? { onJoined: options.onJoined } : {}),
      ...(options.joinsFromAnotherMac ? { joinsFromAnotherMac: true } : {}),
    });
    pairings.push(pairing);
    const listen = () => {
      const connection = startConnection({
        dispatch: standIn,
        events: new CoreEventBus(),
        devices: pairing,
        port,
        name: () => "MacBook Pro",
        ...(options.protocolVersion ? { protocolVersion: options.protocolVersion } : {}),
      });
      connections.push(connection);
      return connection;
    };
    let connection = listen();
    return {
      pairing,
      get at() {
        return `127.0.0.1:${port}`;
      },
      connection: () => connection,
      /** Firstmate quits there, and later opens again. */
      quit: () => connection.close(),
      reopen: async () => {
        connection = listen();
        await connection.settled();
      },
      /** The home's address changes: it stops answering where it was, and answers somewhere else. */
      move: async () => {
        await connection.close();
        port = await claimedPort();
        connection = listen();
        await connection.settled();
      },
      link: async (kind: DeviceKind = "work") => {
        const { link } = pairing.invite({ kind, at: `127.0.0.1:${port}` });
        await connection.settled();
        return link;
      },
      /** The link inside the command for another user on this Mac, where the home sends it. */
      command: async () => {
        const { link } = pairing.invite({ kind: "work", command: "another-user" });
        await connection.settled();
        return link;
      },
    };
  }

  return { home, runs, forwards };
}

/** A person at Terminal: what was shown, and what they type when asked. */
export function person(answer = "yes") {
  const said: string[] = [];
  const asked: string[][] = [];
  const io: HelperIO = {
    say: (lines) => said.push(...lines),
    ask: async (lines, prompt) => {
      asked.push([...lines, prompt]);
      return answer;
    },
  };
  return { io, said, asked };
}

export const join_ = (text: string, dataDir: string, io: HelperIO) =>
  joinHome({ text, dataDir, io, device: { name: "MacBook Pro", user: BUILDER }, timeoutMs: 2_000 });
