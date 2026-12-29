import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import type { AppDatabase } from "../storage/db";
import { FIRSTMATE_RECIPIENT, type InboxRow, InboxStore } from "../storage/inboxStore";
import { FirstmateLane, type FirstmateLaneHost } from "./firstmateLane";
import type { WakeFacts } from "./wakes";

/**
 * The rules (outside request #1748, the approved plan of INF-18611, part 1;
 * docs/inbox.md, "Routine reports ride along"), for every order of a routine
 * report, a report that asks for the first mate, a captain message, a card
 * click (whose turn carries nothing else), a turn's end, a failed turn, time
 * passing and a restart:
 *
 * - no report is lost or served twice, and each turn takes them in order;
 * - a routine report goes by two minutes after the last turn ended, five
 *   minutes after it arrived, or the third one waiting, whichever is first,
 *   or as the turn running then ends;
 * - a report that goes at once never waits for a routine one;
 * - a routine report alone starts no turn before its time.
 *
 * One exception, which these orders leave out: closing a task deletes its
 * waiting report unread, as it deletes every row about it.
 *
 * Bounded checks over the real lane and the real inbox on SQLite. The turn
 * itself, which the agent runs, and the clock are the test's own.
 */

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
/** The limits the plan names, typed here so a changed constant fails. */
const AFTER_TURN = 2 * MINUTE;
const AT_MOST = 5 * MINUTE;
const TOGETHER = 3;
/** The gathering window every wake already had. */
const WINDOW = 3 * SECOND;
/** Three waits come to five minutes, and one ends inside the two after a turn. */
const STEP = 100 * SECOND;

const EVENTS = ["routine", "ask", "captain", "click", "end", "fail", "wait", "restart"] as const;
type Event = (typeof EVENTS)[number];
const LENGTH = 4;

type Report = {
  name: string;
  kind: "routine" | "ask" | "click";
  at: number;
  /** Set once a turn that failed or was cut gave it back: the inbox's retry times it from there. */
  returned: boolean;
  /** It waited through a restart, which ends its wait. */
  restarted: boolean;
  served: number;
  handled: number;
};

const routine = (name: string): WakeFacts => ({
  kind: "report",
  task: { id: name, title: `Job ${name}` },
  crewmate: "crewmate 1",
  excerpt: "Stopped for now.",
  filed: [],
  cards: [],
  reportCall: 1,
  stopped: true,
});

let db: AppDatabase;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 25, 9) });
  db = freshDatabase();
});
afterEach(() => {
  db.close();
  vi.useRealTimers();
});

/** One first mate over one inbox, whose turns last until the test ends them. */
class Bridge {
  readonly faults: string[] = [];
  readonly reports: Report[] = [];
  /** The rows of the turn now running. */
  running: InboxRow[] | undefined;
  turns = 0;
  /** When the process last became free: its start, or its last turn's end. */
  private freeAt = Date.now();
  private lastTurnEnd: number | undefined;
  private readonly inbox = new InboxStore(db, { now: () => Date.now() });
  private close: () => void = () => {};
  private lane = this.open();

  constructor() {
    db.prepare("DELETE FROM inbox").run();
    db.prepare("DELETE FROM inbox_acks").run();
  }

  private open(): FirstmateLane {
    let closed = false;
    const session = { isStreaming: () => false, setThinkingLevel: () => {} };
    const host = {
      options: {
        inbox: this.inbox,
        tasks: { get: () => undefined },
        broadcastEvent: () => {},
      },
      now: () => Date.now(),
      disposed: () => closed,
      running: () => this.running !== undefined,
      turn: {},
      seat: {
        commands: undefined,
        ensureSession: async () => session,
        admitTurn: async () => session,
        serveInstructionsAt: () => {},
      },
      context: { forTurn: () => "" },
      delivery: { waitingOn: () => [], adopt: () => {} },
      takeBacks: { serving: () => {} },
      pictures: { serve: (rows: InboxRow[]) => ({ rows, images: [] }) },
      announceLimitCut: () => {},
      runTurn: async () => {
        this.serve(this.inbox.inFlight(FIRSTMATE_RECIPIENT));
      },
      drain: () => lane.drainInbox(),
      sourceFacts: async () => undefined,
    } as unknown as FirstmateLaneHost;
    const lane = new FirstmateLane(host);
    this.close = () => {
      closed = true;
      lane.clearCoalesceTimer();
    };
    return lane;
  }

