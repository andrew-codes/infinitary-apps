import type { Card } from "@shared/cards";
import { DEFAULT_DECISIONS, type DecisionsSettings } from "@shared/decisions";
import { type DecisionUseSwitches, decisionUse } from "@shared/decisionUses";
import type { QuotaProviderView, QuotaSnapshotView } from "@shared/quota";
import { signInPlace } from "@shared/signIns";
import { describe, expect, it } from "vitest";
import { ClaudeAccountCards } from "../accounts/claudeAccountCards";
import { DecisionModels } from "../decisions/decisionModel";
import {
  EVENT_SCREEN_OFFER_CARD_ID,
  EventScreenOffer,
  eventScreenOfferCard,
} from "../decisions/eventScreenOffer";
import { CreditsCards } from "../quota/creditsCards";
import { openInMemoryDatabase } from "../storage/db";
import { ScheduleStore } from "../storage/scheduleStore";
import { SettingsStore } from "../storage/settingsStore";
import { claudeSwitchCard, creditsOfferCard, firstmateMoveBackCard } from "./hostCards";
import { OfferAnswers } from "./offerAnswers";
import { Scheduler } from "./scheduler";

/**
 * INF-9313 part 2 (offer-answers): one home record written only by
 * `SettingsStore` keeps a person's no on app-raised offers across restarts for
 * the same subject and choices; a new subject, a new choice, or (for the
 * Claude switch card) the allowance answering again asks again.
 */

const NOW = Date.parse("2026-12-05T19:00:00Z");

type RaisedCard = Omit<Card, "author" | "priority" | "status" | "createdAt">;

function declineArgOf(card: RaisedCard | undefined): string {
  const action = card?.actions?.find((entry) => entry.declines === true);
  if (action?.effect?.kind !== "host" || action.effect.op !== "decline-offer") {
    throw new Error(`Expected decline-offer action on card ${card?.id ?? "undefined"}`);
  }
  return action.effect.arg ?? "";
}

function spentRow(
  accountId: string,
  options: {
    provider?: "claude" | "codex";
    percentLeft?: number;
    credits?: boolean;
    savedResets?: boolean;
  } = {},
): QuotaProviderView {
  const provider = options.provider ?? "codex";
  const percentLeft = options.percentLeft ?? 0;
  return {
    provider,
    label: provider === "codex" ? "Codex" : "Claude",
    accountId,
    accountLabel: accountId,
    status: "ok",
    stale: false,
    windows: [
      {
        id: "five_hour",
        label: "5-hour",
        percentRemaining: percentLeft,
        resetsAtMs: NOW + 3_600_000,
        windowSeconds: 18_000,
      },
    ],
    ...(options.credits !== false ? { credits: { state: "available", usedPercent: 12 } } : {}),
    ...(options.savedResets ? { savedResets: { available: 2, applicable: 1 } } : {}),
  };
}

function makeCreditsWorld(
  db: ReturnType<typeof openInMemoryDatabase>,
  state: {
    homeRows: QuotaProviderView[];
    remoteRows?: QuotaProviderView[];
    autoResets?: boolean;
  },
) {
  const settings = new SettingsStore(db);
  const offerAnswers = new OfferAnswers(settings, () => NOW);
  const raised: RaisedCard[] = [];
  const withdrawn: string[] = [];
  const snapshotOf = (rows: QuotaProviderView[]): QuotaSnapshotView => ({
    generatedAt: new Date(NOW).toISOString(),
    fetchedAt: NOW,
    providers: rows,
  });
  const cards = new CreditsCards({
    at: () => ({
      signIns: {
        said: async () => null,
        fresh: async () => null,
        set: async () => {},
      },
    }),
    onHere: () => false,
    latest: () => snapshotOf(state.homeRows),
    noteHere: () => [],
    computers: {
      lastSaid: (deviceId) =>
        deviceId === "mini" && state.remoteRows
          ? {
              providers: [],
              accounts: state.remoteRows.map((row) => ({
                id: row.accountId ?? "",
                providerId: row.provider === "codex" ? "openai-codex" : "anthropic-claude",
                kind: "subscription_oauth" as const,
                label: row.accountLabel ?? "",
                enabled: true,
                connected: true,
                pinned: false,
                createdAt: 1,
              })),
              quota: snapshotOf(state.remoteRows),
            }
          : null,
      placeOf: (deviceId) =>
        deviceId === "mini" ? signInPlace({ name: "Mac mini", onThisMac: false }) : undefined,
      takesLearnedCredits: () => true,
      canUseSavedReset: () => true,
    },
    offersAutoResets: () => state.autoResets === true,
    cards: {
      raiseHostCard: (card) => {
        raised.push(card);
      },
      withdrawHostCard: (id) => {
        withdrawn.push(id);
      },
    },
    note: () => {},
    offerAnswers,
    now: () => NOW,
  });
  return { settings, offerAnswers, cards, raised, withdrawn, snapshotOf };
}

