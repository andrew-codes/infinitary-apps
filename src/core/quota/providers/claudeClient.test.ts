import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { expect, it } from "vitest";
import { seedAccountRegistry, seedAccountStore } from "../../../../tests/e2e/accountFixtures";
import {
  claudeDefaultStore,
  claudeHomeWithCredential,
  rewrittenClaudeHome,
} from "../../../../tests/e2e/mockClaudeClient";
import { scratchDir } from "../../../../tests/helpers/scratchDirs";
import { ownAllowance } from "../../accounts/ownAccounts";
import { asAView } from "../../askedFromAView";
import { ClaudeAuthBackend } from "../../claude/claudeAuth";
import { readClaudeStore } from "../../claude/claudeQuota";
import { acquireSessionLease } from "../../claude/claudeStoreLease";
import { askClaudeUsage, CLAUDE_USAGE_READ } from "../../claude/claudeUsageRead";
import type { HostKeychain } from "../../host";
import { createAccountStore } from "../../models/accountStore";
import { createQuotaFetcher } from "../fetchQuota";
import { readClientAllowance, usesClientMeter } from "./claudeClient";

const record = JSON.parse(
  readFileSync(
    join(__dirname, "../../../../tests/fixtures/quota-credits/claude-usage.json"),
    "utf8",
  ),
);

// docs/quota.md: the installed client's idle read serves the remote meter without competing with a session.
it("reads the account’s client windows only while the store is free", async () => {
  const model = record.limits.find((row: { kind: string }) => row.kind === "weekly_scoped");
  const dir = scratchDir("client-allowance-");
  const reads: (string | undefined)[] = [];
  const fetch = createQuotaFetcher({
    now: () => Date.parse("2026-11-16T12:00:00Z"),
    auth: {
      accounts: () => [
        {
          accountId: "claude",
          accountLabel: "Work",
          quotaId: "claude",
          piId: "anthropic-claude",
          providerLabel: "Claude",
        },
      ],
      resolve: async () => ({
        usingOAuth: true,
        clientUsage: (now) =>
          readClientAllowance(dir, now, (options) =>
            askClaudeUsage({
              ...options,
              cwd: dir,
              env: { HOME: dir },
              network: async () => ({}),
              factory: ({ options }) => ({
                [CLAUDE_USAGE_READ]: async () => {
                  reads.push(options.env?.CLAUDE_CONFIG_DIR);
                  return {
                    session: {
                      total_cost_usd: 0,
                      total_api_duration_ms: 0,
                      total_duration_ms: 0,
                      total_lines_added: 0,
                      total_lines_removed: 0,
                      model_usage: {},
                    },
                    subscription_type: "max",
                    rate_limits_available: true,
                    behaviors: null,
                    rate_limits: {
                      seven_day: record.seven_day,
                      model_scoped: [
                        {
                          display_name: model.scope.model.display_name,
                          utilization: model.percent,
                          resets_at: model.resets_at,
                        },
                      ],
                    },
                  };
                },
                close: () => {},
              }),
            }),
          ),
      }),
    },
    http: async () => {
      throw new Error("The client owns this request");
    },
    models: () => [],
  });
  const read = async () => (await fetch("demand")).snapshot.providers[0];
  const release = await acquireSessionLease(dir);
  try {
    expect(await read()).toMatchObject({ status: "unavailable", windows: [] });
  } finally {
    release();
  }
  expect(await read()).toMatchObject({
    status: "ok",
    plan: "max",
    windows: [
      { id: "model:fable", percentRemaining: 34 },
      { id: "seven_day", percentRemaining: 39 },
    ],
  });
  expect(reads).toEqual([dir]);
});

// docs/quota.md: only the attended Mac's own window may ask macOS about the allowance.
it("offers the client fallback only for remote or unattended Mac reads", () => {
  for (const platform of ["darwin", "linux", "win32"] as const)
    for (const present of [true, false, undefined]) {
      const read = () =>
        usesClientMeter(present === undefined ? undefined : () => present, platform);
      expect(read()).toBe(platform === "darwin" && present !== true);
      expect(asAView(read, { view: "studio" })).toBe(platform === "darwin");
    }
});

