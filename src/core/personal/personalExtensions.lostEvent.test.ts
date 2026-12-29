import { EventEmitter } from "node:events";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  disposeRuntimes,
  harness,
  PANEL,
  until,
} from "../../../tests/helpers/personalExtensionsHarness";
import { PersonalExtensions } from "./personalExtensions";

// The workspace's folder watch, with every event the system would deliver
// lost: a new watch hears nothing for its first moment, and the system drops
// changes when the disk is busy. `report` delivers one event by hand.
const folderWatch = vi.hoisted(() => ({
  report: null as ((event: string, name: string) => void) | null,
}));
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  const watch = (_dir: string, _options: unknown, listener: (e: string, n: string) => void) => {
    folderWatch.report = listener;
    return Object.assign(new EventEmitter(), { close: () => {} });
  };
  return { ...actual, default: { ...actual, watch }, watch };
});
// The stand-in above reaches only this thread, so the watch stays on it, as it does off Linux.
vi.mock("../treeWatch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../treeWatch")>();
  const watchTree: typeof actual.watchTree = (dir, changed) =>
    actual.watchTree(dir, changed, { apart: false });
  return { ...actual, watchTree };
});

afterEach(async () => {
  vi.useRealTimers();
  folderWatch.report = null;
  await disposeRuntimes();
});

const POLL_MS = 25;
// Long enough that the fake clock vi.waitFor advances never ends a window early.
const SETTLE_MS = 60_000;

// The window after the watch opened ends with no read of the workspace: a
// read still running when the test saves would see the save, standing in
// for the backup it means to test.
async function atRest(): Promise<void> {
  vi.setSystemTime(Date.now() + SETTLE_MS);
  await vi.advanceTimersByTimeAsync(POLL_MS);
  expect(vi.getTimerCount(), "no clock runs at rest").toBe(0);
}

// Intent (INF-14934): a file saved in the personal panel workspace reaches the
// rails even when macOS loses its folder event, while a workspace at rest
// still wakes nothing.
describe("a save whose folder event is lost", () => {
  async function started(
    h: Awaited<ReturnType<typeof harness>>,
    installed?: Parameters<typeof PersonalExtensions.start>[0]["installed"],
  ) {
    h.write("clock/panel.tsx", PANEL);
    const service = await PersonalExtensions.start({
      ...h,
      ...(installed ? { installed } : {}),
      debounceMs: 20,
      pollMs: POLL_MS,
      settleMs: SETTLE_MS,
    });
    const versionOf = () =>
      service.snapshot().extensions.find((extension) => extension.id === "clock")?.frame?.version;
    return { service, versionOf, first: versionOf() };
  }

  it("still reloads when it lands just after the watch opens", async () => {
    const h = await harness();
    const { service, versionOf, first } = await started(h);
    try {
      expect(first).toMatch(/^[0-9a-f]{16}$/);
      h.write("clock/panel.tsx", `${PANEL}\n// edited`);
      await vi.waitFor(() => expect(versionOf()).not.toBe(first), { timeout: 3_000 });
    } finally {
      await service.dispose();
      rmSync(join(h.workspaceDir, ".."), { recursive: true, force: true });
    }
  });

  it("runs no clock at rest, and is read again when a window comes to the front", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const h = await harness();
    const { service, versionOf, first } = await started(h);
    try {
      await atRest();

      h.write("clock/panel.tsx", `${PANEL}\n// edited by hand`);
      service.windowFocused();
      await vi.waitFor(() => expect(versionOf()).not.toBe(first), { timeout: 3_000 });
    } finally {
      await service.dispose();
      rmSync(join(h.workspaceDir, ".."), { recursive: true, force: true });
    }
  });

  it("still reloads when it follows a save whose event arrived", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const h = await harness();
    const { service, versionOf, first } = await started(h);
    try {
      await atRest();

      h.write("clock/panel.tsx", `${PANEL}\n// first save`);
      folderWatch.report?.("change", "clock/panel.tsx");
      await vi.waitFor(() => expect(versionOf()).not.toBe(first), { timeout: 3_000 });
      const reported = versionOf();

      h.write("clock/panel.tsx", `${PANEL}\n// second save, its event lost`);
      await vi.waitFor(
        async () => {
          await vi.advanceTimersByTimeAsync(POLL_MS);
          expect(versionOf()).not.toBe(reported);
        },
        { timeout: 3_000 },
      );
    } finally {
      await service.dispose();
      rmSync(join(h.workspaceDir, ".."), { recursive: true, force: true });
    }
  });

  it("still reloads when it lands as a rebuild finishes", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const h = await harness();
    // A rebuild asks for the runbooks' panels after it has read and compiled
    // the workspace's own, so a save made here lands after the read.
    let saveDuringRebuild: string | null = null;
    const { service, versionOf, first } = await started(h, {
      dir: join(h.workspaceDir, "..", "plugins"),
      cacheRoot: join(h.workspaceDir, "..", "installed-cache"),
      list: () => [],
      runbooks: () => {
        if (saveDuringRebuild) h.write("clock/panel.tsx", saveDuringRebuild);
        saveDuringRebuild = null;
        return [];
      },
    });
    try {
      await atRest();

      h.write("clock/panel.tsx", `${PANEL}\n// first save`);
      saveDuringRebuild = `${PANEL}\n// second save, as the rebuild ends`;
      folderWatch.report?.("change", "clock/panel.tsx");
      // On the real clock, so no look runs while the rebuild does and only a
      // look after it can find the second save.
      await until(() => versionOf() !== first);
      expect(saveDuringRebuild, "the second save landed during the rebuild").toBeNull();
      const rebuilt = versionOf();

      await vi.waitFor(
        async () => {
          await vi.advanceTimersByTimeAsync(POLL_MS);
          expect(versionOf()).not.toBe(rebuilt);
        },
        { timeout: 3_000 },
      );
    } finally {
      await service.dispose();
      rmSync(join(h.workspaceDir, ".."), { recursive: true, force: true });
    }
  });
});
