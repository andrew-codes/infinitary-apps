import type { AccountView } from "@shared/accounts";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { expect, it, vi } from "vitest";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import {
  adoptHere,
  computerAccount,
  gitProject,
  MODEL,
  model,
  PROVIDER,
  placedWorldHooks,
  world,
} from "../../../tests/helpers/placedWorld";

// Intent: #921's approved plan, on every computer: crew work passes over a nearly spent
// preferred account for a crew account with more. A started task moving to the home picks its
// account there as crew work, through the home's own selector.

// Integration budget (docs/test-cohorts.md, "Budgets"): real git on both sides of one move.
vi.setConfig({ testTimeout: 20_000 });

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);
placedWorldHooks({ now: () => Date.now(), reset: () => {} });

const TASK = "t-moves-home";
/** The stub model's provider has no allowance reading, so the home's accounts stand under one that has. */
const CLAUDE = "anthropic-claude";

const homeAccount = (id: string, pinned: boolean): AccountView => ({
  id,
  providerId: CLAUDE,
  kind: "subscription_oauth",
  label: id,
  enabled: true,
  connected: true,
  pinned,
  createdAt: 1,
});

const reading = (accountId: string, percentRemaining: number) => ({
  provider: "claude",
  label: "Claude",
  accountId,
  status: "ok" as const,
  stale: false,
  windows: [
    {
      id: "five_hour",
      label: "session",
      percentRemaining,
      resetsAtMs: Date.now() + 3_600_000,
      windowSeconds: 5 * 3600,
    },
  ],
});

it("starts a task moved home on the account with more, not the nearly spent preferred one", async () => {
  const facts = {
    accounts: [homeAccount("acct_preferred", true), homeAccount("acct_fuller", false)],
    quota: {
      generatedAt: new Date().toISOString(),
      fetchedAt: Date.now(),
      providers: [reading("acct_preferred", 5), reading("acct_fuller", 94)],
    },
    served: ["acct_preferred", "acct_fuller"].map((accountId) => ({
      accountId,
      models: [{ provider: CLAUDE, id: MODEL }],
    })),
  };
  const home = computerSelectors(() => null, { home: () => facts }).at(null);
  const project = await gitProject();
  const at = await world(() => project.forge(Buffer.from("")), {
    runsHere: true,
    signedInTo: [computerAccount("acct_placed_there", PROVIDER)],
    served: [{ accountId: "acct_placed_there", models: [{ provider: PROVIDER, id: MODEL }] }],
    homeCrew: {
      accounts: {
        selectForSpawn: (task, _provider, crew, deviceId) =>
          deviceId ? "acct_placed_there" : home.selectForSpawn(task, CLAUDE, crew),
        reselectForResume: (_task, accountId) => ({
          ...(accountId ? { accountId } : {}),
          changed: false,
        }),
        labelOf: (id) => id,
      },
    },
  });
  const app = at.home();
  const { repo } = await adoptHere(app.repos, project.home);
  model([{ text: "Started." }]);
  await at.start(TASK, "Serve the site.", repo.id);
  await expect.poll(() => app.tasks.get(TASK)?.activity).toBe("idle");

  expect(
    await app.supervisor.moves.requestComputerMove(TASK, RUNS_ON_THIS_MAC, "captain"),
  ).toMatchObject({ ok: true });
  await expect.poll(() => app.tasks.get(TASK)?.accountId, { timeout: 15_000 }).toBe("acct_fuller");
});