function makeClaudeWorld(
  db: ReturnType<typeof openInMemoryDatabase>,
  state: {
    spent: Set<string>;
    waiting: Map<string, { id: string; title: string; project: string | null }[]>;
    room: Map<string, string>;
  },
) {
  const settings = new SettingsStore(db);
  const offerAnswers = new OfferAnswers(settings, () => NOW);
  const raised: RaisedCard[] = [];
  const withdrawn: string[] = [];
  const cards = new ClaudeAccountCards({
    accounts: () => [
      { id: "acct_a", label: "a@example.com", enabled: true },
      { id: "acct_b", label: "b@example.com", enabled: true },
      { id: "acct_c", label: "c@example.com", enabled: true },
      { id: "acct_d", label: "d@example.com", enabled: true },
    ],
    organization: () => undefined,
    onTerminalLogin: () => false,
    onAccess: () => false,
    spent: (id) => state.spent.has(id),
    waitingOn: (id) => state.waiting.get(id) ?? [],
    roomElsewhere: (from, project) => state.room.get(`${from}:${project}`),
    cards: {
      raiseHostCard: (card) => {
        raised.push(card);
      },
      withdrawHostCard: (id) => {
        withdrawn.push(id);
      },
    },
    offerAnswers,
  });
  return { settings, offerAnswers, cards, raised, withdrawn };
}

function makeEventScreenWorld(
  db: ReturnType<typeof openInMemoryDatabase>,
  options: { needsApproval?: boolean } = {},
) {
  const settings = new SettingsStore(db);
  const offerAnswers = new OfferAnswers(settings, () => NOW);
  let decisions: DecisionsSettings = options.needsApproval
    ? {
        ...DEFAULT_DECISIONS,
        answerer: { kind: "provider", provider: "openai-codex", model: "gpt-5.4-mini" },
        egress: { "openai-codex": { enabled: true, consentedVersion: 0 } },
      }
    : DEFAULT_DECISIONS;
  let switches: DecisionUseSwitches = {};
  const service = new DecisionModels({
    settings: {
      getDecisions: () => decisions,
      setDecisions: (next) => {
        decisions = next;
      },
      getDecisionUses: () => switches,
      setDecisionUses: (next) => {
        switches = next;
      },
    },
    adapted: { id: "adapted", native: false, decide: async () => ({ answers: {}, usage: [] }) },
  });
  const raised: RaisedCard[] = [];
  const offer = new EventScreenOffer({
    decisions: service,
    cards: {
      raiseHostCard: (card) => {
        raised.push(card);
      },
      withdrawHostCard: () => {},
    },
    note: () => {},
    offerAnswers,
  });
  const scheduler = new Scheduler({
    store: new ScheduleStore(db),
    notify: () => null,
    broadcastEvent: () => {},
    now: () => NOW,
    events: {
      find: (integration, event) =>
        integration === "google" && event === "message_received"
          ? {
              integration: "google",
              connection: "google-1",
              name: "Google",
              event,
              label: "A message arrives",
              every: 1,
            }
          : undefined,
      look: async () => ({ cursor: "c", items: [] }),
    },
    enabled: (record) => void offer.offer(record),
  });
  return { settings, offerAnswers, service, offer, scheduler, raised };
}

