import { rmSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { fakeHost } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { createApi } from "../preload/api";
import { type Core, startCore } from "./index";
import { catalogRefreshesSettled } from "./pi/modelRuntime";

vi.setConfig({ testTimeout: 60_000 });

/**
 * Intent: INF-16323's approved plan, part idle-info - the task record's Use
 * cell reads as a Use cell, so the home's feed may wait four seconds while it
 * alone asks, and every other read stays a full-rate read. Through the real
 * window API and the core's own dispatcher, so the argument is seen to cross
 * both.
 */
let core: Core | undefined;
let userData = "";

afterEach(async () => {
  await core?.dispose();
  core = undefined;
  await catalogRefreshesSettled();
  vi.unstubAllEnvs();
  rmSync(userData, { recursive: true, force: true });
});

it("a Use cell's read reaches the feed as one, and a catalog read as a full-rate read", async () => {
  vi.stubEnv("PI_OFFLINE", "1");
  userData = scratchDir("dispatcher-resources-home-");
  const booted = await startCore(fakeHost(userData).host);
  core = booted;
  const feed = booted.services.computerResourceFeed;
  const forUse = vi.spyOn(feed, "readForUse");
  const full = vi.spyOn(feed, "read");
  const api = createApi(
    {
      invoke: (channel, ...args) => booted.dispatch(channel as never, args as never),
      on: () => {},
      off: () => {},
    },
    { pathForFile: () => "", pressForSound: () => {} },
  );

  const view = await api.devices.resourcesForUse();
  expect(view.computers.map(({ computerId }) => computerId)).toContain(null);
  expect(forUse).toHaveBeenCalledTimes(1);
  expect(full).not.toHaveBeenCalled();

  await api.plugins.read("computers.resources", {});
  expect(full).toHaveBeenCalledTimes(1);
  expect(forUse).toHaveBeenCalledTimes(1);
});
