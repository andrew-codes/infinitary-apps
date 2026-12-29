import { usedOn } from "@shared/accountUseOn";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import type { QuotaProviderView } from "@shared/quota";
import { describe, expect, it } from "vitest";
import { Flagship, type FlagshipVaultView } from "../orchestrator/flagship";
import type { ModelRuntime } from "../pi/types";
import { openInMemoryDatabase } from "../storage/db";
import { DecisionStore } from "../storage/decisionStore";
import { type AccountCandidate, isExhausted, selectAccount } from "./accountPolicy";
import { type AccountPool, AccountSelector } from "./accountRouter";

// INF-9071 part 1 (approved plan), formal verification rule:
// "For a one-active provider, no account pick, seat binding or automatic move
// ever binds an account other than its active one."
// Each seeded case varies 1..4 Antigravity accounts (enabled, connected,
// withheld, quota readings, spent/credits, held cut-offs, Use on), the active
// pin (including none), the persisted firstmate-account setting (including a
// non-active account), the task's project, crew bands, and flagship protection.

const SEED = 0x9071;
const CASES = Number(process.env.ONE_ACTIVE_CASES ?? 400);
const NOW = Date.parse("2026-12-05T12:00:00Z");
const HOUR = 3_600_000;
const MODEL = "gemini-3-pro";

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const pick = <T>(next: () => number, items: readonly T[]): T =>
  items[Math.floor(next() * items.length)] as T;

type GeneratedAccount = {
  id: string;
  label: string;
  enabled: boolean;
  connected: boolean | undefined;
  withheld: string | undefined;
  percentRemaining: number | undefined;
  onCredits: boolean;
  heldSpent: boolean;
  useOn: readonly string[] | undefined;
  lastSelectedAt: number | undefined;
};

const WITHHELD_VALUES = [
  undefined,
  undefined,
  undefined,
  "refused",
  "signed_out",
  "client_missing",
] as const;
const USE_ON_VALUES = [undefined, undefined, ["proj-a"], ["proj-b"]] as const;
const PROJECTS = [null, "proj-a", "proj-b"] as const;

function generateAccount(next: () => number, index: number): GeneratedAccount {
  const percentRoll = next();
  const percentRemaining =
    percentRoll < 0.25 ? undefined : percentRoll < 0.55 ? 0 : Math.floor(next() * 100) + 1;
  return {
    id: `acct_ag_${index}`,
    label: `AG-${index}`,
    enabled: next() > 0.2,
    connected: pick(next, [true, true, false, undefined]),
    withheld: pick(next, WITHHELD_VALUES),
    percentRemaining,
    onCredits: percentRemaining === 0 && next() > 0.6,
    heldSpent: next() < 0.2,
    useOn: pick(next, USE_ON_VALUES),
    lastSelectedAt: next() > 0.3 ? NOW - Math.floor(next() * 10_000) : undefined,
  };
}

