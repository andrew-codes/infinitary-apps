import type { AccountView } from "@shared/accounts";
import type { Said } from "@shared/i18n/said";
import type { QuotaWindowView } from "@shared/quota";
import type { ComputerSignIns } from "@shared/signIns";
import { beforeEach, describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { AccountSelectors, SelectionMarks } from "../computers/accountChoice";
import { DecisionStore } from "../storage/decisionStore";
import { SettingsStore } from "../storage/settingsStore";
import { PreferredSwitches } from "./preferredSwitches";

/**
 * #921's approved plan: Activity names the nearly spent preferred account
 * crew work passes over, and its replacement, once when the switch starts,
 * not per task. The picks are the real selector's, on the home and on a
 * computer that runs work, and the record is the saved settings'.
 */

const NOW = Date.parse("2026-12-03T12:00:00Z");
const DAY = 86_400_000;
const PROVIDER = "anthropic-claude";
const OPUS = "claude-opus-5-5";
const SONNET = "claude-sonnet-5-5";
const MINI = "mac-mini";

const account = (id: string, pinned: boolean): AccountView => ({
  id,
  providerId: PROVIDER,
  kind: "subscription_oauth",
  label: `${id}@example.com`,
  enabled: true,
  connected: true,
  pinned,
  createdAt: 1,
  claudeLogin: "own-folder",
});

const weekly = (id: string, percentRemaining: number): QuotaWindowView => ({
  id,
  label: "weekly",
  percentRemaining,
  resetsAtMs: NOW + 3 * DAY,
  windowSeconds: 7 * 86_400,
});

/** An account's weekly allowance, and its weekly limit on Opus alone when it has one. */
type Left = { all: number; opus?: number };

let preferred: string;
let left: Record<string, Left>;
let database: ReturnType<typeof freshDatabase>;
let lines: Said[];

const signIns = (): ComputerSignIns => {
  const accounts = Object.keys(left).map((id) => account(id, id === preferred));
  return {
    providers: [],
    accounts,
    quota: {
      generatedAt: new Date(NOW).toISOString(),
      fetchedAt: NOW,
      providers: Object.entries(left).map(([accountId, { all, opus }]) => ({
        provider: "claude",
        label: "Claude",
        accountId,
        status: "ok" as const,
        stale: false,
        windows: [
          weekly("seven_day", all),
          ...(opus === undefined ? [] : [weekly("seven_day_opus", opus)]),
        ],
      })),
    },
    served: accounts.map(({ id }) => ({
      accountId: id,
      models: [OPUS, SONNET].map((model) => ({ provider: PROVIDER, id: model })),
    })),
  };
};

/** The app as it starts over the saved database: what it returns starts crew work somewhere. */
function appStarts() {
  const switches = new PreferredSwitches({
    settings: new SettingsStore(database),
    computerName: (deviceId) => (deviceId === MINI ? "Mac mini" : undefined),
    say: (line) => lines.push(line),
  });
  const selectors = new AccountSelectors({
    home: signIns,
    said: signIns,
    projectOf: () => null,
    decisions: new DecisionStore(database),
    marks: new SelectionMarks(() => NOW),
    onCrewPick: (deviceId, pick) => switches.heard(deviceId, pick),
    now: () => NOW,
  });
  return (model = OPUS, deviceId: string | null = null) =>
    selectors.at(deviceId).selectForSpawn("task", PROVIDER, { model });
}

const onHome = (from: string, to: string): Said => ({
  m: "crewmatePreferredPassedOver",
  a: { from: `${from}@example.com`, to: `${to}@example.com`, provider: "Claude", floor: "10" },
});

beforeEach(() => {
  database = freshDatabase();
  lines = [];
  preferred = "work";
  left = { work: { all: 5 }, home: { all: 94 } };
});

describe("saying that crew work passes over a nearly spent preferred account", () => {
  it("says it once as the switch starts, not per task nor after a restart", async () => {
    const start = appStarts();
    expect(await start()).toBe("home");
    expect(await start()).toBe("home");
    expect(await appStarts()()).toBe("home");
    expect(lines).toEqual([onHome("work", "home")]);
  });

  it("says it again when the account runs low again after its reset", async () => {
    const start = appStarts();
    await start();
    left.work = { all: 100 };
    expect(await start()).toBe("work");
    left.work = { all: 4 };
    await start();
    expect(lines).toEqual([onHome("work", "home"), onHome("work", "home")]);
  });

  it("stays one switch while the account goes from nearly spent to spent and back", async () => {
    const start = appStarts();
    await start();
    left.work = { all: 0 };
    await start();
    left.work = { all: 1 };
    await start();
    expect(lines).toHaveLength(1);
  });

  it("says it for another account once that one is preferred and nearly spent", async () => {
    const start = appStarts();
    await start();
    preferred = "home";
    left = { work: { all: 80 }, home: { all: 3 } };
    expect(await start()).toBe("work");
    expect(lines).toEqual([onHome("work", "home"), onHome("home", "work")]);
  });

  it("is not repeated by work on a model that still has room on the preferred account", async () => {
    left.work = { all: 60, opus: 5 };
    const start = appStarts();
    expect(await start(OPUS)).toBe("home");
    expect(await start(SONNET)).toBe("work");
    expect(await start(OPUS)).toBe("home");
    expect(lines).toHaveLength(1);
  });

  it("names the computer when the switch starts on one that runs work, apart from the home's", async () => {
    const start = appStarts();
    await start();
    expect(await start(OPUS, MINI)).toBe("home");
    await start(OPUS, MINI);
    expect(lines).toEqual([
      onHome("work", "home"),
      {
        m: "crewmatePreferredPassedOverThere",
        a: { ...onHome("work", "home").a, computer: "Mac mini" },
      },
    ]);
  });

  it("says nothing while the preferred account serves", async () => {
    left.work = { all: 11 };
    expect(await appStarts()()).toBe("work");
    expect(lines).toEqual([]);
  });
});
