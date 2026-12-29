import { join } from "node:path";
import type { DeviceView } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type AccountBackend, statusFromHealth } from "../accounts/accountBackend";
import { CLAUDE_HAIKU_CATALOG_VERSION, type ClaudeModelRow } from "../claude/claudeModelCatalog";
import { acquireSessionLease, resetStoreLeasesForTest } from "../claude/claudeStoreLease";
import { deviceComputer } from "../computers/deviceComputer";
import { servedLists } from "../computers/signInsReport";
import { DeviceOutOfReachError } from "../connection/connection";
import { CONTRACT_CHANGES } from "../connection/contractChanges";
import { DeviceSignIns } from "../devices/deviceSignIns";
import { createAccountStore } from "../models/accountStore";
import { computerBoardModels } from "../routing/computerPool";
import { reconcileModelNews } from "../routing/modelNews";
import { ModelSlots } from "../routing/modelSlots";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import type { HeldForges } from "./forges";
import { SignInHost } from "./signIns";

/**
 * The check-other-computers part of the approved plan for checking new
 * models while the fleet works: Check for new models on a Claude row of a
 * computer that runs work, pressed at its home, runs that computer's own
 * check while a session there holds the account's store, and answers what
 * the home's board now marks new. Real parts: the home's `DeviceSignIns`,
 * its computer port adapter (`deviceComputer`), the model news and the
 * Models board over the computer's rows (`computerBoardModels`), and the
 * computer's `SignInHost` and account store. Stand-ins: the link between
 * the two, called directly, and the Claude client's model list, which
 * clientLists.test.ts owns.
 */

const MINI: DeviceView = { id: "mini", kind: "work", name: "Mac mini", pairedAt: 1 };
const NO_FORGES = { signIns: [], hosts: [] };

// The installed client's listing before Sonnet 5.7 shipped, as
// tests/e2e/model-lists.spec.ts's stand-in lists it.
const CURRENT: ClaudeModelRow[] = [
  { value: "claude-opus-5-6", displayName: "Opus 5.6" },
  { value: "claude-fable-5-2", displayName: "Fable 5.2" },
  { value: "claude-sonnet-5-6", displayName: "Sonnet 5.6" },
  { value: "claude-haiku-5-5", displayName: "Haiku 5.5" },
];
const SONNET_5_7: ClaudeModelRow = { value: "claude-sonnet-5-7", displayName: "Sonnet 5.7" };

/** A Claude login that reads healthy, with no keychain and no client. */
const claudeCredential: AccountBackend = {
  id: "claude",
  authTypes: () => ["oauth"],
  login: async () => {},
  logout: async () => undefined,
  health: async () => ({
    state: "healthy",
    authType: "oauth",
    stamp: { login: "mini-login", written: "file:1", client: CLAUDE_HAIKU_CATALOG_VERSION },
  }),
  renew: async () => ({ outcome: "renewed" }),
  status: async () => statusFromHealth({ state: "healthy", authType: "oauth" }),
  binding: () => ({ via: "default-login" }),
};
const bridge = { prompt: async () => "answer", notify: () => {}, openExternal: async () => {} };

const closes: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of closes.splice(0).reverse()) await close();
  resetStoreLeasesForTest();
});

/** The computer's changes as an app of this version lists them, or an older one's without the check. */
const THIS_VERSION = [...CONTRACT_CHANGES.names];
const OLDER = THIS_VERSION.filter((name) => name !== "model-check-on-computers");

