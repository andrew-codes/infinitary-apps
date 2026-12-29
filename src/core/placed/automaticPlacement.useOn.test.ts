import { PLACEMENT_FACTS_SINCE } from "@shared/placement";
import type { ComputerSignIns } from "@shared/signIns";
import { expect, it } from "vitest";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import { facts, macMini, opus, pickWorld } from "../../../tests/helpers/automaticPlacementWorld";
import {
  orderPolicyOnlyRoute,
  preparePolicyOnlyRoute,
} from "../../../tests/helpers/policyOnlyRouting";
import type { RoutePreview, Router, RoutingPool } from "../routing/router";
import type { WorkDevices } from "./workDevices";

/**
 * docs/subscriptions-tab.md, "Use on", for a start whose computer the app picks: each task is
 * weighed against what a computer's accounts may serve its own project, and what only a
 * left-out account serves there is named apart, so the task's levels are read with it in.
 */
it("weighs a computer's limited account for its own project alone, though the starts share one reading of it", async () => {
  const sol = { provider: "openai-codex", id: "gpt-6.1-sol" };
  const signIns: ComputerSignIns = {
    providers: [],
    accounts: [
      {
        id: "seat",
        providerId: sol.provider,
        kind: "subscription_oauth",
        label: "seat",
        enabled: true,
        connected: true,
        pinned: false,
        createdAt: 1,
        useOn: ["acme"],
      },
    ],
    quota: null,
    served: [{ accountId: "seat", models: [sol] }],
  };
  const pools = new Map<string | undefined, RoutingPool>();
  const w = pickWorld(undefined, {
    selectors: () =>
      computerSelectors(() => signIns, {
        projectOf: (taskId) => (taskId === "task-acme" ? "acme" : "site"),
      }),
    catalog: () => [{ ...sol, name: "Sol" }],
    work: {
      onWorkDevice: () => () => {},
      inReach: () => true,
      version: () => ({ contract: PLACEMENT_FACTS_SINCE }),
      ask: async () => ({ ...facts, physicalComputerId: "b".repeat(64), signIns }),
    } as unknown as WorkDevices,
    router: {
      prepare: preparePolicyOnlyRoute,
      inOrder: orderPolicyOnlyRoute,
      preview: (
        _prompt: string,
        _shape: unknown,
        options: { taskId?: string; pool?: RoutingPool },
      ) => {
        if (options.pool) pools.set(options.taskId, options.pool);
        return opus;
      },
      commit: (_taskId: string, preview: RoutePreview) => preview.result,
    } as unknown as Router,
  });
  await Promise.all([
    w.start(w.task("task-acme", "Trim the log")),
    w.start(w.task("task-site", "Tidy the header")),
  ]);
  expect(pools.get("task-acme")).toMatchObject({ deviceId: macMini.id, available: [sol] });
  expect(pools.get("task-acme")?.leftOut).toBeUndefined();
  expect(pools.get("task-site")).toMatchObject({ available: [], leftOut: [sol] });
  w.dispose();
});

/**
 * docs/routing.md, "Filtering, sharing and order": this computer, left no model by Use on, is not
 * chosen on its runtime default, and what would start the task on the Mac mini keeps its own wait.
 */
it("never chooses this computer while Use on leaves it no model, and blames Use on only when nothing else would start the task", async () => {
  const leftOut: RoutePreview = {
    ...opus,
    result: { bucket: "high", rule: "R1a", unserveable: true, useOnOnly: true },
  };
  const none: RoutePreview = { ...opus, result: { bucket: "high", rule: "R1a" } };
  // The level asked for is spent there, and only a weaker model is left.
  const spent: RoutePreview = {
    ...opus,
    result: { ...opus.result, bucket: "premium", servedBucket: "high" },
    requiresReasoningWait: true,
  };
  let here = leftOut;
  let there: RoutePreview = none;
  let access: Partial<typeof facts> & { projectSignIn?: string } = {};
  const signIns: ComputerSignIns = { providers: [], accounts: [], quota: null, served: [] };
  let clock = 0;
  const w = pickWorld(undefined, {
    now: () => clock,
    work: {
      onWorkDevice: () => () => {},
      inReach: () => true,
      version: () => ({ contract: PLACEMENT_FACTS_SINCE }),
      ask: async () => ({ ...facts, ...access, physicalComputerId: "b".repeat(64), signIns }),
    } as unknown as WorkDevices,
    router: {
      prepare: preparePolicyOnlyRoute,
      inOrder: orderPolicyOnlyRoute,
      preview: (_prompt: string, _shape: unknown, options: { pool?: RoutingPool }) =>
        options.pool ? there : here,
      commit: (_taskId: string, preview: RoutePreview) => preview.result,
    } as unknown as Router,
  });
  try {
    const start = (id: string) => {
      // A computer's facts are read again only two seconds after the last read.
      clock += 3_000;
      return w.start(w.task(id, "Trim the log"));
    };
    expect(await start("nobody")).toMatchObject({ useOnOnly: true });

    there = spent;
    const level = await start("level");
    expect(level).toMatchObject({ held: spent.result });
    expect(level).not.toHaveProperty("useOnOnly");

    there = opus;
    access = { projectAccess: "unavailable", projectSignIn: "github.com" };
    const signIn = await start("sign-in");
    expect(signIn).toMatchObject({ signIn: { computerId: macMini.id, host: "github.com" } });
    expect(signIn).not.toHaveProperty("useOnOnly");

    access = {};
    expect(await start("mini")).toMatchObject({ computerId: macMini.id });

    // A computer already chosen for the task whose account is limited afterwards.
    here = opus;
    there = none;
    const kept = w.task("kept", "Trim the log");
    expect(await w.start(kept)).toMatchObject({ computerId: null });
    here = leftOut;
    expect(await w.start(w.tasks.get(kept.id) ?? kept)).toMatchObject({ useOnOnly: true });
  } finally {
    w.dispose();
  }
});
