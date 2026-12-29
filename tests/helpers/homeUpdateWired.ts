import { type ManagedPolicy, UNMANAGED } from "@shared/managedPolicy";
import type { UpdateStatus } from "@shared/update";
import { vi } from "vitest";
import type { CoreDispatcherOptions } from "../../src/core/dispatcher";
import { TICK_PERIOD_MS, Ticker } from "../../src/core/orchestrator/ticker";
import { OwnWindow } from "../../src/core/ownWindow";
import { startHomeUpdateChecker } from "../../src/core/update/homeUpdateChecker";
import { dispatcherHomeUpdates } from "../../src/core/update/homeUpdateWiring";
import { scratchDir } from "./scratchDirs";

/** What the window beside a command-started first mate was asked to do for an update. */
export type WindowAsk = Parameters<OwnWindow["ask"]>[0];

/**
 * The home's `inf:home-update:*` handlers as the core wires them on a Mac
 * whose first mate a command started (`dispatcherHomeUpdates`), with work
 * still running. The home's checker, its clock and its link to the window are
 * the app's own; stood in are the release feed the home would read, and the
 * window's program, which records each request and answers with `shown`.
 */
export function wiredHomeUpdates() {
  const shown: UpdateStatus = {
    currentVersion: "0.8.13-alpha.4",
    channel: "alpha",
    latestVersion: "0.8.14",
    updateAvailable: true,
    releaseUrl: null,
    upgradeCommand: "",
    install: { asksPassword: false, restarts: true },
    phase: "idle",
  };
  const dataRoot = scratchDir("inf-home-update-wired-");
  /** The home's own read of the release feed. */
  const homeRead = vi.fn(async () => null);
  let now = Date.UTC(2026, 11, 27);
  const ticker = new Ticker({ now: () => now });
  const asked: WindowAsk[] = [];
  const ownWindow: OwnWindow = new OwnWindow(({ id, ask }) => {
    asked.push(ask);
    queueMicrotask(() => ownWindow.answer(id, { kind: "update", status: { ...shown } }));
  });
  const updateChecker = startHomeUpdateChecker({
    host: {
      app: {
        version: shown.currentVersion,
        packaged: true,
        userDataDir: dataRoot,
        platform: "darwin",
      },
      macUpdates: {
        installation: { kind: "direct" },
        check: homeRead,
        download: async () => {},
        install: async () => {},
      },
      openExternal: async () => {},
    } as unknown as Parameters<typeof startHomeUpdateChecker>[0]["host"],
    supervisor: { updates: {} } as unknown as Parameters<
      typeof startHomeUpdateChecker
    >[0]["supervisor"],
    policy: {
      current: (): ManagedPolicy => UNMANAGED,
      subscribe: () => () => {},
    } as unknown as Parameters<typeof startHomeUpdateChecker>[0]["policy"],
  });
  const handlers = dispatcherHomeUpdates({
    services: {
      ticker,
      updateChecker,
      supervisor: { updates: { wouldStopHere: () => ["Fix the footer"] } },
      jobs: { runningCount: () => 0, runningByOwner: () => new Map() },
      computers: { list: () => [] },
    },
    host: { macUpdates: {} },
    emit: () => {},
    ownWindow,
  } as unknown as CoreDispatcherOptions);
  /** The installs the window was asked for, in order. */
  const installs = () =>
    asked.filter((request) => request.kind === "update" && request.step === "install");
  return {
    handlers,
    installs,
    asked,
    shown,
    dataRoot,
    homeRead,
    updateChecker,
    openWindow: () => ownWindow.here({ show: () => {}, onGone: () => {} }),
    /** Runs the home's passes over the next `minutes`, one a minute. */
    pass: (minutes: number) => {
      for (let minute = 0; minute < minutes; minute++) {
        now += TICK_PERIOD_MS;
        ticker.tick();
      }
    },
  };
}
