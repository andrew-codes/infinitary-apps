import type { BatchRecord } from "@shared/batches";
import type { Card } from "@shared/cards";
import { said } from "@shared/i18n/said";
import type Database from "better-sqlite3";
import { expect } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { CardStore } from "../storage/cardStore";
import { InboxStore } from "../storage/inboxStore";
import { UsageStore } from "../storage/usageStore";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { AskEnding } from "./askEnding";
import { linkRelated } from "./firstmateLine";
import { type HandoffHost, heartbeatInventory, letRowsWait } from "./heartbeatHandoffs";
import { IdleLadder, type IdleLadderHost } from "./idleLadder";
import { RowAnswers } from "./standingAnswers";
import { type StandingRow, standingInventory } from "./standingWork";
import type { WorkCapacityHost } from "./workCapacity";

export const HOUR = 60 * 60_000;
/** Nov 17, 2026, 7:11 PM UTC: when INF-4734 was filed and parked. */
export const T0 = Date.UTC(2026, 10, 17, 19, 11);

interface StandingWorkFixture {
  db: Database.Database;
  cards: CardStore;
  tasks: TaskService;
  inbox: InboxStore;
  waits: IdleLadder;
  projects: { id: string; name: string; batch?: BatchRecord }[];
  host: HandoffHost;
  /** Where work can run; a test replaces what it reads. */
  capacity: WorkCapacityHost;
  at(ms: number): void;
  now(): number;
  /** Every row there is now, due or not. */
  read(): ReturnType<typeof standingInventory>;
  beat(): ReturnType<typeof heartbeatInventory>;
  due(row: StandingRow): boolean;
  /** The first mate's three answers to a row: it steers a task, asks on a card, or lets the row wait. */
  steer(id: string): void;
  ask(id: string, taskId: string): void;
  letWait(row: string, again?: number, why?: string): string;
  /** A decision the first mate asks on one card of its own, naming the tasks it is about in `related`. */
  askOnCard(
    related: string[],
    extra?: Partial<Card>,
  ): {
    /** The first mate revises the card, which now names these tasks. */
    revise(related: string[]): void;
    /** The captain chooses to wait for the reset. */
    answer(): void;
    /** The first mate takes its card back. */
    withdraw(): void;
    /** The captain chooses Not until: the card leaves the stack and stays open on the record. */
    putOff(): void;
  };
  /**
   * A crewmate's turn ends now with this report, its first request `minutes` before. Without
   * `beganAt` it is a report kept before reports said when their turn began.
   */
  worked(id: string, minutes: number, text?: string, beganAt?: number): void;
  parked(
    id: string,
    title: string,
    parentId: string,
    blockedBy?: string[],
  ): ReturnType<typeof seedTask>;
  merge(id: string): void;
}

