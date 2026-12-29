import { join } from "node:path";
import type { AccountView } from "@shared/accounts";
import { resetWhen } from "@shared/modelWhy";
import type { QuotaProviderView } from "@shared/quota";
import { type ComputerSignIns, devicePlace } from "@shared/signIns";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import { fakeCrewmate, fakeCrewTimersEachTest, setup } from "../../../tests/helpers/crewHarness";
import type { CrewMachines } from "../placed/crewMachines";
import { PlacedAccounts } from "../placed/placedAccounts";
import { seedTask } from "../tasks/seedTask";
import { seedProject } from "../workspace/seedProject";

// Intent, a bug fix: a line wait offered to move Claude Opus tasks to a MacBook Pro whose Claude
// allowance was used up, since a move asked only whether an account there serves the model. A computer whose allowance for the task's model is spent there, read as routing reads it
// for a named model (an allowance kept going on credits has room, an unread one is not spent),
// takes no move: Move to, the line wait's offer and move_task each name when it resets.

fakeCrewTimersEachTest();

const NOW = Date.parse("2026-12-17T18:40:00Z");
const WEEKLY_RESET = Date.parse("2026-12-19T09:00:00Z");
const OPUS = { provider: "anthropic-claude", id: "claude-opus-5-5" };
const PRO = "macbook-pro-2";
const PRO_NAME = "MacBook Pro (2)";

/** One Claude account's weekly window as the MacBook Pro reads it. */
type Allowance = "room" | "spent" | "spent-on-credits" | "unread";
const ALLOWANCES: readonly Allowance[] = ["room", "spent", "spent-on-credits", "unread"];

function claudeAccount(id: string): AccountView {
  return {
    id,
    providerId: OPUS.provider,
    kind: "subscription_oauth",
    label: `${id}@example.com`,
    enabled: true,
    connected: true,
    pinned: false,
    createdAt: NOW - 86_400_000,
  };
}

function claudeReading(accountId: string, allowance: Allowance): QuotaProviderView[] {
  if (allowance === "unread") return [];
  return [
    {
      provider: "claude",
      label: "Claude",
      accountId,
      accountLabel: `${accountId}@example.com`,
      status: "ok",
      stale: false,
      windows: [
        {
          id: "seven_day",
          label: "weekly",
          percentRemaining: allowance === "room" ? 64 : 0,
          resetsAtMs: WEEKLY_RESET,
        },
      ],
      ...(allowance === "spent-on-credits"
        ? { keepGoingOnCredits: true, credits: { state: "available" as const } }
        : {}),
    },
  ];
}

/** What the MacBook Pro says: each of its Claude accounts serves Claude Opus 5.5, read as given. */
function says(allowances: readonly Allowance[]): ComputerSignIns {
  const ids = allowances.map((_, at) => `acct-claude-${at + 1}`);
  return {
    providers: [],
    accounts: ids.map(claudeAccount),
    quota: {
      generatedAt: new Date(NOW).toISOString(),
      fetchedAt: NOW,
      providers: allowances.flatMap((allowance, at) => claudeReading(ids[at] ?? "", allowance)),
    },
    served: ids.map((accountId) => ({ accountId, models: [OPUS] })),
  } as ComputerSignIns;
}

/**
 * The first mate's computer runs a started Claude Opus 5.5 task; the MacBook Pro, the one other
 * computer that runs work, is in reach and takes moves, and its pool is read the way the home
 * reads it (`PlacedAccounts.served`) from what it says.
 */
