import type { QuotaProviderView, QuotaSnapshotView } from "@shared/quota";
import { describe, expect, it, vi } from "vitest";
import {
  seedAccountAuth,
  seedAccountRegistry,
  seedAccountStore,
} from "../../../tests/e2e/accountFixtures";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { absentKeychain } from "../host";
import { appPathsFor } from "../paths";
import { AccountVault } from "../pi/accountVault";
import { buildModelsCatalog, markCredits } from "../quota/catalog";
import { PushedQuotaStore } from "../quota/pushedQuota";
import { route } from "../routing/routingEngine";
import { type AppDatabase, openInMemoryDatabase } from "../storage/db";
import { type OwnAllowance, ownAllowance } from "./ownAccounts";

/**
 * Formal verification (bounded check, from the approved plan for OpenCode
 * Go's credits):
 * Rule: "With the switch off, or while a refusal is held, no new work goes
 * to an OpenCode Go account whose allowance is spent." A refusal is held
 * until the captain turns the switch on again, presses Recheck with it on, a
 * reading shows allowance left, or the spent allowance resets.
 *
 * Every order of up to three events, from an account with the switch off and
 * from one refused with the switch on, runs through the real store, sensor,
 * overlay and router; only OpenCode's answers and the clock are stand-ins.
 */

const GO = "acct_go";
const START = Date.parse("2026-12-24T18:00:00Z");
const HOUR = 3_600_000;
const WEEKLY_RESET = START + 48 * HOUR;
const MONTHLY_RESET = START + 480 * HOUR;

const EVENTS = [
  "switch on",
  "switch off",
  "refused: Use balance off",
  "refused: balance spent",
  "reads weekly spent",
  "reads weekly and monthly spent",
  "reads allowance left",
  "recheck",
  "restart",
  "weekly reset passes",
] as const;
type Event = (typeof EVENTS)[number];

const MODELS = [{ provider: "opencode-go", id: "kimi-k3", name: "Kimi K3" }];

/** OpenCode's documented usage answer (opencode.ai/docs/go, "Usage") with these meters spent. */
function usage(spent: { weekly: boolean; monthly: boolean }) {
  const meter = (full: boolean, used: number, resetsAt: number) => ({
    status: full ? "rate-limited" : "ok",
    percent: full ? 100 : used,
    resetsAt: new Date(resetsAt).toISOString(),
  });
  return {
    usage: {
      weekly: meter(spent.weekly, 50, WEEKLY_RESET),
      monthly: meter(spent.monthly, 40, MONTHLY_RESET),
    },
  };
}

/** What the rule says of the account, kept beside the app from the events alone. */
class Expected {
  on = false;
  weekly = true;
  monthly = false;
  refusedUntil: number | undefined;
  /** A reading has shown the allowance spent since the refusal, or as it came. */
  seenSpent = false;

  spent(at: number): boolean {
    return (this.weekly && at < WEEKLY_RESET) || (this.monthly && at < MONTHLY_RESET);
  }

  apply(event: Event, at: number): void {
    switch (event) {
      case "switch on":
        this.on = true;
        this.refusedUntil = undefined;
        return;
      case "switch off":
        this.on = false;
        return;
      case "recheck":
        if (this.on) this.refusedUntil = undefined;
        return;
      case "refused: Use balance off":
      case "refused: balance spent":
        // With no meter read as spent the reading lags the refusal, which is
        // then held to the fullest meter, the weekly one.
        this.refusedUntil = this.monthly && at < MONTHLY_RESET ? MONTHLY_RESET : WEEKLY_RESET;
        this.seenSpent = this.spent(at);
        return;
      case "reads allowance left":
        this.weekly = false;
        this.monthly = false;
        // The same reading the refusal came against says nothing new.
        if (this.seenSpent) this.refusedUntil = undefined;
        return;
      case "reads weekly spent":
      case "reads weekly and monthly spent":
        this.weekly = at < WEEKLY_RESET;
        this.monthly = event === "reads weekly and monthly spent";
        this.seenSpent ||= this.spent(at);
        if (this.held(at) && this.monthly) this.refusedUntil = MONTHLY_RESET;
        return;
      default:
    }
  }

  held(at: number): boolean {
    return this.refusedUntil !== undefined && at < this.refusedUntil;
  }
}

/** One computer: its account store, its sensor and the saved reading, over a disk that outlives a restart. */
class Computer {
  at = START;
  private vault!: AccountVault;
  private allowance!: OwnAllowance;
  private pushed!: PushedQuotaStore;
  private read!: (spent: { weekly: boolean; monthly: boolean }) => Promise<void>;
  private latest: QuotaSnapshotView | undefined;
  private meters = { weekly: true, monthly: false };

  constructor(
    private readonly dir: string,
    private readonly db: AppDatabase,
  ) {
    this.start();
  }