describe("OfferAnswers in SettingsStore (INF-9313 part 2)", () => {
  it("keeps a credits run-out Keep waiting no across restarts and resets, and asks again on a new choice or subject", () => {
    const db = openInMemoryDatabase();
    const state = {
      homeRows: [spentRow("acct-1", { credits: true, savedResets: false })],
      remoteRows: [spentRow("acct-1", { credits: true, savedResets: false })],
    };
    const first = makeCreditsWorld(db, state);
    first.cards.spentAt(["openai-codex"]);
    expect(first.raised).toHaveLength(1);
    expect(first.offerAnswers.recordFromArg(declineArgOf(first.raised[0]))).toBe(true);

    // Allowance answers and then runs out again after a restart: same subject and choices asks nothing.
    const afterRestart = makeCreditsWorld(db, state);
    afterRestart.cards.readHere(
      afterRestart.snapshotOf([spentRow("acct-1", { percentLeft: 80, credits: true })]),
    );
    afterRestart.cards.spentAt(["openai-codex"]);
    expect(afterRestart.raised).toEqual([]);

    // Same account on another computer (new subject) asks.
    afterRestart.cards.spentAt(["openai-codex"], "mini");
    expect(afterRestart.raised).toHaveLength(1);
    expect(afterRestart.raised[0]?.id).toBe("card-credits-offer-mini-acct-1");

    // A new choice (saved reset becomes available) on the original account asks again.
    state.homeRows = [spentRow("acct-1", { credits: true, savedResets: true })];
    afterRestart.cards.spentAt(["openai-codex"]);
    expect(afterRestart.raised).toHaveLength(2);
    expect(afterRestart.raised[1]?.id).toBe("card-credits-offer-acct-1");
  });

  it("keeps a Claude switch Keep waiting no across restarts until that account's allowance answers again", () => {
    const db = openInMemoryDatabase();
    const state = {
      spent: new Set(["acct_a"]),
      waiting: new Map([["acct_a", [{ id: "t-1", title: "Fix login", project: "p1" }]]]),
      room: new Map([["acct_a:p1", "acct_b"]]),
    };
    const first = makeClaudeWorld(db, state);
    first.cards.sync();
    expect(first.raised).toHaveLength(1);
    expect(first.offerAnswers.recordFromArg(declineArgOf(first.raised[0]))).toBe(true);

    // Restart while still spent with the same waiting work and target: asks nothing.
    const restarted = makeClaudeWorld(db, state);
    restarted.cards.sync();
    expect(restarted.raised).toEqual([]);

    // A new target account (new choice) asks again even in the same wait.
    state.room.set("acct_a:p1", "acct_c");
    restarted.cards.sync();
    expect(restarted.raised).toHaveLength(1);
    expect(restarted.offerAnswers.recordFromArg(declineArgOf(restarted.raised[0]))).toBe(true);

    // Allowance answers again (`!spent`), then runs out later: asks again.
    state.spent.delete("acct_a");
    restarted.cards.sync();
    state.spent.add("acct_a");
    restarted.cards.sync();
    expect(restarted.raised).toHaveLength(2);
  });

  it("clears a Claude switch no when a quota reading shows the account answering again", () => {
    const db = openInMemoryDatabase();
    const state = {
      spent: new Set(["acct_a"]),
      waiting: new Map([["acct_a", [{ id: "t-1", title: "Fix login", project: "p1" }]]]),
      room: new Map([["acct_a:p1", "acct_b"]]),
    };
    const claude = makeClaudeWorld(db, state);
    claude.cards.sync();
    expect(claude.offerAnswers.recordFromArg(declineArgOf(claude.raised[0]))).toBe(true);

    // The same reading that runs `forgetAnsweredOffers` clears the Claude switch decline.
    const credits = makeCreditsWorld(db, { homeRows: [] });
    credits.cards.readHere(
      credits.snapshotOf([spentRow("acct_a", { provider: "claude", percentLeft: 50 })]),
    );

    const afterRestart = makeClaudeWorld(db, state);
    afterRestart.cards.sync();
    expect(afterRestart.raised).toHaveLength(1);
  });

  it("keeps an event screen Not now across restarts for that rule, and asks again for another rule", () => {
    const db = openInMemoryDatabase();
    const first = makeEventScreenWorld(db);
    const rule1 = first.scheduler.create(
      {
        kind: "event",
        integration: "google",
        event: "message_received",
        waitsFor: "An email from finance",
      },
      "Summarize it: {{events}}",
      true,
      "Finance mail",
    );
    expect(first.raised).toHaveLength(1);
    expect(first.offerAnswers.recordFromArg(declineArgOf(first.raised[0]))).toBe(true);

    // Restart, then edit/re-save the same rule: asks nothing.
    const restarted = makeEventScreenWorld(db);
    restarted.scheduler.update(rule1.id, {
      spec: {
        kind: "event",
        integration: "google",
        event: "message_received",
        waitsFor: "An invoice from finance",
      },
    });
    expect(restarted.raised).toEqual([]);

    // Another rule with an Only if condition asks again.
    restarted.scheduler.create(
      {
        kind: "event",
        integration: "google",
        event: "message_received",
        waitsFor: "An invite from my manager",
      },
      "Tell me: {{events}}",
      true,
      "Manager invites",
    );
    expect(restarted.raised).toHaveLength(1);
    expect(restarted.raised[0]?.id).toBe(EVENT_SCREEN_OFFER_CARD_ID);
  });
});

