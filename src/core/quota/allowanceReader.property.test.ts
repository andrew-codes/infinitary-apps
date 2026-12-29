import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AllowanceReaderCheck } from "@shared/allowanceReader";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ownAllowance, readerOutcome } from "../accounts/ownAccounts";
import { ClaudeAuthBackend } from "../claude/claudeAuth";
import { claudeAvailableModels } from "../claude/claudeModels";
import { absentKeychain } from "../host";
import { appPathsFor } from "../paths";
import { AccountVault } from "../pi/accountVault";
import { vault as customVault, fixture, input } from "../pi/customApiAccountsFixture";
import { parseAllowanceReading } from "./allowanceReader";
import { startHomeQuota } from "./homeQuota";

// The reader-claude-access part of the approved hub allowance plan names two
// rules for a machine to check (docs/quota.md, "An allowance reader"):
// 1. Unknown is never zero: whatever a reader prints, the row shows a window
//    only with the percent the reader printed for it, and output in any other
//    shape shows no window at all.
// 2. After a 429 on Claude Code access or on a custom connection (its
//    gateway's 429 as its transport translates it), the account is held only on a reading
//    the reader took after the refusal, that read a window at 0% left with
//    its reset ahead, and only until the latest such reset; a reading taken
//    before it, kept or still running, never holds it.
// Each case of rule 1 is a seeded printed output, valid or broken one way;
// each case of rule 2 is a seeded sequence of hub answers, readings, runs
// left running across a refusal, refusals and clock moves, applied to the
// real allowance with the reader stood in, once over a Claude Code access
// account and once over a custom connection saved with its token command
// against a stand-in gateway; the rule is checked after every step. The
// translation from the gateway's 429 to the refusal is
// customAllowanceReader.integration.test.ts's.

const SEED = 0x8894;
const PRINT_CASES = 2_000;
const ORDER_CASES = 150;
const STEPS = 24;
const MINUTE = 60_000;
const START = Date.parse("2026-12-04T09:00:00Z");

/** A small seeded generator (mulberry32), so every run tries the same cases. */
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

const IDS = [
  "five_hour",
  "seven_day",
  "seven_day_opus",
  "seven_day_sonnet",
  "monthly",
  "team_pool",
  "overage_credits",
  "seven_day_x",
  "daily",
] as const;

/** A percent the way a hub would print one: whole, fractional, or at either end. */
function percent(next: () => number): number {
  return pick(next, [0, 0, 100, 1, 99, 50, Math.round(next() * 100), next() * 100]);
}

type Printed = { text: string; valid: boolean; left: Map<string, number> };

/**
 * One printed output and, worked out from how it was made, whether it is a
 * reading and what each window's percent left must read.
 */
function printed(next: () => number): Printed {
  const count = pick(next, [0, 1, 1, 2, 3, 5, 16, 17]);
  const windows: Record<string, unknown>[] = [];
  const left = new Map<string, number>();
  let valid = count <= 16;
  for (let i = 0; i < count; i++) {
    const id = pick(next, IDS);
    const value = percent(next);
    const window: Record<string, unknown> = { id, left_percent: value };
    if (next() < 0.5)
      window.resets_at = new Date(START + Math.floor(next() * 14 * 24 * 60) * MINUTE).toISOString();
    if (next() < 0.3) window.window_seconds = pick(next, [18_000, 604_800, 2_592_000]);
    if (next() < 0.2) window.label = "team pool";
    if (next() < 0.2) window.unknown_field = { nested: true };
    // One way of breaking a window, at times.
    const roll = next();
    if (roll < 0.03) {
      delete window.left_percent;
      valid = false;
    } else if (roll < 0.06) {
      window.left_percent = String(value);
      valid = false;
    } else if (roll < 0.09) {
      window.left_percent = pick(next, [-1, 100.5, 1e9, null, true]);
      valid = false;
    } else if (roll < 0.11) {
      window.resets_at = pick(next, ["next week", 1_800_000_000, ""]);
      valid = false;
    } else if (roll < 0.13) {
      window.window_seconds = pick(next, [0, -5, "604800"]);
      valid = false;
    } else if (roll < 0.15) {
      window.id = pick(next, ["", 7, null]);
      valid = false;
    }
    windows.push(window);
    if (!left.has(id)) left.set(id, value);
  }
  const root: Record<string, unknown> = { windows };
  if (next() < 0.3) root.plan = "Team hub";
  if (next() < 0.2) root.extra = [1, 2, 3];
  let text = JSON.stringify(root);
  const shape = next();
  if (shape < 0.04) {
    text = text.slice(0, Math.floor(text.length / 2));
    valid = false;
  } else if (shape < 0.07) {
    text = JSON.stringify(windows);
    valid = false;
  } else if (shape < 0.1) {
    text = pick(next, ["", "null", "0", '"62"', "usage: 62%", '{"limits":[]}']);
    valid = false;
  } else if (shape < 0.12) {
    root.plan = 42;
    text = JSON.stringify(root);
    valid = false;
  }
  return { text, valid, left };
}