  private click(name: string): void {
    this.inbox.enqueue(
      FIRSTMATE_RECIPIENT,
      {
        facts: {
          kind: "card-choice",
          to: "firstmate",
          card: { title: "Pick a course" },
          choice: { id: "north", label: "Go north" },
        },
      },
      name,
      "captain",
    );
  }

  private nameOf(row: InboxRow): Report {
    const report = this.reports.find((one) => one.name === row.ref);
    if (!report) throw new Error(`an unknown row ${row.id}`);
    return report;
  }

  private busyUntil(): number {
    return this.lastTurnEnd === undefined
      ? Number.NEGATIVE_INFINITY
      : this.lastTurnEnd + AFTER_TURN;
  }

  /** Whether the plan lets a report wait: a routine one that came while the first mate was busy. */
  private mayRide(report: Report): boolean {
    return (
      report.kind === "routine" &&
      !report.restarted &&
      !report.returned &&
      report.at < this.busyUntil()
    );
  }

  /** The latest a report may start its turn, worked out from the plan's words. */
  private latest(report: Report): number {
    return Math.max(
      this.freeAt,
      this.mayRide(report) ? Math.min(this.busyUntil(), report.at + AT_MOST) : report.at + WINDOW,
    );
  }

  private serve(rows: InboxRow[], live = false): void {
    if (this.running) this.faults.push("a second turn while one runs");
    this.running = rows;
    this.turns += 1;
    const now = Date.now();
    const reports = rows.map((row) => this.nameOf(row));
    const names = reports.map((report) => report.name);
    const inOrder = this.reports
      .map((report) => report.name)
      .filter((name) => names.includes(name));
    if (names.join() !== inOrder.join()) this.faults.push(`out of order: ${names.join()}`);
    for (const report of reports) {
      report.served += 1;
      if (!report.returned && now > this.latest(report))
        this.faults.push(`${report.name} went ${now - this.latest(report)} ms late`);
    }
    if (live) return;
    const early =
      reports.length < TOGETHER &&
      reports.every((report) => this.mayRide(report) && now < this.latest(report));
    if (early) this.faults.push(`${names.join()} started a turn before its time`);
  }

  private waiting(): Report[] {
    return this.inbox.pending(FIRSTMATE_RECIPIENT, Date.now(), { limit: 99 }).map((row) => {
      return this.nameOf(row);
    });
  }

  /** A turn of any kind takes every due report, and three never sit waiting while it is free. */
  private rest(): void {
    const waiting = this.waiting();
    if (!this.running && waiting.filter((one) => this.mayRide(one)).length >= TOGETHER)
      this.faults.push("three wait while the first mate is free");
    for (const report of waiting)
      if (!this.running && !report.returned && Date.now() > this.latest(report))
        this.faults.push(`${report.name} still waits past its time`);
  }

