import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { UseOnLeftOut } from "@shared/accountUseOn";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import type { QuotaSnapshotView } from "@shared/quota";
import { afterEach, describe, expect, it } from "vitest";
import { fakeSessionFactory } from "../../../tests/helpers/fakeSession";
import { removeLater, scratchDir } from "../../../tests/helpers/scratchDirs";
import { type AccountBackend, statusFromHealth } from "../accounts/accountBackend";
import type { CredentialHealth } from "../accounts/credentialHealth";
import { claudeAvailableModels } from "../claude/claudeModels";
import { resetStoreLeasesForTest } from "../claude/claudeStoreLease";
import { AccountVault } from "../pi/accountVault";
import { ShellGroups } from "../placed/shellGroups";
import { bindHere, CLAUDE_LOGIN_HERE, startConversations } from "./conversations";
import { PlacedTasks } from "./placedTasks";

/**
 * The binding a computer that runs work makes when the account the home
 * named no longer serves there (INF-8661 part 3, docs/helper.md "A task's
 * model"): the home's one account rule picks among this computer's own,
 * by the reading this computer took, passing over a spent pin; when the
 * rule picks nothing, the work still runs on an account of its own, never
 * on the login with no account.
 */

const NOW = Date.parse("2026-12-03T13:00:00Z");
const OPUS = { provider: CLAUDE_PROVIDER_ID, id: "claude-opus-5-5" };

afterEach(() => resetStoreLeasesForTest());

const healthy: CredentialHealth = { state: "healthy", authType: "oauth" };

/** A Claude credential that is always signed in, with no keychain. */
const claudeCredential: AccountBackend = {
  id: "claude",
  authTypes: () => ["oauth"],
  login: async () => {},
  logout: async () => undefined,
  health: async () => healthy,
  renew: async () => ({ outcome: "renewed" }),
  status: async () => statusFromHealth(healthy),
  binding: () => ({ via: "default-login" }),
};

const bridge = { prompt: async () => "answer", notify: () => {}, openExternal: async () => {} };

function reading(accountId: string, percentRemaining: number) {
  return {
    provider: "claude",
    label: "Claude",
    accountId,
    status: "ok" as const,
    stale: false,
    windows: [
      {
        id: "five_hour",
        label: "5h",
        percentRemaining,
        resetsAtMs: NOW + 3_600_000,
        windowSeconds: 5 * 3600,
      },
    ],
  };
}

/** This computer's vault with one Claude account per entry of `left`, read at that percent. */
async function here(left: number[], pinned?: number) {
  const vault = AccountVault.create(
    { accountsDir: join(scratchDir("bind-here-"), "accounts") },
    {
      backends: [claudeCredential],
      modelsForAccount: ({ providerId }) =>
        providerId === CLAUDE_PROVIDER_ID ? claudeAvailableModels() : [],
      now: () => NOW,
    },
  );
  const ids: string[] = [];
  for (const _ of left) ids.push((await vault.add(CLAUDE_PROVIDER_ID, "oauth", bridge)).id);
  for (const id of ids) await vault.status(id, { refresh: true });
  if (pinned !== undefined) vault.setPin(CLAUDE_PROVIDER_ID, ids[pinned] ?? null);
  const allowance: QuotaSnapshotView = {
    generatedAt: new Date(NOW).toISOString(),
    fetchedAt: NOW,
    providers: left.map((percent, index) => reading(ids[index] as string, percent)),
  } as QuotaSnapshotView;
  return { ids, accounts: { vault, allowance: () => allowance } };
}

describe("binding Claude work on a computer that runs work", () => {
  it("passes over a spent first account there when the account the home named is gone", async () => {
    const { ids, accounts } = await here([0, 60]);
    const binding = await bindHere(
      { backend: "claude", accountId: "acct_removed_there" },
      accounts,
      OPUS,
    );
    expect(binding).toEqual({ backend: "claude", accountId: ids[1] });
  });

  it("passes over a pin whose allowance there is spent", async () => {
    const { ids, accounts } = await here([0, 60], 0);
    const binding = await bindHere({ backend: "claude" }, accounts, OPUS);
    expect(binding).toEqual({ backend: "claude", accountId: ids[1] });
  });

  it("still runs on its own pin when every account there is spent, never on the login with no account", async () => {
    const { ids, accounts } = await here([0, 0], 1);
    const binding = await bindHere({ backend: "claude" }, accounts, OPUS);
    expect(binding).toEqual({ backend: "claude", accountId: ids[1] });
    expect(binding.accountId).not.toBe(CLAUDE_LOGIN_HERE);
  });

  // docs/helper.md: an older home that sends no project reads no Use on limit.
  it("picks a limited account that ranks first when an older home sends no project", async () => {
    const { ids, accounts } = await here([90, 20]);
    accounts.vault.setUseOn(ids[0] as string, ["infinitary"]);
    const binding = await bindHere(
      { backend: "claude", accountId: "acct_removed_there" },
      accounts,
      OPUS,
    );
    expect(binding).toEqual({ backend: "claude", accountId: ids[0] });
  });
});

