import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AccountView } from "@shared/accounts";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { afterEach, describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { CLAUDE_FOLDER_FILE, ClaudeAuthBackend } from "../claude/claudeAuth";
import { AccountSelectors, SelectionMarks } from "../computers/accountChoice";
import { ownAccountFacts } from "../computers/accountFacts";
import { computerPortOf } from "../computers/computers";
import { DeviceSignIns } from "../devices/deviceSignIns";
import { createAccountStore } from "../models/accountStore";
import type { AccountCutOff } from "../pi/accountRecord";
import { DecisionStore } from "../storage/decisionStore";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { startHomeAccountCards } from "./homeAccountCards";

/**
 * The look for work on a spent Claude account after a change to the task
 * record (INF-17274): the freeze recorder caught it reading every Claude
 * account's folder record and the kept model lists after each burst of task
 * writes, spent account or none. It reads neither while no account is spent,
 * and work on a spent account still starts its move at once. Both run through
 * the app's own wiring: the account store and Claude backend here, and the
 * report of a computer that runs work there.
 */

const NOW = Date.parse("2026-12-24T09:00:00Z");
const LAPTOP = "6f1c2a1e-5b7d-4c55-9a43-1f0e2d3c4b5a";
const MODEL = { provider: CLAUDE_PROVIDER_ID, id: "claude-opus-5-6" };
const CODEX = ["gpt-6.1-sol", "gpt-6.0-sol"].map((id) => ({ provider: "openai-codex", id }));

/** Each way an account can stand, with whether its work leaves it and whether it can take work. */
const STANDINGS = {
  serves: { row: {}, leaves: false, takes: true },
  spent: { row: { cutOff: cut("no_headroom", NOW + 3_600_000) }, leaves: true, takes: false },
  "spent until a reset that came": {
    row: { cutOff: cut("no_headroom", NOW - 1000) },
    leaves: false,
    takes: true,
  },
  "signed out": { row: { cutOff: cut("signed_out") }, leaves: false, takes: false },
  paused: { row: { enabled: false }, leaves: false, takes: false },
  "paused while spent": {
    row: { enabled: false, cutOff: cut("no_headroom", NOW + 3_600_000) },
    leaves: false,
    takes: false,
  },
} satisfies Record<string, { row: Partial<AccountView>; leaves: boolean; takes: boolean }>;
type Standing = keyof typeof STANDINGS;

function cut(kind: AccountCutOff["class"], resetsAt?: number): AccountCutOff {
  return { class: kind, since: NOW - 60_000, stamp: {}, ...(resetsAt ? { resetsAt } : {}) };
}

function account(id: string, providerId: string, extra: Partial<AccountView> = {}) {
  return {
    id,
    providerId,
    kind: "subscription_oauth" as const,
    label: `${id}@example.com`,
    enabled: true,
    createdAt: 1,
    ...extra,
  };
}

const closes: (() => void)[] = [];
afterEach(() => {
  for (const close of closes.splice(0).reverse()) close();
});

/** Two Claude accounts on each computer, `max` and `pro`, with one task mid-turn on each. */
function world(here: Record<"max" | "pro", Standing>, there: Record<"max" | "pro", Standing>) {
  const dir = scratchDir("infinitary-spent-look-");
  const accountsDir = join(dir, "accounts");
  for (const id of ["max", "pro"]) {
    const folder = join(accountsDir, CLAUDE_PROVIDER_ID, id);
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, CLAUDE_FOLDER_FILE),
      JSON.stringify({ version: 1, configDir: join(dir, `claude-${id}`) }),
    );
  }
  writeFileSync(
    join(accountsDir, "registry.json"),
    JSON.stringify({
      version: 1,
      pins: {},
      accounts: (["max", "pro"] as const).map((id) =>
        account(id, CLAUDE_PROVIDER_ID, STANDINGS[here[id]].row),
      ),
    }),
  );
  const reads = { folderRecords: 0, keptModels: 0 };
  class CountedBackend extends ClaudeAuthBackend {
    override binding(ref: Parameters<ClaudeAuthBackend["binding"]>[0]) {
      reads.folderRecords += 1;
      return super.binding(ref);
    }
  }
  const { vault } = createAccountStore(
    { accountsDir },
    {
      backends: [
        new CountedBackend({
          available: () => true,
          run: async () => {
            throw new Error("the look runs no Claude client");
          },
          configDir: () => join(dir, "claude"),
        }),
      ],
      packaged: false,
      claudeConfigDir: () => join(dir, "claude"),
      rail: "home",
      now: () => NOW,
    },
  );
  const signIns = new DeviceSignIns({
    devices: () => [{ id: LAPTOP, name: "Laptop", kind: "work", pairedAt: 1 } as never],
    work: {
      ask: async () => {
        throw new Error("the look reads what the laptop last said");
      },
      onWorkDevice: () => () => {},
      inReach: () => true,
      version: () => undefined,
    },
    protectedIds: () => {
      reads.keptModels += 1;
      return ["gpt-6.1-sol"];
    },
    emit: () => {},
    broadcastEvent: () => {},
    now: () => NOW,
  });
  const row = (id: string, providerId: string, extra: Partial<AccountView> = {}): AccountView => ({
    ...account(id, providerId, extra),
    connected: true,
    pinned: false,
    ...(providerId === CLAUDE_PROVIDER_ID ? { claudeLogin: "own-folder" as const } : {}),
  });
  signIns.changed(LAPTOP, {
    providers: [],
    quota: null,
    accounts: [
      ...(["max", "pro"] as const).map((id) =>
        row(id, CLAUDE_PROVIDER_ID, STANDINGS[there[id]].row),
      ),
      row("codex", "openai-codex"),
    ],
    served: [
      { accountId: "max", models: [MODEL] },
      { accountId: "pro", models: [MODEL] },
      { accountId: "codex", models: CODEX, accountList: ["gpt-6.1-sol"] },
    ],
  });
  const db = freshDatabase();
  const tasks = new TaskService({
    db,
    strict: true,
    now: () => NOW,
    readFacts: (read) => signIns.readProjection(read),
  });
  for (const id of ["max", "pro"]) {
    seedTask(tasks, {
      id: `here-${id}`,
      title: "Fix the importer",
      status: "running",
      accountId: id,
    });
    seedTask(tasks, {
      id: `there-${id}`,
      title: "Fix the export",
      status: "running",
      deviceId: LAPTOP,
    });
  }
  const homeFacts = ownAccountFacts({ rows: () => vault.viewsNow(), vault, allowance: () => null });
  const selectors = new AccountSelectors({
    home: () => homeFacts,
    said: (deviceId) => signIns.lastSaid(deviceId),
    projectOf: () => null,
    decisions: new DecisionStore(db),
    marks: new SelectionMarks(() => NOW),
    now: () => NOW,
  });
  const moved: string[] = [];
  const ticks = new Map<string, () => void>();
  startHomeAccountCards({
    deviceSignIns: signIns,
    computerPort: computerPortOf(
      {
        vault,
        homeQuota: { quota: { latest: () => undefined }, refusedForLimit: () => [] },
        now: () => NOW,
      } as never,
      { signIns, copies: { copiesOn: () => ({}) } } as never,
    ),
    homeRouting: { selectors },
    tasks,
    placed: {
      accountOf: (deviceId: string, id: string) => `${id.replace("there-", "")}@${deviceId}`,
    },
    supervisor: {
      moves: {
        // As `TaskMoves.switchAccount` does, it refuses a task mid-turn and takes it between turns.
        switchAccount: async (id: string, to: string) => {
          if (tasks.get(id)?.activity === "running")
            return { ok: false, said: { m: "crewmateSwitchBusy" } };
          moved.push(`${id} to ${to}`);
          return { ok: true, said: { m: "crewmateSwitchDone" } };
        },
      },
      cards: { hostCards: { raiseHostCard: () => {}, withdrawHostCard: () => {} } },
      facts: { servesTurn: () => false },
      reconcileCutOffs: () => {},
    },
    ticker: {
      now: () => NOW,
      register: (name: string, _period: number, run: (now: number) => void) => {
        ticks.set(name, () => run(NOW));
        return () => {};
      },
    },
    router: { servedChoice: () => ({ model: MODEL }) },
    broadcastEvent: () => {},
    offerAnswers: undefined,
    vault,
    homeQuota: {},
    firstmate: { onCutOffChanged: () => {} },
    scheduleWorkPresentation: () => {},
  } as never);
  closes.push(() => {
    signIns.dispose();
    db.close();
  });
  return {
    reads,
    moved,
    tick: () => ticks.get("claude-account-cards")?.(),
    /** Ends the turn of every task, one change to the task record each. */
    endTurns: () => {
      for (const task of tasks.listActive()) tasks.turns.setActivity(task.id, "idle");
    },
  };
}