describe("rule 1: an allowance reader's output never shows as an allowance it did not print", () => {
  it(`holds for ${PRINT_CASES} seeded outputs`, () => {
    const next = random(SEED);
    for (let i = 0; i < PRINT_CASES; i++) {
      const out = printed(next);
      const reading = parseAllowanceReading(out.text, START);
      const check: AllowanceReaderCheck = reading
        ? { ok: true, ...reading }
        : { ok: false, reason: "reader_unreadable" };
      const row = readerOutcome({ at: START, check });
      const where = `case ${i}: ${out.text.slice(0, 200)}`;
      if (!out.valid) {
        expect(reading, where).toBeUndefined();
        expect(row.windows, where).toEqual([]);
        expect(row.status, where).toBe("unavailable");
        continue;
      }
      expect(reading, where).toBeDefined();
      // Each id the reader printed is one window, in order, with its own percent.
      expect(
        row.windows.map((window) => window.percentRemaining),
        where,
      ).toEqual([...out.left.values()]);
      expect(row.status, where).toBe(out.left.size === 0 ? "not_measured" : "ok");
    }
  });
});

const ACCOUNT = "acct_claude_hub";
const COMMAND = "hub-allowance --json";

/** The hub's answer at a run: a reading, or a run that gives none. */
type Answer =
  | { kind: "reading"; windows: { id: string; left: number; resetIn?: number }[] }
  | { kind: "none"; reason: "reader_failed" | "reader_timeout" | "reader_unreadable" };

function answerOf(next: () => number): Answer {
  const roll = next();
  if (roll < 0.15)
    return {
      kind: "none",
      reason: pick(next, ["reader_failed", "reader_timeout", "reader_unreadable"] as const),
    };
  const count = pick(next, [0, 1, 1, 2, 3]);
  const windows = Array.from({ length: count }, () => ({
    id: pick(next, IDS),
    left: pick(next, [0, 0, 0, 5, 40, 100]),
    ...(next() < 0.85
      ? {
          resetIn: pick(next, [
            -30 * MINUTE,
            0,
            10 * MINUTE,
            5 * 60 * MINUTE,
            3 * 24 * 60 * MINUTE,
          ]),
        }
      : {}),
  }));
  return { kind: "reading", windows };
}

/** What the reader prints for an answer at `at`, read by the real parser. */
function checkOf(answer: Answer, at: number): AllowanceReaderCheck {
  if (answer.kind === "none") return { ok: false, reason: answer.reason };
  const text = JSON.stringify({
    windows: answer.windows.map((window) => ({
      id: window.id,
      left_percent: window.left,
      ...(window.resetIn !== undefined
        ? { resets_at: new Date(at + window.resetIn).toISOString() }
        : {}),
    })),
  });
  const reading = parseAllowanceReading(text, at);
  if (!reading) throw new Error(`the stand-in printed no reading: ${text}`);
  return { ok: true, ...reading };
}

/**
 * The reset a refusal must hold until, from the rule alone: the latest reset
 * still ahead among windows bounding the whole account that the reader read
 * at 0%, or none. Claude's per-model weeklies (`seven_day_opus`,
 * `seven_day_sonnet`) bound only their model and never hold the account; an
 * id it does not know, `overage_*` included, bounds the whole account; an id
 * printed twice is its first window.
 */