async function world(options: { changes?: readonly string[] } = {}) {
  const reach = { inReach: true };
  const dir = scratchDir("infinitary-model-check-orders-");
  const configDir = join(dir, "claude-config");
  const client = { rows: CURRENT, reads: 0 };
  const store = createAccountStore(
    { accountsDir: join(dir, "accounts") },
    {
      backends: [claudeCredential],
      packaged: false,
      claudeConfigDir: () => configDir,
      claudeList: {
        read: async () => {
          client.reads += 1;
          return client.rows;
        },
        clientVersion: async () => CLAUDE_HAIKU_CATALOG_VERSION,
      },
      rail: { protectedIds: () => [] },
    },
  );
  const account = await store.vault.add(CLAUDE_PROVIDER_ID, "oauth", bridge);
  await store.vault.status(account.id, { refresh: true });
  await store.served.refresh(account.id);
  const sent: string[] = [];
  let signIns: DeviceSignIns | undefined;
  const host = new SignInHost({
    accounts: {
      vault: store.vault,
      ...servedLists(store.served),
      providers: () => [],
      allowance: () => null,
      readAllowance: async () => null,
      setKeepGoingOnCredits: () => {},
      noteCutOff: () => {},
      recordClaudeRateLimit: () => {},
      checkModels: store.checkAccount,
      close: () => {},
    },
    forges: { view: () => NO_FORGES, cancel: () => {} } as unknown as HeldForges,
    tell: async (channel, args) => {
      if (!signIns) throw new DeviceOutOfReachError();
      const [said] = args as [never];
      return channel === "inf:work:sign-ins" ? signIns.changed(MINI.id, said) : { ok: true };
    },
    log: () => {},
    homeChanges: () => CONTRACT_CHANGES.names,
  });
  const version = {
    contract: "16.0.0",
    takesWork: true,
    changes: [...(options.changes ?? THIS_VERSION)],
  };
  signIns = new DeviceSignIns({
    devices: () => [MINI],
    work: {
      ask: (_deviceId, channel, args) => {
        sent.push(channel);
        return host.answer(channel, args);
      },
      onWorkDevice: () => () => {},
      inReach: () => reach.inReach,
      // As `WorkDevices` keeps it: a computer's version goes when its last connection closes.
      version: () => (reach.inReach ? version : undefined),
    },
    emit: () => {},
    broadcastEvent: () => {},
  });
  const there = signIns;
  closes.push(async () => {
    there.dispose();
    await host.close();
  });
  await there.refresh(MINI.id);
  // The home's Models board over this computer's rows alone, as
  // `startHomeRouting` composes it; the home has no account of its own.
  const slots = new ModelSlots({
    settings: new SettingsStore(openInMemoryDatabase()),
    accounts: () => computerBoardModels(there.view(), []),
    quotaModels: () => undefined,
  });
  // The model news over every computer's last report, as `homeAccountUpkeep` runs it.
  const modelNews = () => {
    const said = there.lastSaid(MINI.id);
    reconcileModelNews({
      vault: { availableModelsByAccount: () => [] },
      served: { reads: () => false, read: () => undefined },
      computers: said ? [{ deviceId: MINI.id, said }] : [],
      slots,
      providerName: () => "Claude",
      note: () => {},
    });
  };
  modelNews();
  const computer = deviceComputer(
    {
      signIns: there,
      reachOf: () => "in-reach",
      versions: { version: () => (reach.inReach ? version : undefined) },
      copies: { copiesOn: () => ({}) as never },
      policies: { of: () => undefined } as never,
      orders: {} as never,
      newModels: async (providerId) => {
        modelNews();
        return slots.newModels(providerId);
      },
      now: Date.now,
    },
    MINI.id,
  );
  const rowIds = () =>
    (there.lastSaid(MINI.id)?.served ?? [])
      .filter((row) => row.accountId === account.id)
      .flatMap((row) => row.models.map((model) => model.id));
  return { accountId: account.id, configDir, client, sent, computer, rowIds, reach };
}

describe("Check for new models on a computer that runs work", () => {
  it("checks its Claude row while a session there uses the account, and lists the model its client gained", async () => {
    const w = await world();
    expect(w.rowIds()).not.toContain("claude-sonnet-5-7");
    w.client.rows = [SONNET_5_7, ...CURRENT];
    const release = await acquireSessionLease(w.configDir);
    const check = await w.computer.signIns.checkModels(w.accountId);
    release();

    expect(check.outcome).toBe("checked");
    expect(w.client.reads).toBe(2);
    expect(w.rowIds()).toContain("claude-sonnet-5-7");
    if (check.outcome !== "checked") return;
    expect(check.list?.client).toBe("claude-code");
    expect(check.list?.clientVersion).toBe(CLAUDE_HAIKU_CATALOG_VERSION);
    expect(check.list?.newModels?.map((model) => model.id)).toEqual(["claude-sonnet-5-7"]);
  });

  it("says to update Infinitary there on a computer whose app predates the check, and sends it nothing", async () => {
    const w = await world({ changes: OLDER });
    await expect(w.computer.signIns.checkModels(w.accountId)).rejects.toThrow(
      m.viewModelCheckUpdateThere({ mac: MINI.name }),
    );
    expect(w.sent).not.toContain("inf:sign-ins:model-check");
    expect(w.client.reads).toBe(1);
  });

  it("answers failed for a computer out of reach, whose version the home no longer knows, and sends it nothing", async () => {
    const w = await world();
    w.reach.inReach = false;
    expect((await w.computer.signIns.checkModels(w.accountId)).outcome).toBe("failed");
    expect(w.sent).not.toContain("inf:sign-ins:model-check");
  });

  it("has nothing to check for a paused account there", async () => {
    const w = await world();
    await w.computer.signIns.set({ kind: "set-enabled", accountId: w.accountId, enabled: false });
    expect((await w.computer.signIns.checkModels(w.accountId)).outcome).toBe("none");
    expect(w.sent).not.toContain("inf:sign-ins:model-check");
  });
});
