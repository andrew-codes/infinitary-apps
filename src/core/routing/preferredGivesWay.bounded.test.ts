import type { QuotaSnapshotView } from "@shared/quota";
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { SettingsStore } from "../storage/settingsStore";
import { type AccountPool, AccountSelector } from "./accountRouter";
import { PlacedWorkScores } from "./placedWork";

/**
 * #921's approved plan, as one rule: for crew work, a preferred account in
 * the near-floor band (10% or less left) gives way exactly when another crew
 * account of the provider that can serve the work, never the first mate's, is
 * in the room or conserve band; otherwise it wins while it serves, as before.
 * An account with more than 10% whose score cannot be measured is in neither
 * band. Decision-model picks and a provider with one active account keep the
 * preferred account.
 *
 * A bounded check on the real selector (`AccountSelector`), over readings as
 * the sensor writes them and the app's own placed-work scores, with no work
 * placed: every combination of three accounts in the ten states below, with
 * no first mate's account or any of the three, on a provider that spreads
 * work and one with a single active account.
 */

const NOW = Date.parse("2026-12-03T12:00:00Z");
const HOUR = 3_600_000;
const ACCOUNTS = ["a", "b", "c"] as const;
const PREFERRED = "a";
const SPREAD = { provider: "anthropic-claude", row: "claude", model: "claude-opus-5-5" };
const ONE_ACTIVE = { provider: "google-antigravity", row: "antigravity", model: "gemini-3.1-pro" };

type State = {
  name: string;
  percent?: number;
  /** Hours to the five-hour window's reset: few leaves room, many has it run out first. */
  resetsIn?: number;
  heldSpent?: true;
  signedOut?: true;
  /** Whether it can take work at all, and whether it is in the room or conserve band: typed from the plan. */
  serves: boolean;
  healthy: boolean;
};
const STATES: readonly State[] = [
  { name: "0%", percent: 0, resetsIn: 1, serves: false, healthy: false },
  { name: "1%", percent: 1, resetsIn: 1, serves: true, healthy: false },
  { name: "10%", percent: 10, resetsIn: 1, serves: true, healthy: false },
  { name: "11%, runs out", percent: 11, resetsIn: 4, serves: true, healthy: true },
  { name: "11%, lasts", percent: 11, resetsIn: 0.25, serves: true, healthy: true },
  { name: "94%", percent: 94, resetsIn: 1, serves: true, healthy: true },
  { name: "94%, resetting now", percent: 94, resetsIn: 0, serves: true, healthy: false },
  { name: "no reading", serves: true, healthy: false },
  {
    name: "94% but held as spent",
    percent: 94,
    resetsIn: 1,
    heldSpent: true,
    serves: false,
    healthy: false,
  },
  {
    name: "94% but signed out",
    percent: 94,
    resetsIn: 1,
    signedOut: true,
    serves: false,
    healthy: false,
  },
];
const NEARLY_SPENT = ["1%", "10%"];

type Case = Record<(typeof ACCOUNTS)[number], State>;

const database = freshDatabase();
const placedWork = new PlacedWorkScores(database, new SettingsStore(database));

function selectorOver(c: Case, on: typeof SPREAD, flagship: string | null, bands: Set<string>) {
  const snapshot: QuotaSnapshotView = {
    generatedAt: new Date(NOW).toISOString(),
    fetchedAt: NOW,
    providers: ACCOUNTS.flatMap((id) => {
      const { percent, resetsIn = 1 } = c[id];
      return percent === undefined
        ? []
        : [
            {
              provider: on.row,
              label: on.row,
              accountId: id,
              status: "ok" as const,
              stale: false,
              windows: [
                {
                  id: "five_hour",
                  label: "session",
                  percentRemaining: percent,
                  resetsAtMs: NOW + resetsIn * HOUR,
                  windowSeconds: 5 * 3600,
                },
              ],
            },
          ];
    }),
  };
  const pool: AccountPool = {
    list: () => ACCOUNTS.map((id) => ({ id, providerId: on.provider, label: id, enabled: true })),
    pinnedAccount: () => PREFERRED,
    connectedSync: (id) => !c[id as "a"].signedOut,
    withheldReason: () => undefined,
    markSelected: () => {},
    heldSpent: (id) => c[id as "a"].heldSpent === true,
  };
  const switches: boolean[] = [];
  const selector = new AccountSelector({
    pool,
    placedWork,
    onCrewPick: (pick) => switches.push(pick.passedOver !== undefined),
    quota: { latest: () => snapshot },
    flagshipAccountId: () => flagship,
    now: () => NOW,
    decisions: {
      recordAccount: (input) => {
        if (input.facts?.kind === "account-candidates")
          for (const fact of input.facts.candidates) if (fact.band) bands.add(fact.band);
        return 0;
      },
      latestRouting: () => undefined,
    },
  });
  return { selector, switches };
}

describe("a nearly spent preferred account, across every bounded case", () => {
  it("gives way to a crew account with more, and otherwise wins while it serves", async () => {
    const bands = new Set<string>();
    let checked = 0;
    let gaveWay = 0;
    for (const a of STATES)
      for (const b of STATES)
        for (const third of STATES)
          for (const flagship of [null, ...ACCOUNTS]) {
            const c: Case = { a, b, c: third };
            const context = `${ACCOUNTS.map((id) => `${id}:${c[id].name}`).join(" ")} firstmate:${flagship}`;
            const healthier = (["b", "c"] as const).filter(
              (id) => c[id].healthy && id !== flagship,
            );
            const { selector: spread, switches } = selectorOver(c, SPREAD, flagship, bands);
            const crew = { model: SPREAD.model };
            const start = await spread.pickForSpawn("task", SPREAD.provider, crew);
            start.record();
            start.selected();
            // The router ranks the provider on this answer, so it must be the start's own.
            const ranked = spread.crewAccount(SPREAD.provider, SPREAD.model);
            if (start.accountId) expect(ranked, `ranked ${context}`).toBe(start.accountId);
            const givesWay = NEARLY_SPENT.includes(a.name) && healthier.length > 0;
            // Activity's line rests on this: a switch is reported exactly when one happens.
            expect(switches, `switch ${context}`).toEqual(start.accountId ? [givesWay] : []);
            if (givesWay) {
              gaveWay += 1;
              expect(healthier, `crew ${context}`).toContain(start.accountId);
            } else if (a.serves) expect(start.accountId, `crew ${context}`).toBe(PREFERRED);
            else expect(start.accountId, `crew ${context}`).not.toBe(PREFERRED);

            const decision = (await spread.pickForSpawn("task", SPREAD.provider)).accountId;
            if (a.serves) expect(decision, `decision ${context}`).toBe(PREFERRED);

            const { selector: single } = selectorOver(c, ONE_ACTIVE, flagship, bands);
            const active = await single.pickForSpawn("task", ONE_ACTIVE.provider, {
              model: ONE_ACTIVE.model,
            });
            expect(active.accountId, `one active ${context}`).toBe(
              a.serves ? PREFERRED : undefined,
            );
            checked += 1;
          }
    expect(checked).toBe(10 ** 3 * 4);
    // By hand: 2 nearly spent states, each with 51 pairs of others holding a healthy one while the
    // first mate's is neither (none or the preferred), and 30 while it is one of the two.
    expect(gaveWay).toBe(2 * (2 * 51 + 2 * 30));
    // The states reach both bands the preferred account gives way to.
    expect([...bands]).toEqual(expect.arrayContaining(["room", "conserve", "near_floor"]));
  }, 60_000);
});