  start(): void {
    const now = () => this.at;
    this.vault = AccountVault.create(appPathsFor(this.dir), { now });
    vi.spyOn(this.vault, "resolveForQuota").mockResolvedValue({
      apiKey: "sk-go",
      usingOAuth: false,
    });
    // A cut-off also has the key's health read again, on a model runtime this rule never uses.
    vi.spyOn(this.vault, "health").mockRejectedValue(new Error("Not read here."));
    this.pushed = new PushedQuotaStore(this.db);
    this.allowance = ownAllowance(
      {
        vault: this.vault,
        served: { retryDeferred: async () => {} } as never,
        readAccount: async () => {},
      },
      {
        access: async () => undefined,
        keychain: absentKeychain,
        mayAsk: false,
        configDir: () => "",
      },
      now,
    );
    const words = this.allowance.pushedWords(this.pushed);
    let answer = usage(this.meters);
    const sensor = this.allowance.sensor({
      http: async () => ({ status: 200, json: answer }),
      refusalEnded: words.refusalEnded,
    });
    this.read = async (spent) => {
      this.meters = spent;
      answer = usage(spent);
      this.latest = (await sensor("test")).snapshot;
    };
  }

  /** The row as work is routed by it: the saved reading with what the store holds laid over it. */
  private rows(): QuotaProviderView[] {
    const words = this.allowance.pushedWords(this.pushed);
    return (this.latest?.providers ?? []).map((row) => words.overlay(row, this.at));
  }

  async apply(event: Event): Promise<void> {
    this.at += 5 * 60_000;
    switch (event) {
      case "switch on":
      case "switch off":
        this.allowance.setKeepGoingOnCredits(GO, event === "switch on", this.latest);
        return;
      case "refused: Use balance off":
      case "refused: balance spent":
        this.allowance.noteCutOff(
          GO,
          {
            class: "no_headroom",
            creditsState: event === "refused: balance spent" ? "spent" : "off",
          },
          this.latest,
          this.allowance.pushedWords(this.pushed).refusal(() => {}),
        );
        return;
      case "reads weekly spent":
        return this.read({ weekly: this.at < WEEKLY_RESET, monthly: false });
      case "reads weekly and monthly spent":
        return this.read({ weekly: this.at < WEEKLY_RESET, monthly: true });
      case "reads allowance left":
        return this.read({ weekly: false, monthly: false });
      case "recheck":
        this.allowance.recheckCredits();
        return this.read(this.meters);
      case "restart":
        this.start();
        return;
      case "weekly reset passes":
        this.at = Math.max(this.at, WEEKLY_RESET + 1);
    }
  }

  /** Whether the router gives this account new work now. */
  serves(): boolean {
    const rows = this.rows();
    const stamp = new Date(this.at).toISOString();
    const catalog = markCredits(buildModelsCatalog(MODELS, rows, stamp, this.at), rows).models;
    const decision = route({
      catalog,
      available: MODELS,
      slotted: [{ provider: "opencode-go", id: "kimi-k3", slot: "high" }],
      pins: [],
      bucket: "high",
    });
    return decision.choice !== undefined && decision.choice !== null;
  }
}

function seed(dir: string): void {
  seedAccountStore(dir, "opencode-go", GO);
  seedAccountAuth(dir, "opencode-go", GO, { "opencode-go": { type: "api_key", key: "sk-go" } });
  seedAccountRegistry(dir, [
    {
      id: GO,
      providerId: "opencode-go",
      kind: "api_key",
      label: "Go",
      enabled: true,
      createdAt: START,
    },
  ]);
}

function* orders(length: number): Generator<Event[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const rest of orders(length - 1)) for (const event of EVENTS) yield [...rest, event];
}

/** The order in words when new work goes against the rule after it, else undefined. */
async function wrongAfter(
  order: Event[],
  dir: string,
  db: AppDatabase,
): Promise<string | undefined> {
  seed(dir);
  new PushedQuotaStore(db).forget(GO);
  const computer = new Computer(dir, db);
  await computer.apply("reads weekly spent");
  const expected = new Expected();
  for (const event of order) {
    await computer.apply(event);
    expected.apply(event, computer.at);
  }
  if (!expected.spent(computer.at)) return undefined;
  const serves = computer.serves();
  if (serves === (expected.on && !expected.held(computer.at))) return undefined;
  return `${order.join(", ") || "nothing"}: ${serves ? "takes work" : "takes none"}`;
}

describe("new work on a spent OpenCode Go account", () => {
  it("goes only with the switch on and no refusal held, in every order of up to three events from either start", async () => {
    const dir = scratchDir("opencode-go-credits-");
    const db = openInMemoryDatabase();
    let cases = 0;
    const wrong: string[] = [];
    // A hold that outlives its first reset shows only four events in, two past the refusal.
    for (const start of [[], ["switch on", "refused: Use balance off"]] satisfies Event[][])
      for (const length of [0, 1, 2, 3])
        for (const order of orders(length)) {
          const said = await wrongAfter([...start, ...order], dir, db);
          if (said) wrong.push(said);
          cases += 1;
        }
    expect(wrong).toEqual([]);
    expect(cases).toBe(2 * (1 + 10 + 100 + 1000));
  }, 120_000);
});