  async act(event: Event): Promise<void> {
    if (event === "routine" || event === "ask" || event === "click") {
      const name = `r${this.reports.length}`;
      this.reports.push({
        name,
        kind: event,
        at: Date.now(),
        returned: false,
        restarted: false,
        served: 0,
        handled: 0,
      });
      const facts = routine(name);
      if (event === "click") this.click(name);
      else
        this.inbox.enqueueWake(
          FIRSTMATE_RECIPIENT,
          { facts: event === "ask" ? { ...facts, needsFirstmate: "start its review" } : facts } as {
            facts: WakeFacts;
          },
          "crewmate-report",
          name,
        );
      await this.lane.drainInbox();
    } else if (event === "captain" && !this.running) {
      // A live message takes the due rows with it (`FirstmateAgent.converse`).
      const rows = this.lane.rowsForTurn();
      this.inbox.markDelivered(rows.map((row) => row.id));
      this.serve(rows, true);
      if (this.waiting().length > 0) this.faults.push("the captain's turn left a report behind");
    } else if (event === "end" && this.running) {
      for (const row of this.running) this.nameOf(row).handled += 1;
      this.inbox.ack(this.running.map((row) => row.id));
      await this.endTurn();
    } else if (event === "fail" && this.running) {
      for (const row of this.running) this.nameOf(row).returned = true;
      this.inbox.releaseAfterProviderFailure(this.running.map((row) => row.id));
      await this.endTurn();
    } else if (event === "wait") {
      await vi.advanceTimersByTimeAsync(STEP);
      await this.lane.drainInbox();
    } else if (event === "restart") {
      this.close();
      for (const report of this.reports) report.restarted = true;
      for (const row of this.running ?? []) this.nameOf(row).returned = true;
      this.running = undefined;
      await vi.advanceTimersByTimeAsync(SECOND);
      this.inbox.resetInFlight();
      this.freeAt = Date.now();
      this.lastTurnEnd = undefined;
      this.lane = this.open();
      await this.lane.drainInbox();
    }
    this.rest();
  }

  private async endTurn(): Promise<void> {
    this.running = undefined;
    this.freeAt = Date.now();
    this.lastTurnEnd = this.freeAt;
    this.lane.turnEnded();
    await this.lane.drainInbox();
  }

  /** Lets the day go on until nothing is left, then counts what each report came to. */
  async finish(): Promise<string[]> {
    for (let i = 0; i < 8; i += 1) {
      await this.act("end");
      await this.act("wait");
    }
    this.close();
    for (const report of this.reports) {
      if (report.handled !== 1) this.faults.push(`${report.name} was handled ${report.handled}x`);
      if (!report.returned && report.served !== 1)
        this.faults.push(`${report.name} was served ${report.served}x`);
    }
    return this.faults;
  }
}

/** Every order of `LENGTH` events, each written as its digits in base `EVENTS.length`. */
function* everyOrder(): Generator<Event[]> {
  for (let n = 0; n < EVENTS.length ** LENGTH; n += 1) {
    const order: Event[] = [];
    for (let i = 0, rest = n; i < LENGTH; i += 1, rest = Math.floor(rest / EVENTS.length))
      order.push(EVENTS[rest % EVENTS.length] as Event);
    yield order;
  }
}

describe("routine reports ride along", () => {
  it.each<[string, Event[]]>([
    ["a quiet first mate", []],
    ["a turn that runs", ["captain"]],
    ["a turn that just ended", ["captain", "end"]],
  ])(
    "loses, repeats and overholds no report in any order of four events after %s",
    async (_start, before) => {
      const wrong: string[] = [];
      for (const order of everyOrder()) {
        const bridge = new Bridge();
        for (const event of [...before, ...order]) await bridge.act(event);
        const faults = await bridge.finish();
        if (faults.length > 0) wrong.push(`${order.join(" ")}: ${faults.join("; ")}`);
        if (wrong.length >= 5) break;
      }
      expect(wrong).toEqual([]);
    },
    120_000,
  );

  it("finds a report that goes at once behind any number of waiting ones, and strands neither", async () => {
    for (const held of [1, 19, 20, 21, 45]) {
      const bridge = new Bridge();
      await bridge.act("captain");
      for (let i = 0; i < held; i += 1) await bridge.act("routine");
      await bridge.act("ask");
      await bridge.act("end");
      await vi.advanceTimersByTimeAsync(WINDOW);
      const taken = bridge.reports.filter((report) => report.served === 1);
      expect(taken.map((report) => report.kind)).toContain("ask");
      expect(taken).toHaveLength(Math.min(20, held + 1));
      expect(await bridge.finish()).toEqual([]);
    }
  });
});