const MODEL_SCOPED = new Set(["seven_day_opus", "seven_day_sonnet"]);

function expectedHold(answer: Answer, at: number, now: number): number | undefined {
  if (answer.kind === "none") return undefined;
  let latest: number | undefined;
  const seen = new Set<string>();
  for (const window of answer.windows) {
    if (seen.has(window.id)) continue;
    seen.add(window.id);
    if (MODEL_SCOPED.has(window.id)) continue;
    if (window.left !== 0 || window.resetIn === undefined) continue;
    const resetsAt = at + window.resetIn;
    if (resetsAt <= now) continue;
    latest = Math.max(latest ?? 0, resetsAt);
  }
  return latest;
}

type Step =
  | { kind: "hub"; answer: Answer }
  | { kind: "read"; reason: "startup" | "demand" }
  | { kind: "read-left-running" }
  | { kind: "refuse" }
  | { kind: "tick"; advance: number };

function stepOf(next: () => number): Step {
  const roll = next();
  if (roll < 0.25) return { kind: "hub", answer: answerOf(next) };
  if (roll < 0.45) return { kind: "read", reason: pick(next, ["startup", "demand"] as const) };
  if (roll < 0.55) return { kind: "read-left-running" };
  if (roll < 0.8) return { kind: "refuse" };
  return {
    kind: "tick",
    advance: pick(next, [0, 1, MINUTE, 4 * MINUTE, 6 * MINUTE, 6 * 60 * MINUTE]),
  };
}

function seedAccessAccount(accountsDir: string) {
  mkdirSync(accountsDir, { recursive: true });
  writeFileSync(
    join(accountsDir, "registry.json"),
    JSON.stringify({
      version: 1,
      accounts: [
        {
          id: ACCOUNT,
          providerId: "anthropic-claude",
          kind: "subscription_oauth",
          label: "Claude",
          enabled: true,
          createdAt: 1,
          allowanceReader: COMMAND,
        },
      ],
      pins: {},
    }),
  );
}

/** The account a case refuses: Claude Code access, or a custom connection on a stand-in gateway. */
type Holder = { kind: "access" } | { kind: "custom"; baseUrl: string };

function accessVault(root: string) {
  const paths = appPathsFor(root);
  seedAccessAccount(paths.accountsDir);
  const claude = new ClaudeAuthBackend({
    available: () => true,
    keychain: absentKeychain,
    configDir: () => join(root, ".claude"),
    run: async () => ({ code: 0, stdout: "{}", stderr: "" }),
  });
  const vault = AccountVault.create(paths, {
    backends: [claude],
    modelsForAccount: ({ providerId }) =>
      providerId === "anthropic-claude" ? claudeAvailableModels() : [],
  });
  return { vault, accountId: ACCOUNT };
}

/** A custom connection saved as Settings saves one: token command, reader, one checked model. */
async function customHolder(baseUrl: string) {
  const { vault } = customVault();
  const draft = vault.customPrepare({
    ...input(baseUrl),
    label: "Team hub",
    key: "",
    tokenCommand: { command: "printf hub-token-0001", refreshSeconds: 300 },
    allowanceReader: COMMAND,
  });
  await vault.customCheck(draft.draftId ?? "", "operator-model");
  const account = await vault.customSave(draft.draftId ?? "", false);
  return { vault, accountId: account.id };
}

/**
 * The real allowance over one account whose reader is a stand-in: each run
 * waits until the case lets it end, then reads the hub's answer as it stands
 * at that moment.
 */