// Intent: INF-9313 part 2 item 5 — every app card that offers a change declares its own `declines` choice.
describe("app offer cards declare their own declines choice (INF-9313 part 2)", () => {
  it("holds that every app card offering a change carries a declines action", () => {
    const disclosure = decisionUse("event-screen")?.disclosure;
    if (!disclosure) throw new Error("event-screen disclosure missing");
    const offers: { name: string; card: RaisedCard }[] = [
      {
        name: "firstmateMoveBackCard",
        card: firstmateMoveBackCard({
          providerId: "openai-codex",
          providerName: "Codex",
          currentProviderName: "Claude",
          body: "<p>Codex can serve your first mate again.</p>",
        }),
      },
      {
        name: "creditsOfferCard (credits)",
        card: creditsOfferCard({
          accountId: "acct-claude",
          name: "Claude · Work",
          credits: { usedPercent: 12 },
        }),
      },
      {
        name: "creditsOfferCard (saved resets)",
        card: creditsOfferCard({
          accountId: "acct-codex",
          name: "Codex · Work",
          savedResets: { provider: "codex", count: 1 },
          offerAutoResets: true,
        }),
      },
      {
        name: "claudeSwitchCard",
        card: claudeSwitchCard({
          from: { id: "acct_a", label: "a@example.com" },
          to: { id: "acct_b", label: "b@example.com" },
          tasks: [{ id: "t-1", title: "Fix login" }],
        }),
      },
      {
        name: "eventScreenOfferCard",
        card: eventScreenOfferCard({
          rule: { id: "rule-1", label: "Finance mail", waitsFor: "Invoices" },
          disclosure,
          needsApproval: false,
        }),
      },
    ];
    for (const { name, card } of offers) {
      const declines = (card.actions ?? []).filter((action) => action.declines === true);
      expect(declines, `${name} must declare its own declines choice`).toHaveLength(1);
      expect(declines[0]?.effect?.kind, `${name} declines choice must carry a host effect`).toBe(
        "host",
      );
    }
  });
});

/**
 * Bounded formal verification (INF-9313 part 2 item 6):
 * Rule: An offer the app raises on its own (credits run-out, Claude switch, or
 * event screen) is not raised again for the same subject with the same choices
 * after the person said no, across restarts; a new subject, a new choice, or
 * for Claude switch the allowance answering again, asks again.
 */
