import { rmSync } from "node:fs";
import { ACTION_NAMES, ACTIONS, type ActionName } from "@shared/actions";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fakeHost, quotaFixture } from "../../../tests/helpers/bootedCore";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type Core, startCore } from "../index";
import { actionValue } from "../pi/appTools";
import { catalogRefreshesSettled } from "../pi/modelRuntime";

// This file is not about the utility-QoS clamp, so what the product spawns
// runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * The lines whose trail has a branch of its own in `createCatalogDispatch`
 * (catalogDispatch.ts), ahead of its generic tail. A line named here that
 * leaves the catalog fails the first test below.
 */
const OWN_BRANCH: readonly ActionName[] = [
  "ambient-music",
  "card-aside",
  "crew-reasoning",
  "crew-slots",
  "crew-slots-reset",
  "crew-speed",
  "device-remove",
  "direction",
  "firstmate-account",
  "forge-sign-out",
  "integration-add",
  "integration-add-mcp",
  "panel",
  "panel-collapse",
  "private-site-allow",
  "project-batch-answer",
  "project-file-apply",
  "project-move",
  "project-name",
  "project-remove",
  "project-runs-on",
  "project-settings",
  "project-setup",
  "refresh-usage",
  "runbook",
  "runbook-copy",
  "show-card",
  "show-settings",
  "show-task",
  "show-whats-new",
];

/** The catalog lines whose Activity line the generic tail words from `readValue`'s value. */
function genericTail(): ActionName[] {
  return ACTION_NAMES.filter((name) => {
    const line = ACTIONS[name];
    return (
      line.change !== undefined &&
      line.change !== null &&
      !line.trailOf &&
      !line.alwaysTrail &&
      line.area !== "automation" &&
      !name.startsWith("account-") &&
      !OWN_BRANCH.includes(name)
    );
  });
}

/**
 * Keys a value leaves out on purpose: only a theme of the captain's own has a name, and the
 * voice model's status says whether it is ready, never that its download was requested.
 */
const LEFT_OUT: Partial<Record<ActionName, readonly string[]>> = {
  theme: ["name"],
  "voice-model": ["requested"],
};

/** The keys `done` reads that the value it was given does not hold. */
function missingReads(name: ActionName, current: unknown): string[] {
  const value = actionValue(name, current);
  const missing = new Set<string>();
  const watched = new Proxy(value, {
    get: (target, key, receiver) => {
      if (typeof key === "string" && !(key in target) && !LEFT_OUT[name]?.includes(key))
        missing.add(key);
      return Reflect.get(target, key, receiver);
    },
  });
  ACTIONS[name].done(watched);
  return [...missing];
}

// #1325: integration-action-rule had no trailOf, so the generic tail handed its done the
// whole integrations list and Activity read "Changed approval for undefined's undefined".
describe("the catalog trail's generic tail", () => {
  let userDataDir: string;
  let core: Core;

  beforeAll(async () => {
    userDataDir = scratchDir("infinitary-trail-tail-");
    process.env.PI_OFFLINE = "1";
    quotaFixture("infinitary-trail-tail-quota-");
    core = await startCore(fakeHost(userDataDir).host);
  }, 60_000);

  afterAll(async () => {
    // Keep userData until the core has shut down and its background writes
    // have landed: removing it under a late write fails with ENOTEMPTY.
    await core?.dispose();
    await core?.services.workspace.poolSettled();
    await core?.services.workspace.deletionsSettled();
    await catalogRefreshesSettled();
    rmSync(userDataDir, { recursive: true, force: true });
    delete process.env.INFINITARY_QUOTA_FIXTURE_DIR;
  });

  it("names only lines that have a branch of their own", () => {
    expect(OWN_BRANCH.filter((name) => !ACTION_NAMES.includes(name))).toEqual([]);
  });

  it("words every line it writes from keys its value holds", async () => {
    const lines = genericTail();
    expect(lines.length).toBeGreaterThan(0);
    const wrong: string[] = [];
    for (const name of lines) {
      const channel = ACTIONS[name].current as Parameters<Core["dispatch"]>[0] | null;
      const current = channel ? await core.dispatch(channel, []) : null;
      const missing = missingReads(name, current);
      if (missing.length) wrong.push(`${name}: ${missing.join(", ")}`);
    }
    expect(wrong).toEqual([]);
  });
});