async function accountMeter(
  source: "keychain" | "file",
  state: "held" | "cold" | "changed",
  remote: boolean,
) {
  const home = scratchDir("held-meter-");
  const dir = claudeDefaultStore(home);
  const id = "acct_claude_personal";
  seedAccountStore(home, CLAUDE_PROVIDER_ID, id);
  seedAccountRegistry(home, [
    {
      id,
      providerId: CLAUDE_PROVIDER_ID,
      kind: "subscription_oauth",
      label: "Personal",
      enabled: true,
      createdAt: 1,
    },
  ]);
  let changed = false;
  const calls: string[] = [];
  const keychain: HostKeychain = {
    findGenericPassword: async () =>
      source === "file"
        ? { kind: "absent" }
        : { kind: "found", modifiedAt: changed ? "20261116120100Z" : "20261116120000Z" },
    readGenericPassword: async (query) => {
      calls.push(query.interactive ? "prompt" : "value");
      return {
        kind: "value",
        value: JSON.stringify({
          claudeAiOauth: { accessToken: changed ? "second-token" : "first-token" },
        }),
      };
    },
  };
  if (source === "file") claudeHomeWithCredential("first-token", Date.parse("2100-01-01"))(home);
  if (state !== "cold") {
    expect((await readClaudeStore(dir, { keychain })).state).toBe("present");
    calls.length = 0;
  }
  if (state === "changed") {
    changed = true;
    if (source === "file") rewrittenClaudeHome(home);
  }
  const configDir = () => dir;
  const store = createAccountStore(
    { accountsDir: join(home, "accounts") },
    {
      backends: [new ClaudeAuthBackend({ configDir, keychain, available: () => true })],
      claudeConfigDir: configDir,
      packaged: false,
      rail: "home",
    },
  );
  // Isolate the two reasons not to prompt: a paired window while someone is
  // at the Mac, or the first mate's own request while nobody is there.
  const atHome = () => remote;
  const allowance = ownAllowance(store, {
    access: async () => undefined,
    configDir,
    keychain,
    mayAsk: true,
    clientUsage: (folder) =>
      usesClientMeter(atHome, "darwin")
        ? (now) =>
            readClientAllowance(folder, now, async () => {
              calls.push("client");
              return { planWindows: true, limits: { seven_day: record.seven_day } };
            })
        : undefined,
  });
  const refresh = allowance.sensor({
    http: async (_url, request) => {
      calls.push(request.headers?.Authorization === "Bearer first-token" ? "held" : "wrong login");
      return { status: 200, json: record };
    },
  });
  return { dir, calls, refresh };
}

// docs/quota.md: a remote Retry has no more permission than an unattended tick.
// The held login needs no exclusive store access, unlike the client's fallback.
it("uses only a still-current held login before the idle client, even during a session", async () => {
  for (const source of ["keychain", "file"] as const)
    for (const state of ["held", "cold", "changed"] as const)
      for (const remote of [true, false])
        for (const busy of [true, false])
          for (const reason of ["demand", "interval"]) {
            // A changed stamp invalidates the held value, so each case needs its own store.
            const { dir, calls, refresh } = await accountMeter(source, state, remote);
            const release = busy ? await acquireSessionLease(dir) : undefined;
            try {
              const result = await (remote
                ? asAView(() => refresh(reason), { view: "studio" })
                : refresh(reason));
              const row = result.snapshot.providers[0];
              const expected = state === "held" ? ["held"] : busy ? [] : ["client"];
              const label = JSON.stringify({ source, state, busy, remote, reason });
              expect(calls, label).toEqual(expected);
              expect(row?.status, label).toBe(expected.length ? "ok" : "unavailable");
              expect(row?.windows.find((w) => w.id === "seven_day")?.percentRemaining, label).toBe(
                expected.length ? 39 : undefined,
              );
            } finally {
              release?.();
            }
          }
});