describe("one-active provider invariant (INF-9071 part 1)", () => {
  it("never binds a non-active account in selectAccount, AccountSelector, or Flagship", async () => {
    const next = random(SEED);
    const db = openInMemoryDatabase();
    const decisions = new DecisionStore(db);
    const baseRuntime = {} as ModelRuntime;

    try {
      for (let c = 0; c < CASES; c++) {
        const count = 1 + Math.floor(next() * 4);
        const accounts = Array.from({ length: count }, (_, i) => generateAccount(next, i));
        const pinIndex = Math.floor(next() * (count + 1));
        const activeId = pinIndex < count ? accounts[pinIndex]?.id : undefined;
        const persistedIndex = Math.floor(next() * (count + 1));
        let persistedFirstmate: string | null =
          persistedIndex < count ? (accounts[persistedIndex]?.id ?? null) : null;
        const project = pick(next, PROJECTS);
        const bands = next() > 0.5;
        const protectId = next() > 0.5 ? pick(next, accounts).id : undefined;
        const tag = `case ${c} (active=${activeId ?? "none"}, persisted=${persistedFirstmate ?? "none"}, project=${project ?? "none"})`;

        // 1. Pure selectAccount check
        const candidates: AccountCandidate[] = accounts.map((a) => ({
          accountId: a.id,
          label: a.label,
          enabled: a.enabled,
          ...(a.connected !== undefined ? { connected: a.connected } : {}),
          ...(a.withheld ? { withheld: a.withheld } : {}),
          ...(a.heldSpent
            ? { effectivePercentRemaining: 0 }
            : a.percentRemaining !== undefined
              ? { effectivePercentRemaining: a.percentRemaining }
              : {}),
          ...(a.onCredits && !a.heldSpent ? { onCredits: true } : {}),
          ...(a.useOn ? { useOn: a.useOn } : {}),
          ...(a.lastSelectedAt !== undefined ? { lastSelectedAt: a.lastSelectedAt } : {}),
        }));
        const direct = selectAccount({
          providerId: ANTIGRAVITY_PROVIDER_ID,
          candidates,
          ...(activeId ? { pinnedAccountId: activeId } : {}),
          ...(protectId ? { protect: { accountId: protectId } } : {}),
          ...(bands ? { bands: true } : {}),
          project,
        });
        if (direct.accountId !== undefined) {
          expect(direct.accountId, tag).toBe(activeId);
        }
        const activeCandidate = candidates.find((row) => row.accountId === activeId);
        const activeBindable =
          activeCandidate !== undefined &&
          activeCandidate.enabled &&
          activeCandidate.connected !== false &&
          activeCandidate.withheld === undefined &&
          usedOn(activeCandidate.useOn, project) &&
          !isExhausted(activeCandidate);
        expect(direct.accountId, tag).toBe(activeBindable ? activeId : undefined);

        // 2. AccountSelector checks (pickForSpawn, crewAccount, runOutTarget, reselectForResume, serving)
        const quotaRows: QuotaProviderView[] = accounts.flatMap((a) =>
          a.percentRemaining === undefined
            ? []
            : [
                {
                  provider: "antigravity",
                  label: "Antigravity",
                  accountId: a.id,
                  accountLabel: a.label,
                  status: "ok",
                  stale: false,
                  measuredAt: NOW - 60_000,
                  windows: [
                    {
                      id: "seven_day",
                      label: "weekly",
                      percentRemaining: a.percentRemaining,
                      resetsAtMs: NOW + 24 * HOUR,
                      windowSeconds: 7 * 24 * 3600,
                    },
                  ],
                  ...(a.onCredits ? { onCredits: true } : {}),
                },
              ],
        );
        const pool: AccountPool = {
          list: (providerId) =>
            providerId && providerId !== ANTIGRAVITY_PROVIDER_ID
              ? []
              : accounts.map((a) => ({
                  id: a.id,
                  providerId: ANTIGRAVITY_PROVIDER_ID,
                  label: a.label,
                  enabled: a.enabled,
                  ...(a.lastSelectedAt !== undefined ? { lastSelectedAt: a.lastSelectedAt } : {}),
                })),
          pinnedAccount: (providerId) =>
            providerId === ANTIGRAVITY_PROVIDER_ID ? activeId : undefined,
          connectedSync: (id) => accounts.find((a) => a.id === id)?.connected,
          withheldReason: (id) => accounts.find((a) => a.id === id)?.withheld,
          markSelected: () => {},
          limitedToSync: (id) => accounts.find((a) => a.id === id)?.useOn,
          heldSpent: (id) => accounts.find((a) => a.id === id)?.heldSpent === true,
        };
        const selector = new AccountSelector({
          pool,
          quota: {
            latest: () => ({
              generatedAt: new Date(NOW).toISOString(),
              fetchedAt: NOW,
              providers: quotaRows,
            }),
          },
          flagshipAccountId: () => persistedFirstmate,
          decisions,
          now: () => NOW,
          projectOf: () => project,
        });

        const spawnPick = await selector.pickForSpawn(`task-${c}`, ANTIGRAVITY_PROVIDER_ID, {
          model: MODEL,
        });
        if (spawnPick.accountId !== undefined) {
          expect(spawnPick.accountId, tag).toBe(activeId);
        }

        const crew = selector.crewAccount(ANTIGRAVITY_PROVIDER_ID, MODEL, undefined, `task-${c}`);
        if (crew !== undefined) {
          expect(crew, tag).toBe(activeId);
        }
        // When active is enabled, connected !== false, not withheld, and allowed for project,
        // crewAccount answers it even when spent (0% or heldSpent).
        const activeAcct = accounts.find((a) => a.id === activeId);
        const activeExpectedForCrew =
          activeAcct !== undefined &&
          activeAcct.enabled &&
          activeAcct.connected !== false &&
          activeAcct.withheld === undefined &&
          usedOn(activeAcct.useOn, project);
        expect(crew, tag).toBe(activeExpectedForCrew ? activeId : undefined);

        // Record a routing row so reselectForResume actually reaches pickForSpawn
        // when handed a non-active account rather than exiting early on no routed provider.
        decisions.recordRouting({
          taskId: `task-${c}`,
          rule: "default",
          reasons: ["property-test"],
          provider: ANTIGRAVITY_PROVIDER_ID,
          model: MODEL,
          bucket: "medium",
          served: "medium",
        });

        for (const a of accounts) {
          expect(
            selector.runOutTarget(ANTIGRAVITY_PROVIDER_ID, a.id, MODEL, project),
            tag,
          ).toBeUndefined();
          if (a.id !== activeId) {
            expect(selector.serving(a.id), tag).toBe(false);
            expect(
              selector.servesNow(a.id, { provider: ANTIGRAVITY_PROVIDER_ID, id: MODEL }, project),
              tag,
            ).toBe(false);
          }
          const resumed = await selector.reselectForResume(`task-${c}`, a.id, {
            provider: ANTIGRAVITY_PROVIDER_ID,
            id: MODEL,
          });
          if (resumed.accountId !== undefined) {
            expect(resumed.accountId, tag).toBe(activeId);
          }
        }

        // 3. Flagship seat binding & sibling checks
        const vault: FlagshipVaultView = {
          list: (providerId) =>
            providerId && providerId !== ANTIGRAVITY_PROVIDER_ID
              ? []
              : accounts.map((a) => ({
                  id: a.id,
                  providerId: ANTIGRAVITY_PROVIDER_ID,
                  label: a.label,
                  enabled: a.enabled,
                })),
          get: (id) => {
            const a = accounts.find((row) => row.id === id);
            return a
              ? {
                  id: a.id,
                  providerId: ANTIGRAVITY_PROVIDER_ID,
                  label: a.label,
                  enabled: a.enabled,
                }
              : undefined;
          },
          pinnedAccount: (providerId) =>
            providerId === ANTIGRAVITY_PROVIDER_ID ? activeId : undefined,
          connectedSync: (id) => accounts.find((a) => a.id === id)?.connected,
          servesSync: (id) => {
            const a = accounts.find((row) => row.id === id);
            if (!a) return false;
            if (a.connected === false || a.withheld) return false;
            return a.connected;
          },
          withheldReason: (id) => accounts.find((a) => a.id === id)?.withheld,
          withheldDetail: () => undefined,
          limitedToSync: (id) => accounts.find((a) => a.id === id)?.useOn,
          cutOff: (id) => {
            const a = accounts.find((row) => row.id === id);
            if (!a) return undefined;
            if (a.withheld === "refused") return { class: "refused" };
            if (a.withheld === "signed_out") return { class: "signed_out" };
            if (a.heldSpent) return { class: "no_headroom", resetsAt: NOW + HOUR };
            return undefined;
          },
          tryAgain: () => false,
          runtimeFor: async () => baseRuntime,
          binding: () => ({ via: "antigravity-login" }),
        };
        const flagship = new Flagship({
          vault,
          settings: {
            getFirstmateAccount: () => persistedFirstmate,
            setFirstmateAccount: (id) => {
              persistedFirstmate = id;
            },
            getFirstmateModel: () => ({ provider: ANTIGRAVITY_PROVIDER_ID, id: MODEL }),
          },
          quota: {
            latest: () => ({
              generatedAt: new Date(NOW).toISOString(),
              fetchedAt: NOW,
              providers: quotaRows,
            }),
          },
          baseRuntime,
        });

        const derived = flagship.deriveForProvider(ANTIGRAVITY_PROVIDER_ID);
        if (derived !== undefined) {
          expect(derived, tag).toBe(activeId);
        }
        const resolved = flagship.resolveAccountId(ANTIGRAVITY_PROVIDER_ID);
        if (resolved !== undefined) {
          expect(resolved, tag).toBe(activeId);
        }
        if (persistedFirstmate !== null) {
          expect(persistedFirstmate, tag).toBe(activeId);
        }
        for (const a of accounts) {
          expect(flagship.sibling(a.id), tag).toBeUndefined();
          expect(flagship.sibling(a.id, "measured"), tag).toBeUndefined();
          if (a.id !== activeId) {
            expect(flagship.isEligible(a.id), tag).toBe(false);
          }
        }
      }
    } finally {
      db.close();
    }
  });
});
