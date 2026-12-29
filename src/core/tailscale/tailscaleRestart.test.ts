import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";
import type { TailscaleState } from "@shared/tailscale";
import { afterEach, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  type StandInTailscaleConfig,
  writeTailscaleStandIn,
} from "../../../tests/helpers/tailscaleStandIn";
import { TailscaleService, writeTailscaleEnabledFile } from "./tailscaleService";

/**
 * INF-19708: the helper ended on the first mate's computer and stayed off until
 * someone there pressed its switch, so a person away from home who reached it
 * only over built-in Tailscale lost their way in. `tailscaleRestart.bounded.test.ts`
 * owns every order of events; here a real helper process really ends.
 */

/** Five times the slowest case, 1.3 s on a Mac (docs/test-cohorts.md, "Budgets"). */
const BUDGET_MS = 10_000;

const services: TailscaleService[] = [];
afterEach(async () => {
  for (const service of services.splice(0)) await service.close();
});

/** A first mate's computer whose app starts with built-in Tailscale left on. */
async function computerOnTailscale(standIn: StandInTailscaleConfig) {
  const dir = scratchDir("tailscale-restart-");
  const pidFile = join(dir, "helper.pid");
  const peerListenFile = join(dir, "peer-listen.txt");
  writeTailscaleEnabledFile(dir, true);
  const service = new TailscaleService({
    userDataDir: dir,
    binaryPath: writeTailscaleStandIn(dir, { ...standIn, pidFile, peerListenFile }),
    listenPort: 47623,
    computerName: () => "Studio",
  });
  services.push(service);
  service.onIncomingSocket((socket) => {
    socket.once("data", (words) => socket.end(`first mate heard ${words}`));
  });
  await service.start();
  await expect.poll(() => service.status().state).toBe("running");
  await expect.poll(() => existsSync(peerListenFile)).toBe(true);

  return {
    service,
    helperPid: () => Number(readFileSync(pidFile, "utf8")),
    /** What a phone away from home hears at this computer's Tailscale address. */
    phoneHears: () =>
      new Promise<string>((resolve, reject) => {
        const [host, port] = readFileSync(peerListenFile, "utf8").split(":");
        const phone = createConnection({ host, port: Number(port) }, () => phone.write("hello"));
        let heard = "";
        phone.on("data", (words) => {
          heard += words;
        });
        phone.once("close", () => resolve(heard));
        phone.once("error", reject);
      }),
  };
}

it(
  "runs a killed helper again by itself, and a phone away from home reaches the first mate again",
  async () => {
    const { service, helperPid, phoneHears } = await computerOnTailscale({});
    expect(await phoneHears()).toBe("first mate heard hello");
    const killed = helperPid();
    const states: TailscaleState[] = [];
    service.subscribe((status) => states.push(status.state));

    process.kill(killed, "SIGKILL");
    await expect.poll(() => states).toEqual(["error", "starting", "running"]);
    expect(helperPid()).not.toBe(killed);
    expect(service.targets()).toEqual([
      "100.64.0.42:47623",
      "infinitary-studio.tail1234.ts.net:47623",
    ]);
    await expect.poll(() => phoneHears().catch(() => "no answer")).toBe("first mate heard hello");
  },
  BUDGET_MS,
);

it(
  "runs a crashed helper again though its crash dump is more than a pipe holds",
  async () => {
    // The shipped helper wrote 146,144 bytes while it waited for sign-in, and more
    // connections write more; 1 MiB is past what macOS and Linux each hold unread.
    const triggerFile = join(scratchDir("tailscale-crash-"), "crash");
    const { service, helperPid } = await computerOnTailscale({
      crash: { triggerFile, dumpBytes: 1024 * 1024 },
    });
    const crashed = helperPid();
    const states: TailscaleState[] = [];
    service.subscribe((status) => states.push(status.state));

    writeFileSync(triggerFile, "");
    await expect.poll(() => states).toEqual(["error", "starting", "running"]);
    expect(helperPid()).not.toBe(crashed);
  },
  BUDGET_MS,
);