const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("the look for work on a spent Claude account after a change to the task record", () => {
  it("reads no account's folder record and no kept model list while no account is spent", async () => {
    const both = { max: "serves", pro: "serves" } as const;
    const { reads, tick, endTurns } = world(both, both);
    await settled();
    // The cards' own look, on the timer, does open both folder records here.
    reads.folderRecords = 0;
    tick();
    expect(reads.folderRecords).toBe(2);

    Object.assign(reads, { folderRecords: 0, keptModels: 0 });
    endTurns();
    await settled();
    expect(reads).toEqual({ folderRecords: 0, keptModels: 0 });
  });

  it("moves each task off a spent account the moment its turn ends, on each computer, and no other task", async () => {
    const standings = Object.keys(STANDINGS) as Standing[];
    const serving = { max: "serves", pro: "serves" } as const;
    let cases = 0;
    for (const place of ["here", "there"] as const)
      for (const max of standings)
        for (const pro of standings) {
          cases += 1;
          const at = { max, pro };
          const { moved, endTurns } = world(
            place === "here" ? at : serving,
            place === "there" ? at : serving,
          );
          await settled();
          expect(moved, `${place}: max ${max}, pro ${pro}, mid-turn`).toEqual([]);
          endTurns();
          await settled();
          const key = (id: string) => (place === "here" ? id : `${id}@${LAPTOP}`);
          const expected = [
            ...(STANDINGS[max].leaves && STANDINGS[pro].takes
              ? [`${place}-max to ${key("pro")}`]
              : []),
            ...(STANDINGS[pro].leaves && STANDINGS[max].takes
              ? [`${place}-pro to ${key("max")}`]
              : []),
          ];
          expect(moved, `${place}: max ${max}, pro ${pro}`).toEqual(expected);
          for (const close of closes.splice(0).reverse()) close();
        }
    expect(cases).toBe(72);
  });
});
