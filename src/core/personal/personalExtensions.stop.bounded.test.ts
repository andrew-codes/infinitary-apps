import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deferred } from "../../../tests/helpers/deferred";
import {
  disposeRuntimes,
  harness,
  PANEL,
  type PersonalHarness,
  until,
} from "../../../tests/helpers/personalExtensionsHarness";
import { PersonalExtensions } from "./personalExtensions";

// The first test runs one rebuild for each file operation (docs/test-cohorts.md).
vi.setConfig({ testTimeout: 30_000 });

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Holds one file operation of a rebuild until the test lets it run, so a
// stop lands at that exact point with no clock.
const files = vi.hoisted(() => ({
  before: null as ((operation: string) => Promise<void> | undefined) | null,
}));
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  const held = Object.fromEntries(
    (
      ["mkdir", "readdir", "readFile", "realpath", "rename", "rm", "stat", "writeFile"] as const
    ).map((name) => {
      const run = actual[name] as (...args: unknown[]) => Promise<unknown>;
      return [
        name,
        async (...args: unknown[]) => {
          await files.before?.(name);
          return run(...args);
        },
      ];
    }),
  );
  return { ...actual, ...held };
});

afterEach(() => {
  files.before = null;
  disposeRuntimes();
});

/** Holds the first file operation `at` names; `reached` is null when the rebuild ends without one. */
function hold(at: (operation: string, step: number) => boolean) {
  const reached = deferred<string | null>();
  const go = deferred<void>();
  let step = 0;
  let holding = false;
  files.before = (operation) => {
    step += 1;
    if (holding || !at(operation, step)) return undefined;
    holding = true;
    reached.resolve(operation);
    return go.promise;
  };
  return { reached, go };
}

/** Stops the service, and once it says it has stopped, removes its cache as a test's cleanup does. */
async function stopAndRemove(service: PersonalExtensions, cacheRoot: string): Promise<void> {
  await service.dispose();
  rmSync(cacheRoot, { recursive: true, force: true });
}

const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

// Intent (INF-17501): once the panels service says it has stopped, nothing it
// was still rebuilding comes back, wherever in the rebuild the stop came. A
// late rebuild put back the folder a finished test had removed, which failed a
// run whose tests all passed.
describe("stopping the panels service while it rebuilds", () => {
  it("puts nothing back in its cache, stopped at any file operation of a saved panel's rebuild", async () => {
    const h = await harness();
    h.write("clock/panel.tsx", PANEL);
    const operations: string[] = [];
    const cameBack: string[] = [];
    for (let step = 1; ; step += 1) {
      const cacheRoot = join(h.workspaceDir, "..", `cache-${step}`);
      const service = await PersonalExtensions.start({ ...h, cacheRoot, watch: false });
      h.write("clock/panel.tsx", `${PANEL}\n// save ${step}`);
      const { reached, go } = hold((_operation, at) => at === step);
      const rebuild = service.refresh().finally(() => reached.resolve(null));
      const operation = await reached.promise;
      const stopped = stopAndRemove(service, cacheRoot);
      // A stop that does not wait has removed the folder by now.
      await nextTurn();
      go.resolve();
      await rebuild;
      await stopped;
      files.before = null;
      if (operation === null) break;
      operations.push(operation);
      if (existsSync(cacheRoot)) cameBack.push(`${step}: ${operation}`);
    }
    expect(operations).toEqual(expect.arrayContaining(["readFile", "mkdir", "writeFile"]));
    expect(cameBack).toEqual([]);
  });

  it("rebuilds nothing for a turn's commit that ends after the stop", async () => {
    const h = await harness();
    h.write("clock/panel.tsx", PANEL);
    const service = await PersonalExtensions.start({ ...h, watch: false });
    service.beginLiveTask("build");
    await service.refresh();
    h.write("clock/panel.tsx", `${PANEL}\n// the turn's work`);
    const committed = service.commitTurn("build", "feat: change the clock");
    await stopAndRemove(service, h.cacheRoot);
    expect(await committed).toMatchObject({ committed: true, touched: ["clock"] });
    expect(existsSync(h.cacheRoot)).toBe(false);
  });
});

// A stop that waits for the rebuild must not wait for a panel's own code,
// which may take a minute to load, or never load.
describe("a panel's background work as the service stops", () => {
  async function rebuilding(h: PersonalHarness, server: string) {
    h.write("clock/panel.tsx", PANEL);
    const service = await PersonalExtensions.start({ ...h, watch: false });
    h.write("clock/manifest.json", JSON.stringify({ title: "Clock", api: 2 }));
    h.write("clock/server.ts", server);
    return service;
  }

  it("is ended while it is still loading", async () => {
    const h = await harness();
    const service = await rebuilding(h, "await new Promise(() => {});\nexport const actions = {};");
    const rebuild = service.refresh();
    await until(() => h.runtimes.running === 1);
    await service.dispose();
    expect(h.runtimes.running).toBe(0);
    await rebuild;
  });

  it("is not started once the stop has come", async () => {
    const h = await harness();
    const service = await rebuilding(h, "export const actions = {};");
    const start = vi.spyOn(h.runtimes, "start");
    const { reached, go } = hold((operation) => operation === "writeFile");
    const rebuild = service.refresh();
    expect(await reached.promise).toBe("writeFile");
    const stopped = service.dispose();
    go.resolve();
    await rebuild;
    await stopped;
    expect(start).not.toHaveBeenCalled();
  });
});