function sequencesOf<T>(alphabet: readonly T[], maxLength: number): T[][] {
  const result: T[][] = [];
  const build = (prefix: T[], remaining: number) => {
    if (prefix.length > 0) result.push(prefix);
    if (remaining === 0) return;
    for (const item of alphabet) build([...prefix, item], remaining - 1);
  };
  build([], maxLength);
  return result;
}

describe("formal verification: bounded check of app offer no rule (INF-9313 part 2)", () => {
  it("holds for every length 1..4 sequence on CreditsCards backed by SQLite SettingsStore", () => {
    const actions = [
      "triggerSame",
      "decline",
      "restart",
      "resetAllowance",
      "triggerNewChoice",
      "triggerNewSubject",
    ] as const;
    const seqs = sequencesOf(actions, 4);
    expect(seqs.length).toBe(1554);
    const db = openInMemoryDatabase();

    for (const seq of seqs) {
      new SettingsStore(db).setOfferDeclines([]);
      const state = {
        homeRows: [spentRow("acct-1", { credits: true, savedResets: false })],
        remoteRows: [spentRow("acct-1", { credits: true, savedResets: false })],
      };
      let world = makeCreditsWorld(db, state);
      let lastCard: RaisedCard | undefined;
      let declinedSame = false;

      for (const step of seq) {
        const before = world.raised.length;
        if (step === "triggerSame") {
          state.homeRows = [spentRow("acct-1", { credits: true, savedResets: false })];
          world.cards.spentAt(["openai-codex"]);
          if (declinedSame) {
            expect(world.raised.length, `credits seq ${seq.join(" -> ")}`).toBe(before);
          }
          if (world.raised.length > before) lastCard = world.raised.at(-1);
        } else if (step === "decline") {
          if (lastCard) {
            world.offerAnswers.recordFromArg(declineArgOf(lastCard));
            if (lastCard.id === "card-credits-offer-acct-1") declinedSame = true;
            lastCard = undefined;
          }
        } else if (step === "restart") {
          world = makeCreditsWorld(db, state);
        } else if (step === "resetAllowance") {
          world.cards.readHere(
            world.snapshotOf([spentRow("acct-1", { percentLeft: 90, credits: true })]),
          );
        } else if (step === "triggerNewChoice") {
          state.homeRows = [spentRow("acct-1", { credits: true, savedResets: true })];
          world.cards.spentAt(["openai-codex"]);
          if (world.raised.length > before) lastCard = world.raised.at(-1);
        } else if (step === "triggerNewSubject") {
          world.cards.spentAt(["openai-codex"], "mini");
          if (world.raised.length > before) lastCard = world.raised.at(-1);
        }
      }
    }
  });

  it("holds for every length 1..4 sequence on ClaudeAccountCards backed by SQLite SettingsStore", () => {
    const actions = [
      "triggerSame",
      "decline",
      "restart",
      "allowanceAnswers",
      "triggerNewChoice",
      "triggerNewSubject",
    ] as const;
    const seqs = sequencesOf(actions, 4);
    expect(seqs.length).toBe(1554);
    const db = openInMemoryDatabase();

    for (const seq of seqs) {
      new SettingsStore(db).setOfferDeclines([]);
      const state = {
        spent: new Set<string>(),
        waiting: new Map<string, { id: string; title: string; project: string | null }[]>(),
        room: new Map<string, string>(),
      };
      let world = makeClaudeWorld(db, state);
      let lastCard: RaisedCard | undefined;
      let declinedSame = false;

      for (const step of seq) {
        const before = world.raised.length;
        if (step === "triggerSame") {
          state.spent.add("acct_a");
          state.waiting.set("acct_a", [{ id: "t-1", title: "Fix login", project: "p1" }]);
          state.room.set("acct_a:p1", "acct_b");
          world.cards.sync();
          if (declinedSame) {
            const raisedForA = world.raised
              .slice(before)
              .filter((c) => c.id === "card-claude-switch-acct_a");
            expect(raisedForA, `claude seq ${seq.join(" -> ")}`).toEqual([]);
          }
          if (world.raised.length > before) lastCard = world.raised.at(-1);
        } else if (step === "decline") {
          if (lastCard) {
            const arg = declineArgOf(lastCard);
            world.offerAnswers.recordFromArg(arg);
            if (arg.includes('"subject":"acct_a"') && arg.includes('"to:acct_b"'))
              declinedSame = true;
            lastCard = undefined;
          }
        } else if (step === "restart") {
          world = makeClaudeWorld(db, state);
        } else if (step === "allowanceAnswers") {
          state.spent.delete("acct_a");
          world.cards.sync();
          declinedSame = false;
        } else if (step === "triggerNewChoice") {
          state.spent.add("acct_a");
          state.waiting.set("acct_a", [
            { id: "t-1", title: "Fix login", project: "p1" },
            { id: "t-2", title: "Ship patch", project: "p1" },
          ]);
          state.room.set("acct_a:p1", "acct_c");
          world.cards.sync();
          if (world.raised.length > before) lastCard = world.raised.at(-1);
        } else if (step === "triggerNewSubject") {
          state.spent.add("acct_d");
          state.waiting.set("acct_d", [{ id: "t-3", title: "Other work", project: "p2" }]);
          state.room.set("acct_d:p2", "acct_b");
          world.cards.sync();
          if (world.raised.length > before) lastCard = world.raised.at(-1);
        }
      }
    }
  });

  it("holds for every length 1..4 sequence on EventScreenOffer backed by SQLite SettingsStore", () => {
    const actions = [
      "triggerSame",
      "decline",
      "restart",
      "editSameRule",
      "triggerNewChoice",
      "triggerNewSubject",
    ] as const;
    const seqs = sequencesOf(actions, 4);
    expect(seqs.length).toBe(1554);
    const db = openInMemoryDatabase();

    for (const seq of seqs) {
      new SettingsStore(db).setOfferDeclines([]);
      let needsApproval = false;
      let world = makeEventScreenWorld(db, { needsApproval });
      let lastCard: RaisedCard | undefined;
      let declinedRule1TurnOn = false;

      for (const step of seq) {
        const before = world.raised.length;
        if (step === "triggerSame" || step === "editSameRule") {
          world.offer.offer({
            id: "rule-1",
            name: "Finance mail",
            prompt: "Summarize it",
            spec: {
              kind: "event",
              integration: "google",
              event: "message_received",
              waitsFor: step === "editSameRule" ? "Invoices only" : "Finance emails",
            },
          });
          if (declinedRule1TurnOn && !needsApproval) {
            expect(world.raised.length, `event-screen seq ${seq.join(" -> ")}`).toBe(before);
          }
          if (world.raised.length > before) lastCard = world.raised.at(-1);
        } else if (step === "decline") {
          if (lastCard) {
            const arg = declineArgOf(lastCard);
            world.offerAnswers.recordFromArg(arg);
            if (arg.includes('"subject":"rule-1"') && arg.includes('"turn-on"')) {
              declinedRule1TurnOn = true;
            }
            lastCard = undefined;
          }
        } else if (step === "restart") {
          world = makeEventScreenWorld(db, { needsApproval });
        } else if (step === "triggerNewChoice") {
          needsApproval = !needsApproval;
          world = makeEventScreenWorld(db, { needsApproval });
          world.offer.offer({
            id: "rule-1",
            name: "Finance mail",
            prompt: "Summarize it",
            spec: {
              kind: "event",
              integration: "google",
              event: "message_received",
              waitsFor: "Finance emails",
            },
          });
          if (world.raised.length > before) lastCard = world.raised.at(-1);
        } else if (step === "triggerNewSubject") {
          world.offer.offer({
            id: "rule-2",
            name: "Manager invites",
            prompt: "Tell me",
            spec: {
              kind: "event",
              integration: "google",
              event: "message_received",
              waitsFor: "Manager invites",
            },
          });
          if (world.raised.length > before) lastCard = world.raised.at(-1);
        }
      }
    }
  });
});