export function fixture(ladder: Partial<IdleLadderHost> = {}): StandingWorkFixture {
  const db = freshDatabase();
  const cards = new CardStore(db);
  const clock = { now: T0 };
  const tasks = new TaskService({ db, strict: true, now: () => clock.now });
  const inbox = new InboxStore(db, { now: () => clock.now });
  const at = (ms: number) => {
    clock.now = T0 + ms;
  };
  const readOnly = () => {
    throw new Error("Reading standing work must not act on an idle task");
  };
  const waits = new IdleLadder({
    tasks,
    inbox,
    now: () => clock.now,
    openCards: () => cards.listOpen(),
    putOffCards: () => cards.listPutOff().map(({ card }) => card),
    threadsAwaitingAuthor: () => [],
    runtime: () => undefined,
    servesTurn: () => false,
    bypassesSupervision: () => false,
    answerOwed: () => false,
    notifyOp: readOnly,
    recordSort: readOnly,
    steer: readOnly,
    raiseCard: readOnly,
    withdrawCard: readOnly,
    dispatchQueuedTask: readOnly,
    deliverLane: readOnly,
    wakeDeadGate: readOnly,
    completeContainers: readOnly,
    broadcastCrewCounts: readOnly,
    ...ladder,
  });
  /** The projects the list reads batch lines from. */
  const projects: StandingWorkFixture["projects"] = [];
  const usage = new UsageStore(db);
  const ending = new AskEnding({
    tasks,
    openCards: () => cards.listOpen(),
    storedCard: (id) => cards.get(id),
    shownAt: (card) => card.createdAt,
    seenCards: (id) => cards.seenCards(id),
  });
  const capacity: WorkCapacityHost = { plans: () => [], computers: () => [] };
  const host: HandoffHost = {
    tasks,
    inbox,
    waits,
    usage,
    ending,
    repos: { list: () => projects },
    capacity: { plans: () => capacity.plans(), computers: () => capacity.computers() },
  };
  const read = () => standingInventory(host, clock.now);
  const beat = () => heartbeatInventory(host, clock.now);
  const due = (row: StandingRow) => new RowAnswers(host, clock.now).rowDue(row);
  // i18n-exempt: a test's words
  const steer = (id: string) =>
    void tasks.turns.recordSteer(id, {
      text: "Run the check that is left, then report.",
      actor: "firstmate",
      via: "tool",
      decision: null,
      cardId: null,
      inboxId: null,
      outcome: "no-turn",
    });
  // i18n-exempt: a test's words
  const ask = (id: string, taskId: string) =>
    void cards.upsert({
      id,
      taskId,
      author: "crewmate",
      priority: 1,
      title: "Choose the proof",
      meta: "",
      body: "<p>Which proof?</p>",
      actions: [
        { id: "run", label: "Run it", default: true },
        { id: "skip", label: "Skip it" },
      ],
      status: "ready",
      createdAt: clock.now,
    });
  // i18n-exempt: a test's words
  const credits = {
    title: "Run it on credits?",
    body: "<p>The plan resets on Saturday.</p>",
    actions: [
      { id: "run", label: "Run it on credits" },
      { id: "wait", label: "Wait for the reset", default: true },
    ],
  };
  let asked = 0;
  const askOnCard: StandingWorkFixture["askOnCard"] = (related, extra = {}) => {
    asked += 1;
    const [cardId, rowId] = [`heartbeat-${asked}`, `ask-${asked}`];
    cards.upsert({
      id: cardId,
      author: "firstmate",
      priority: 1,
      meta: "",
      ...credits,
      status: "ready",
      createdAt: clock.now,
      ...extra,
    });
    tasks.capture.fileDecision({ id: rowId, title: credits.title, cardId, related });
    linkRelated(tasks, rowId, related);
    return {
      revise: (names) =>
        tasks.capture.recordCardRaised(rowId, {
          cardId,
          kind: "decision",
          title: credits.title,
          related: names,
        }),
      answer: () => {
        cards.resolve(cardId, "wait");
        tasks.close(rowId, {
          status: "done",
          reason: "answered",
          actor: "captain",
          said: said("recordClosedChose", { label: credits.actions[1]!.label }),
        });
      },
      withdraw: () => {
        cards.resolve(cardId, "withdrawn");
        tasks.close(rowId, { status: "dropped", reason: "superseded", actor: "firstmate" });
      },
      putOff: () => {
        cards.resolve(cardId, "wait");
        cards.keepPutOff(cardId, {
          action: "wait",
          until: { kind: "word" },
          at: clock.now,
          task: rowId,
        });
      },
    };
  };
  // i18n-exempt: a test's words
  const letWait = (row: string, again?: number, why = "The other plan cannot run this test.") =>
    letRowsWait(
      host,
      [
        {
          row,
          weighed: "Run it on the other plan.",
          why,
          ...(again === undefined ? {} : { lookAgain: new Date(again).toISOString() }),
        },
      ],
      clock.now,
    );
  // i18n-exempt: a test's words
  const worked = (id: string, minutes: number, text = "Did the work.", beganAt?: number) => {
    usage.record({
      taskId: id,
      model: { provider: "anthropic-claude", id: "served-model" },
      usage: { input: 3, output: 56, cacheRead: 157_398, cacheWrite: 2_326 },
      at: clock.now - minutes * 60_000,
    });
    tasks.turns.endIdle(id);
    tasks.turns.recordReport(id, { text, ...(beganAt === undefined ? {} : { beganAt }) });
    tasks.turns.markIdle(id);
  };
  /** A part filed on request that the first mate recorded the captain's stop on. */
  const parked = (id: string, title: string, parentId: string, blockedBy?: string[]) => {
    const record = seedTask(tasks, {
      id,
      title,
      parentId,
      status: "queued",
      startPolicy: "on-request",
      createdAt: clock.now,
      ...(blockedBy ? { blockedBy } : {}),
    });
    expect(tasks.starts.declareCaptainStop(id, "firstmate")).toEqual({ ok: true, changed: true });
    return record;
  };
  const merge = (id: string) =>
    tasks.close(id, { status: "done", reason: "merged", actor: "host" });
  return {
    db,
    cards,
    tasks,
    inbox,
    waits,
    projects,
    host,
    capacity,
    at,
    now: () => clock.now,
    read,
    beat,
    due,
    steer,
    ask,
    askOnCard,
    letWait,
    worked,
    parked,
    merge,
  };
}