/** This computer's vault with its one Antigravity account, signed in, on the given Use on. */
async function antigravityHere(useOn: readonly string[] | null) {
  const vault = AccountVault.create(
    { accountsDir: join(scratchDir("bind-here-agy-"), "accounts") },
    {
      backends: [{ ...claudeCredential, id: "antigravity" }],
      modelsForAccount: () => [],
      now: () => NOW,
    },
  );
  const { id } = await vault.add(ANTIGRAVITY_PROVIDER_ID, "oauth", bridge);
  vault.setUseOn(id, useOn);
  return { id, accounts: { vault } };
}

// docs/subscriptions-tab.md, "Use on": Antigravity on a paired computer binds
// its account only for a project that account's Use on takes, as every other
// binding there does.
describe("binding Antigravity work on a computer that runs work", () => {
  it("refuses with the Use on wait when every Antigravity account there leaves the project out", async () => {
    const { accounts } = await antigravityHere(["acme-api"]);
    await expect(
      bindHere({ backend: "antigravity", project: "infinitary" }, accounts),
    ).rejects.toBeInstanceOf(UseOnLeftOut);
  });

  it("binds a limited Antigravity account for a project its Use on takes", async () => {
    const { id, accounts } = await antigravityHere(["acme-api"]);
    const binding = await bindHere({ backend: "antigravity", project: "acme-api" }, accounts);
    expect(binding).toEqual({ backend: "antigravity", accountId: id });
  });
});

// INF-17279's report, piece 2: when a group goes, in every order of events, is
// `shellGroupsHere.bounded.test.ts`'s fact; this holds the run to handing its own groups over.
describe("the shell groups of a computer's own run", () => {
  it("are forgotten for a closed task at its clean-up", async () => {
    const groups = new ShellGroups();
    const dataDir = scratchDir("groups-run-");
    const tasks = new PlacedTasks(dataDir);
    // Saved as closed, so the clean-up needs no close order, whose sweep reads the real process table.
    tasks.saveState("task-hull", { turn: 0, seq: 0, kept: 0, closed: true });
    const run = await startConversations({
      dataDir,
      tasks,
      watchFactories: () => ({ claude: fakeSessionFactory("claude") }),
      ask: async () => ({}),
      belowUi: false,
      shellGroups: groups,
      log: () => {},
    });
    try {
      groups.add(60001, "task-hull");
      groups.add(60002, "task-keel");
      await run.host.answer("inf:session:clean-temp", [{ orderId: "clean-1", task: "task-hull" }]);
      expect(groups.of(60001)).toBeUndefined();
      expect(groups.of(60002)?.owner).toBe("task-keel");
    } finally {
      await run.close();
    }
  });
});

// INF-17920: Google or X content "no longer stays in the Antigravity program's own
// conversation store: in a task's folder, open, closed or set aside, on every computer
// that runs work". A home's order at a close is answered once, so what earlier versions
// left goes as the work starts.
it("removes the Antigravity program's folder of each closed task as its work starts and at a close, never an open one's", async () => {
  const dataDir = scratchDir("program-store-run-");
  const tasks = new PlacedTasks(dataDir);
  const task = (id: string, closed: boolean) => {
    tasks.saveState(id, { turn: 1, seq: 1, kept: 1, closed });
    const { sessions } = tasks.folders(id);
    const store = join(sessions, "antigravity/antigravity-cli/conversations/c1.db");
    mkdirSync(dirname(store), { recursive: true });
    writeFileSync(store, "conversation");
    writeFileSync(join(sessions, "c1.jsonl"), '{"type":"message"}\n');
    return () => ({ store: existsSync(store), names: readdirSync(sessions) });
  };
  const [closed, open] = [task("task-hull", true), task("task-keel", false)];
  const KEPT = { store: true, names: ["antigravity", "c1.jsonl"] };
  const GONE = { store: false, names: ["c1.jsonl"] };
  const run = await startConversations({
    dataDir,
    tasks,
    watchFactories: () => ({ claude: fakeSessionFactory("claude") }),
    ask: async () => ({}),
    belowUi: false,
    log: () => {},
  });
  try {
    await expect.poll(closed).toEqual(GONE);
    expect(open()).toEqual(KEPT);
    await run.host.answer("inf:session:close", [{ orderId: "close-1", task: "task-keel" }]);
    await run.host.answer("inf:session:clean-temp", [{ orderId: "clean-1", task: "task-keel" }]);
    expect(open()).toEqual(GONE);
  } finally {
    await run.close();
  }
});

// INF-17742: earlier versions wrote every task's long command output to one
// shared temporary folder, where a purge cannot tell whose it is.
it("removes the command output earlier versions left in the temporary folder as its work starts", async () => {
  const shared = join(tmpdir(), "infinitary-overflow");
  mkdirSync(shared, { recursive: true });
  removeLater(shared);
  writeFileSync(join(shared, "job-output-30d411a0.txt"), "48 rivets");
  writeFileSync(join(shared, "task-report-7c1e09b2.txt"), "48 rivets");
  const dataDir = scratchDir("earlier-output-run-");
  const run = await startConversations({
    dataDir,
    tasks: new PlacedTasks(dataDir),
    watchFactories: () => ({ claude: fakeSessionFactory("claude") }),
    ask: async () => ({}),
    belowUi: false,
    log: () => {},
  });
  try {
    expect(readdirSync(shared)).toEqual(["task-report-7c1e09b2.txt"]);
  } finally {
    await run.close();
  }
});