function twoComputers(allowances: readonly Allowance[]) {
  const said = says(allowances);
  const selectors = computerSelectors(() => said, { now: () => NOW });
  const accounts = new PlacedAccounts({
    signIns: async () => said,
    saidSignIns: () => said,
    catalogModels: () => [{ ...OPUS, name: "Claude Opus 5.5" }],
    placeOf: (deviceId) => devicePlace([{ id: PRO, name: PRO_NAME }], deviceId),
    selectors: () => selectors,
    now: () => NOW,
  });
  const moveIn = vi.fn(async () => {
    throw new Error("a refused move never crosses");
  });
  const machines = {
    computers: () => [PRO],
    ready: () => true,
    takesMoves: () => true,
    nameOf: () => PRO_NAME,
    served: (machine: string, fresh?: boolean, taskId?: string) =>
      accounts.served(machine, fresh, taskId),
    moveIn,
  } as unknown as CrewMachines;
  const h = setup(fakeCrewmate(), { machines });
  const repo = seedProject(h.db, {
    id: "website",
    name: "website",
    path: join(h.paths.fleetDir, "website"),
    setupKind: "init",
  });
  const task = seedTask(h.tasks, {
    id: "t-opus",
    title: "Rework the sync engine",
    repoId: repo.id,
    branch: "fm/task-t-opus",
    worktreeDir: "/work/t-opus",
    sessionFile: "/sessions/t-opus.jsonl",
    model: OPUS,
    status: "completed",
  });
  return { h, task, moveIn };
}

/** The refusal's words, typed from the reading: the weekly window's reset it names. */
const SPENT_WORDS = `The allowance for ${OPUS.id} on ${PRO_NAME} is used up; it resets at ${resetWhen(WEEKLY_RESET, NOW)}.`;

/** What Move to reads for the MacBook Pro then: those words, and the fact a window words in its own language. */
const SPENT_THERE = {
  unavailable: SPENT_WORDS,
  unavailableSaid: {
    m: "crewmateMoveSpentThere",
    a: { model: OPUS.id, computer: PRO_NAME, time: resetWhen(WEEKLY_RESET, NOW) },
  },
};

describe("a move to a computer whose allowance for the task's model is spent", () => {
  beforeEach(() => vi.setSystemTime(NOW));

  it("is not offered, and a move there is refused naming when it resets", async () => {
    const { h, task, moveIn } = twoComputers(["spent"]);
    // The line wait reads only the computers it would offer (`readMoveOptions` with `only`).
    const offer = await h.supervisor.moves.readMoveOptions(task.id, new Set([PRO]));
    expect(offer.ok && offer.destinations).toEqual([{ id: PRO, name: PRO_NAME, ...SPENT_THERE }]);
    expect(await h.supervisor.moves.requestComputerMove(task.id, PRO, "firstmate")).toEqual({
      ok: false,
      text: `${task.key || task.id} "${task.title}" cannot move: ${SPENT_WORDS}`,
      said: {
        m: "crewmateMoveCannot",
        a: {
          task: `${task.key || task.id} "${task.title}"`,
          reason: SPENT_THERE.unavailableSaid,
        },
      },
    });
    expect(h.tasks.get(task.id)?.shape?.computer_move).toBeUndefined();
    expect(moveIn).not.toHaveBeenCalled();
  });

  // Bounded check: every allowance state of one Claude account, and of two, on the MacBook Pro.
  // The rule, written before the code: a move goes there unless every account there that serves
  // the model has a spent allowance that does not keep going on credits.
  const cases: Allowance[][] = [
    ...ALLOWANCES.map((one) => [one]),
    ...ALLOWANCES.flatMap((first) => ALLOWANCES.map((second) => [first, second])),
  ];
  it.each(cases.map((allowances) => [allowances.join(" and "), allowances] as const))(
    "MacBook Pro's Claude accounts read %s",
    async (_named, allowances) => {
      const { h, task } = twoComputers(allowances);
      const spent = allowances.every((allowance) => allowance === "spent");

      const offer = await h.supervisor.moves.readMoveOptions(task.id, new Set([PRO]));
      expect(offer.ok && offer.destinations).toEqual([
        { id: PRO, name: PRO_NAME, ...(spent ? SPENT_THERE : {}) },
      ]);
    },
  );
});
