/**
 * The hosted emulator's adb link, which drops for a moment now and then (docs/testing.md, "The Android check on
 * request"): a watch of the adb server's device list that sees each drop, and `adb` steps that are sent again once the
 * emulator is back when the watch saw a drop under them. The emulator journeys (scripts/android-journeys.ts) and the
 * Play listing capture (scripts/android-play-capture.ts) share it. It imports nothing beyond Node, since the capture's
 * job installs no packages.
 */
import { spawn } from "node:child_process";

/** One device list the adb server sent, as each device's serial and state, and when the runner read it. */
export type DeviceList = { at: number; devices: Record<string, string> };

/**
 * Each whole device list in what `adb track-devices` has printed so far, and the bytes of a list not yet whole. The adb
 * server sends the whole list again each time a device's state changes, as four hex digits giving its length in bytes
 * and then one `serial\tstate` line per device, so a link that drops and comes back within a second still shows as
 * lists of their own.
 */
export function deviceLists(stream: Buffer): { lists: Record<string, string>[]; rest: Buffer } {
  const lists: Record<string, string>[] = [];
  let at = 0;
  while (stream.length - at >= 4) {
    const prefix = stream.subarray(at, at + 4).toString("latin1");
    if (!/^[0-9a-f]{4}$/i.test(prefix))
      throw new Error(`adb track-devices printed ${JSON.stringify(prefix)} where a list's length belongs`);
    const length = Number.parseInt(prefix, 16);
    if (stream.length - at - 4 < length) break;
    const text = stream.subarray(at + 4, at + 4 + length).toString("utf8");
    lists.push(Object.fromEntries(text.split("\n").filter(Boolean).map((line) => line.split("\t") as [string, string])));
    at += 4 + length;
  }
  return { lists, rest: stream.subarray(at) };
}

export type LinkWatch = {
  /** Whether a list read since `since` holds a device the watch's first list held online in another state or gone. */
  droppedSince: (since: number) => boolean;
  stop: () => Promise<{ lists: DeviceList[]; endedAt?: number }>;
};

/**
 * Follows the adb server's device list until `stop`. The server pushes each change as it happens, so no drop between two
 * readings is missed, and a watch the server ended on its own (`endedAt`) means the server itself went away. A watch
 * started before the emulator is online sees no drop, so it starts once the emulator has booted.
 */
export function watchLink(): LinkWatch {
  const child = spawn("adb", ["track-devices"], { stdio: ["ignore", "pipe", "inherit"] });
  const lists: DeviceList[] = [];
  let rest: Buffer = Buffer.alloc(0);
  let stopping = false;
  let endedAt: number | undefined;
  child.stdout!.on("data", (chunk: Buffer) => {
    const at = Date.now();
    const read = deviceLists(Buffer.concat([rest, chunk]));
    rest = read.rest;
    for (const devices of read.lists) lists.push({ at, devices });
  });
  const closed = new Promise<void>((done) => {
    child.once("error", () => done());
    child.once("close", () => {
      if (!stopping) endedAt = Date.now();
      done();
    });
  });
  return {
    droppedSince: (since) => {
      const online = Object.entries(lists[0]?.devices ?? {}).filter(([, state]) => state === "device").map(([serial]) => serial);
      return lists.some(({ at, devices }) => at >= since && online.some((serial) => devices[serial] !== "device"));
    },
    stop: async () => {
      stopping = true;
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
      await closed;
      return { lists, endedAt };
    },
  };
}

/** What one `adb` command answered; `bytes` is its output as sent, for a binary stream such as a tar archive. */
export type AdbAnswer = { status: number | null; stdout: string; stderr: string; bytes: Buffer };

/**
 * One `adb` command that leaves the event loop free while it runs, so the link watch reads each device list as the adb
 * server sends it and keeps its true time.
 */
export function adbAsync(args: readonly string[], timeoutMs = 600_000): Promise<AdbAnswer> {
  const child = spawn("adb", args, { stdio: ["ignore", "pipe", "pipe"] });
  const chunks: Buffer[] = [];
  let stderr = "";
  child.stdout!.on("data", (chunk: Buffer) => chunks.push(chunk));
  child.stderr!.on("data", (chunk: Buffer) => (stderr += chunk.toString("utf8")));
  const limit = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
  const answer = (status: number | null, more = ""): AdbAnswer => {
    const bytes = Buffer.concat(chunks);
    return { status, stdout: bytes.toString("utf8"), stderr: `${stderr}${more}`, bytes };
  };
  return new Promise((done) => {
    child.once("error", (error) => done(answer(null, String(error))));
    child.once("close", (status) => {
      clearTimeout(limit);
      done(answer(status));
    });
  });
}

/** How long the runner waits for the emulator to come back after a drop before it calls the run lost. */
export const BACK_MS = 180_000;

/** How a runner reaches the emulator: its `adb` commands and its watch's word on drops. */
export type AdbLink = {
  run: (args: readonly string[], timeoutMs?: number) => Promise<AdbAnswer>;
  droppedSince: (since: number) => boolean;
  now: () => number;
};

/** The emulator through the real `adb` and `watch`. */
export const adbLink = (watch: Pick<LinkWatch, "droppedSince">): AdbLink => ({
  run: adbAsync,
  droppedSince: watch.droppedSince,
  now: Date.now,
});

/**
 * An `adb` step of a run. A step that failed while the watch saw the emulator leave is the drop's doing, not the step's,
 * so once the emulator is back the step is sent again; every such step is safe to send twice. A step that failed with
 * the link held fails the run.
 */
export async function throughDrop(link: AdbLink, args: readonly string[]): Promise<AdbAnswer> {
  const sent = link.now();
  const first = await link.run(args);
  if (first.status === 0) return first;
  const back = await link.run(["wait-for-device"], BACK_MS);
  if (back.status === 0 && link.droppedSince(sent)) {
    const again = await link.run(args);
    if (again.status === 0) return again;
  }
  throw new Error(`adb ${args.join(" ")} failed: ${first.stderr || first.stdout}`);
}

/** `throughDrop` with the real `adb`, answering the step's output. */
export const adbThroughDrop = async (watch: LinkWatch, ...args: string[]): Promise<string> =>
  (await throughDrop(adbLink(watch), args)).stdout;
