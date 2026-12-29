/**
 * The emulator's console, offered to a journey (docs/testing.md, "The Android check on request"): a journey runs on the
 * emulator and cannot call `adb emu`, so the runner (scripts/android-journeys.ts) serves it a small HTTP address, carried
 * to the emulator by the runner's bridge and named to the journey as its `deviceControl` argument. `POST /fold`, `/half-fold` and `/unfold`
 * put a foldable in that pose through the console (`foldCommand`), answer once the console has, and fail with the
 * console's own words when it refuses, such as on an emulator that is not a foldable.
 */
import { spawnSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { controlListener } from "../tests/helpers/phoneControlBody.ts";
import { foldCommand, poseOfPath } from "./android-devices.ts";

/** Runs one `adb` command and answers its output; refuses on a non-zero exit or a console answer that says KO. */
export function adb(...args: string[]): string {
  const result = spawnSync("adb", args, { encoding: "utf8" });
  const said = `${result.stdout}${result.stderr}`.trim();
  if (result.status !== 0 || /\bKO\b|Failed/i.test(said)) throw new Error(`adb ${args.join(" ")}: ${said}`);
  return said;
}

export async function startDeviceControl(): Promise<{ server: Server; port: number }> {
  const server = createServer(
    controlListener(async ({ method, url = "" }) => {
      const pose = method === "POST" ? poseOfPath(url) : undefined;
      if (!pose) return { status: 404, body: { error: `No device control at ${url}` } };
      return { status: 200, body: { pose, console: adb(...foldCommand(pose)) } };
    }),
  );
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { server, port: (server.address() as AddressInfo).port };
}
