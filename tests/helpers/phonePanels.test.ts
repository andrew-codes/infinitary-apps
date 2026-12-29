import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BatchTurns } from "@core/batches/turns";
import { type Core, startCore } from "@core/index";
import type { BatchControl } from "@shared/batches";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { fakeHost } from "./bootedCore";
import { PHONE_BATCHED_REPO, phonePanelControls } from "./phonePanels";
import { scratchDir } from "./scratchDirs";

// The seed builds every panel's library first, about 15 seconds that nothing here reads.
vi.mock("../../scripts/frame-lib", () => ({
  buildFrameLib: async (_root: string, dir: string) => {
    writeFileSync(join(dir, "boot.mjs"), "");
    return {};
  },
}));

let core: Core;

beforeAll(async () => {
  vi.stubEnv("PI_OFFLINE", "1");
  core = await startCore(fakeHost(scratchDir("infinitary-phone-panels-")).host);
}, 60_000);

afterAll(async () => {
  await core?.dispose();
  vi.unstubAllEnvs();
});

// Intent: the iPad check read `paused` null right after its Pause drew Resume, while a batch pass still ran.
it("reads a Pause and a Resume as set from the press, while the project's turn is still taken", async () => {
  const panels = phonePanelControls(core, { dir: scratchDir("phone-frame-lib-"), pins: {} });
  const paused = async () =>
    ((await panels.command("GET panel-batches-state")) as { paused: number | null }).paused;
  const recorded = () => core.services.batches.record(PHONE_BATCHED_REPO).paused?.at ?? null;
  const turns = Reflect.get(core.services.batches, "turns") as BatchTurns;
  /** Presses a control while another turn at the project's record runs, and ends that turn once `check` has read. */
  const pressDuringTurn = async (control: BatchControl["control"], check: () => Promise<void>) => {
    let end = () => {};
    const taken = new Promise<void>((begun) => {
      void turns.take(PHONE_BATCHED_REPO, "write", () => {
        begun();
        return new Promise<void>((ended) => {
          end = ended;
        });
      });
    });
    await taken;
    try {
      await core.dispatch("inf:repos:batch-control", [PHONE_BATCHED_REPO, { control }]);
      await check();
    } finally {
      end();
    }
  };

  await panels.command("POST panel-batches-seed");
  expect(await paused()).toBeNull();

  await pressDuringTurn("pause", async () => {
    expect(recorded()).toBeNull();
    expect(await paused()).toEqual(expect.any(Number));
  });
  await vi.waitFor(() => expect(recorded()).not.toBeNull());
  expect(await paused()).toBe(recorded());

  await pressDuringTurn("resume", async () => {
    expect(recorded()).not.toBeNull();
    expect(await paused()).toBeNull();
  });
  await vi.waitFor(() => expect(recorded()).toBeNull());
  expect(await paused()).toBeNull();
});