async function world(holder: Holder) {
  const root = scratchDir("allowance-reader-order-");
  const { vault, accountId } =
    holder.kind === "access" ? accessVault(root) : await customHolder(holder.baseUrl);
  let hub: Answer = { kind: "reading", windows: [] };
  const runs: { at: number; end: () => void; answer?: Answer }[] = [];
  const served = { read: () => undefined, retryDeferred: async () => {} } as never;
  const allowance = ownAllowance(
    { vault, served, readAccount: async () => {} },
    {
      access: async () => ({ source: "claude-settings", digest: "hub" }),
      configDir: () => join(root, ".claude"),
      keychain: absentKeychain,
      mayAsk: true,
      reader: () =>
        new Promise<AllowanceReaderCheck>((settle) => {
          const run: (typeof runs)[number] = {
            at: Date.now(),
            end: () => {
              // The hub answers as it stands when the run's request lands,
              // after the run started.
              run.answer = hub;
              settle(checkOf(hub, run.at));
            },
          };
          runs.push(run);
        }),
    },
  );
  const homeQuota = startHomeQuota({
    standIns: {},
    db: freshDatabase(),
    own: { vault, served, allowance },
    auth: { catalogModels: () => [] } as never,
    broadcast: () => {},
  });
  return {
    vault,
    accountId,
    allowance,
    quota: homeQuota.quota,
    runs,
    setHub: (answer: Answer) => {
      hub = answer;
    },
  };
}

/** Lets every run started so far end, one after another, until `work` settles. */
async function drain(w: Awaited<ReturnType<typeof world>>, work: Promise<unknown>): Promise<void> {
  let done = false;
  void work.finally(() => {
    done = true;
  });
  for (let spins = 0; !done; spins++) {
    if (spins > 10_000) throw new Error("the work never settled");
    const open = w.runs.find((run) => run.answer === undefined);
    open?.end();
    await new Promise((resolve) => setImmediate(resolve));
  }
  await work;
}

describe("rule 2: a 429 holds the account only on a reading taken after it", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(START);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function holds(holder: Holder) {
    const next = random(SEED ^ 0x429);
    for (let i = 0; i < ORDER_CASES; i++) {
      vi.setSystemTime(START);
      const w = await world(holder);
      const steps = Array.from({ length: STEPS }, () => stepOf(next));
      let leftRunning: Promise<unknown> | undefined;
      for (const [index, step] of steps.entries()) {
        const where = `case ${i} step ${index}: ${JSON.stringify(steps.slice(0, index + 1))}`;
        const before = w.vault.cutOff(w.accountId);
        if (step.kind === "hub") w.setHub(step.answer);
        else if (step.kind === "tick") vi.setSystemTime(Date.now() + step.advance);
        else if (step.kind === "read") await drain(w, w.quota.refresh(step.reason));
        else if (step.kind === "read-left-running") {
          // A Recheck whose reader is still running when the next step comes.
          if (!leftRunning) leftRunning = w.quota.refresh("demand");
          await new Promise((resolve) => setImmediate(resolve));
        } else {
          const runsBefore = w.runs.length;
          const refusedAt = Date.now();
          await drain(
            w,
            w.allowance.limitRefused(w.accountId, () => w.quota.latest()),
          );
          // The reading the refusal may hold on: a run that started after it.
          const after = w.runs.slice(runsBefore);
          expect(after.length, where).toBeGreaterThan(0);
          const read = after[after.length - 1];
          expect(read?.at, where).toBeGreaterThanOrEqual(refusedAt);
          const resetsAt = read?.answer
            ? expectedHold(read.answer, read.at, Date.now())
            : undefined;
          const held = w.vault.cutOff(w.accountId);
          if (resetsAt !== undefined) {
            expect(held, where).toMatchObject({ class: "no_headroom", resetsAt });
            continue;
          }
          // No new hold: the one before stands, or a reading with more left ended it.
          if (held) expect(held.resetsAt, where).toBe(before?.resetsAt);
          continue;
        }
        if (leftRunning && step.kind !== "read-left-running") {
          await drain(w, leftRunning);
          leftRunning = undefined;
        }
        // No step but a refusal makes a hold.
        const held = w.vault.cutOff(w.accountId);
        if (held) expect(held.resetsAt, where).toBe(before?.resetsAt);
      }
      if (leftRunning) await drain(w, leftRunning);
    }
  }

  it(`holds a Claude Code access account over ${ORDER_CASES} seeded sequences of ${STEPS} steps`, async () => {
    await holds({ kind: "access" });
  }, 10_000);

  // Integration (docs/test-cohorts.md): each case's Save runs the token command in a shell.
  it(`holds a custom connection over ${ORDER_CASES} seeded sequences of ${STEPS} steps`, {
    timeout: 30_000,
  }, async () => {
    const api = await fixture();
    await holds({ kind: "custom", baseUrl: api.baseUrl });
  });
});
