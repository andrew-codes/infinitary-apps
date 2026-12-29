import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CostLimit } from "@shared/costLimit";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { AT, FINISHED, GROK, row, snapshot } from "../../../tests/helpers/placedWorkRecord";
import { bundleRecordProcess } from "../../../tests/helpers/recordProcessBundle";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { outsideCensus } from "../../../tests/helpers/statementCheck";
import { watchStatements } from "../../../tests/helpers/statementRuns";
import { PlacedWorkScores } from "../routing/placedWork";
import { forkChildProcess } from "../sql/forkChildProcess";
import { type CardSearchRow, searchCards } from "../storage/cardSearch";
import { CardStore } from "../storage/cardStore";
import { CostLimitStore } from "../storage/costLimitStore";
import { openDatabase } from "../storage/db";
import { DecisionStore } from "../storage/decisionStore";
import { homeUsage, usageReads } from "../storage/homeUsage";
import { SettingsStore } from "../storage/settingsStore";
import { TaskEventStore } from "../storage/taskEventStore";
import { TaskStore } from "../storage/taskRecords";
import { FIRSTMATE_USAGE_TASK_ID, UsageStore } from "../storage/usageStore";
import { TRANSCRIPT_EVENT_KINDS } from "../tasks/crewTranscript";
import { seedTask } from "../tasks/seedTask";
import { STARTED_RUN_KEY } from "../tasks/taskOrigin";
import { queryTasksAsync } from "../tasks/taskQuery";
import { TaskService } from "../tasks/taskService";
import { RECORD_READER_TIMEOUTS, RecordReader } from "./recordReader";

let entry: string;
beforeAll(async () => {
  entry = await bundleRecordProcess();
}, 60_000);

// Finding A's audit counted 6,630 tasks and nine concurrent starts.
const AUDIT_RECORD_TASKS = 6_630;
const AUDIT_STARTS = 9;
const DAY = 86_400_000;
// The long-record check measured 7.4 s: five times that, rounded up to 5 s.
vi.setConfig({ testTimeout: 40_000 });

describe("finding A: the actual background record reader", () => {
  it("answers placement and the agents' and window's searches on a long record while the parent's event loop continues", async () => {
    const dir = scratchDir("infinitary-record-reader-");
    const db = openDatabase(dir);
    const reader = new RecordReader(forkChildProcess(entry), join(dir, "firstmate.db"));
    let progress: ReturnType<typeof setImmediate> | undefined;
    try {
      const tasks = new TaskService({ db, now: () => AT });
      const decisions = new DecisionStore(db);
      const usage = new UsageStore(db);
      // Real writer transitions and the existing recorded task-cost distribution;
      // historical titles are ordinary session-audit work, not copied personal records.
      outsideCensus(() =>
        db.transaction(() => {
          for (let index = 0; index < AUDIT_RECORD_TASKS; index++) {
            const id = `history-${index}`;
            seedTask(tasks, {
              id,
              title: `Review session report ${index}`,
              prompt: "Review the session's product frictions",
              status: "running",
              createdAt: AT - 86400000,
            });
            decisions.recordRouting({
              taskId: id,
              provider: GROK.provider,
              model: GROK.id,
              bucket: "medium",
              served: "medium",
              rule: "R4",
              reasons: [],
            });
            usage.record({
              taskId: id,
              accountId: "mini-grok",
              model: GROK,
              usage: { cost: FINISHED[index % FINISHED.length], costSource: "listed-prices" },
              at: AT - 3600000,
            });
            tasks.close(id, { status: "done", reason: "finished", actor: "host" });
          }
        })(),
      );
      // Warm the process before counting progress, so startup alone cannot prove it.
      await reader.tasks({ text: "not present", limit: 1, skip: 0 });
      // The word index as the app holds it at rest, written in the record process.
      while (await reader.indexStep()) {}
      const scores = new PlacedWorkScores(db, new SettingsStore(db), (input) =>
        reader.placed(input),
      );
      const mainData = vi.spyOn(PlacedWorkScores.prototype, "data").mockImplementation(() => {
        throw new Error("main must never read placement history");
      });
      let parentTurns = 0;
      const tick = () => {
        parentTurns++;
        progress = setImmediate(tick);
      };
      progress = setImmediate(tick);
      const reading = row();
      scores.observe("mini", snapshot(AT, [reading]));
      const placements = Array.from({ length: AUDIT_STARTS }, () => scores.prepare([reading], AT));
      const search = reader.tasks({
        text: `session report ${AUDIT_RECORD_TASKS - 1}`,
        status: "closed",
        limit: 1,
        skip: 0,
      });
      // The window's search of earlier work (`TaskProtocol.search`): every row closed before the board's window.
      const earlierInput = { text: "session report 662", recentFrom: AT + 1, limit: 50 };
      const earlier = reader.closed(earlierInput);
      const [answers, found, earlierFound] = await Promise.all([
        Promise.all(placements),
        search,
        earlier,
      ]);
      expect(reader.pid).toBeDefined();
      expect(reader.pid).not.toBe(process.pid);
      expect(parentTurns).toBeGreaterThan(0);
      expect(answers).toHaveLength(AUDIT_STARTS);
      expect(
        answers.every(
          (answer) =>
            answer.work.length === 0 &&
            answer.samples.length === 0 &&
            Object.keys(answer.charges ?? {}).length === 1,
        ),
      ).toBe(true);
      for (const data of answers)
        expect(scores.score(reading, AT, GROK.id, data).charge?.accountId).toBe(reading.accountId);
      expect(mainData).not.toHaveBeenCalled();
      mainData.mockRestore();
      // Its title holds every word; every other closed task's title holds
      // "session" and "report", so the word search finds them after it.
      expect(found).toEqual({
        ids: [`history-${AUDIT_RECORD_TASKS - 1}`],
        total: AUDIT_RECORD_TASKS,
        matches: { [`history-${AUDIT_RECORD_TASKS - 1}`]: { in: "title" } },
      });
      // The same matches, in the same order, as the selection read in this process.
      expect(earlierFound.ids).toHaveLength(11);
      expect(earlierFound).toEqual(tasks.searchClosed(earlierInput));
      console.log(
        JSON.stringify({
          scenario: "concurrent placement and search",
          tasks: AUDIT_RECORD_TASKS,
          starts: AUDIT_STARTS,
          parentTurns,
          separateProcess: reader.pid !== process.pid,
          returnedTaskIds: found.ids,
          earlierWorkIds: earlierFound.ids.length,
          returnedHistoryRows: answers[0]?.work.length,
        }),
      );
    } finally {
      vi.restoreAllMocks();
      if (progress) clearImmediate(progress);
      const pid = reader.pid;
      reader.dispose();
      if (pid)
        await expect
          .poll(() => {
            try {
              process.kill(pid, 0);
              return true;
            } catch {
              return false;
            }
          })
          .toBe(false);
      db.close();
    }
  });

  // INF-17247's goal: "a task read over a past window (since and until) holds the main thread
  // under 50 ms per stretch". Milliseconds depend on the computer, so this counts what makes a
  // stretch long: the statements the core's busiest turn runs and the rows they answer.
  it("reads a review window with no turn of the core that grows with its page or its window", async () => {
    const busiestTurn = async (count: number, limit: number) => {
      const dir = scratchDir("infinitary-window-read-");
      const db = openDatabase(dir);
      const reader = new RecordReader(forkChildProcess(entry), join(dir, "firstmate.db"));
      const tasks = new TaskService({ db, now: () => AT });
      const usage = new UsageStore(db);
      outsideCensus(() =>
        db.transaction(() => {
          for (let index = 0; index < count; index++) {
            const id = `history-${index}`;
            seedTask(tasks, { id, title: `Review session report ${index}`, status: "running" });
            tasks.capture.saveOrigin(id, { kind: "automation", ruleId: "r-nightly-audit" });
            usage.record({ taskId: id, model: GROK, usage: { input: 1_000 }, at: AT });
          }
        })(),
      );
      const read = () =>
        queryTasksAsync(
          tasks,
          { since: AT - DAY, until: AT, limit },
          undefined,
          undefined,
          undefined,
          {
            select: (input) => reader.tasks(input),
            windowUsage: (input) => reader.windowUsage(input),
          },
        );
      let busiest = 0;
      let turn = 0;
      let beat: ReturnType<typeof setImmediate> | undefined;
      const restore = watchStatements(db.prepare("SELECT 1"), (run) => {
        turn += 1 + run.rows.length;
        busiest = Math.max(busiest, turn);
      });
      const nextTurn = () => {
        turn = 0;
        beat = setImmediate(nextTurn);
      };
      try {
        beat = setImmediate(nextTurn);
        const { rows, total, summary } = await read();
        return { busiest, rows: rows.length, total, tokens: summary?.by_rule[0]?.input };
      } finally {
        clearImmediate(beat);
        restore();
        await reader.dispose();
        db.close();
      }
    };
    const short = await busiestTurn(10, 5);
    const long = await busiestTurn(400, 100);
    expect(long).toEqual({ busiest: short.busiest, rows: 100, total: 400, tokens: 400_000 });
  });

  // Folding every card's title waits seconds for the disk on a long record,
  // so none of the search may run on the core's thread.
  it("answers the first mate's card search slice by slice in the record process, as the core's own thread reads it", async () => {
    const dir = scratchDir("infinitary-record-cards-");
    const db = openDatabase(dir);
    const reader = new RecordReader(forkChildProcess(entry), join(dir, "firstmate.db"));
    let progress: ReturnType<typeof setImmediate> | undefined;
    try {
      const tasks = new TaskService({ db, now: () => AT });
      const store = new CardStore(db);
      seedTask(tasks, { id: "reach", title: "Send the weekly reach export", status: "running" });
      // More cards than one slice reads, made out of rowid order and tied in twos.
      const CARDS = 4_500;
      outsideCensus(() =>
        db.transaction(() => {
          for (let index = 0; index < CARDS; index++)
            store.upsert({
              id: `card-${index}`,
              ...(index % 90 === 0 ? { taskId: "reach" } : {}),
              author: "crewmate",
              priority: 30,
              title: index % 70 === 0 ? `Allow reach audit ${index}?` : `Review report ${index}`,
              meta: "crewmate 1",
              body: "<p>One question.</p>",
              actions: [{ id: "yes", label: "Yes", default: true }],
              status: "ready",
              createdAt: AT + ((Math.floor(index / 2) * 7) % 1_000),
            });
        })(),
      );
      let parentTurns = 0;
      const tick = () => {
        parentTurns++;
        progress = setImmediate(tick);
      };
      progress = setImmediate(tick);
      const slices = vi.spyOn(reader, "cards");
      const onParent = vi.spyOn(CardStore.prototype, "searchSlice");
      const pages: CardSearchRow[][] = [];
      let before: { at: number; id: string } | undefined;
      do {
        const page: CardSearchRow[] = await searchCards((slice) => reader.cards(slice), {
          words: ["REACH"],
          limit: 21,
          ...(before ? { before } : {}),
        });
        pages.push(page);
        const last = page.at(-1);
        before = page.length === 21 && last ? { at: last.createdAt, id: last.id } : undefined;
      } while (before);
      expect(onParent).not.toHaveBeenCalled();
      expect(parentTurns).toBeGreaterThan(0);
      expect(slices).toHaveBeenCalledTimes(3 * pages.length);
      const listed = pages.flat();
      const matching = Array.from({ length: CARDS }, (_, index) => index).filter(
        (index) => index % 90 === 0 || index % 70 === 0,
      );
      expect(listed.map((row) => row.id).sort()).toEqual(
        matching.map((index) => `card-${index}`).sort(),
      );
      // Every page together is the one list a single read here gives, in its order.
      const { rows } = store.searchSlice({
        words: ["REACH"],
        limit: CARDS,
        after: 0,
        span: CARDS,
      });
      expect(listed).toEqual(rows);
    } finally {
      vi.restoreAllMocks();
      if (progress) clearImmediate(progress);
      await reader.dispose();
      db.close();
    }
  });

  // INF-6716: while Settings → Usage is open its reads run again after
  // every board update and model reply; on the core's thread each held the
  // window for 15 to 200 ms on a long record.
  it("answers Settings → Usage's reads in the record process, with usage the core recorded since the last read", async () => {
    const dir = scratchDir("infinitary-record-usage-");
    const db = openDatabase(dir);
    const reader = new RecordReader(forkChildProcess(entry), join(dir, "firstmate.db"));
    const now = vi.spyOn(Date, "now").mockReturnValue(AT);
    const slots = { view: () => ({ models: [], byName: [] }) };
    try {
      const tasks = new TaskService({ db, now: () => AT - 3_600_000 });
      const usage = new UsageStore(db);
      for (const id of ["sorted-board", "usage-tab"]) {
        seedTask(tasks, { id, title: id, prompt: id, status: "running" });
        tasks.close(id, { status: "done", reason: "finished", actor: "host" });
      }
      const spend = (taskId: string, input: number) =>
        usage.record({
          taskId,
          accountId: "mini-grok",
          model: GROK,
          usage: { input, output: 10, cost: 0.5, costSource: "listed-prices" },
          at: AT - 1_800_000,
        });
      spend("sorted-board", 1_000);
      const background = usageReads(usage, slots, reader);
      const here = usageReads(usage, slots);
      const summaryQuery = { period: "30d", scope: "all" } as const;
      expect((await background.summary(summaryQuery)).total.records).toBe(1);

      // Written after the last read: the core folds it before the process reads.
      spend("usage-tab", 2_000);
      const onParent = [
        vi.spyOn(UsageStore.prototype, "summary"),
        vi.spyOn(UsageStore.prototype, "tasks"),
        vi.spyOn(UsageStore.prototype, "taskCosts"),
        vi.spyOn(UsageStore.prototype, "wrappedLedger"),
        vi.spyOn(UsageStore.prototype, "finishedPage"),
      ];
      let parentTurns = 0;
      let progress: ReturnType<typeof setImmediate> | undefined;
      const tick = () => {
        parentTurns++;
        progress = setImmediate(tick);
      };
      progress = setImmediate(tick);
      const [summary, recent, costs, wrapped] = await Promise.all([
        background.summary(summaryQuery),
        background.tasks({ period: "30d", scope: "all", limit: 10 }),
        background.taskCosts({ period: "30d" }),
        background.wrapped({ period: "30d" }),
      ]).finally(() => clearImmediate(progress));
      for (const spy of onParent) expect(spy).not.toHaveBeenCalled();
      expect(parentTurns).toBeGreaterThan(0);
      for (const spy of onParent) spy.mockRestore();

      expect(summary.total.records).toBe(2);
      expect(summary.total.tokens.input).toBe(3_000);
      expect(summary.finished).toBe(2);
      expect(recent.matching).toBe(2);
      expect(costs.tasks.map((task) => task.tokens).sort()).toEqual([1_010, 2_010]);
      // The same answers, models named as Settings names them, as on the core's own thread.
      expect(summary).toEqual(await here.summary(summaryQuery));
      expect(recent).toEqual(await here.tasks({ period: "30d", scope: "all", limit: 10 }));
      expect(costs).toEqual(await here.taskCosts({ period: "30d" }));
      // Wrapped agrees with the summary it stands beside (INF-8916's plan).
      expect(wrapped.finished).toBe(summary.finished);
      expect(wrapped.cost).toBe(summary.total.cost);
      expect(wrapped).toEqual(await here.wrapped({ period: "30d" }));
    } finally {
      now.mockRestore();
      vi.restoreAllMocks();
      await reader.dispose();
      db.close();
    }
  });

  // INF-17161: after a restart of the computer, the merge question's first pass over the approved
  // changes held the core's thread for each one's rows read from disk.
  it("reads what the merge question reads of each approved change in the record process", async () => {
    const dir = scratchDir("infinitary-record-merge-");
    const db = openDatabase(dir);
    const reader = new RecordReader(forkChildProcess(entry), join(dir, "firstmate.db"));
    try {
      const tasks = new TaskService({ db, now: () => AT });
      for (const id of ["swept", "steered", "plain"])
        seedTask(tasks, { id, title: "Fix the meter export", status: "idle" });
      const target = JSON.stringify(["meter", "inf/export"]);
      new DecisionStore(db).recordMerge("swept", target, AT, {
        head: "5d41402abc4b2a76b9719d911017c592ae0b7d21",
        version: "merge1",
        stateSha: "state",
        contextSha: "context",
        choice: "none",
        outcome: "answered",
      });
      tasks.capture.saveStartedRun("swept", { kind: "automation", ruleId: "nightly", run: 4 });
      for (const inboxId of [1, 2])
        tasks.turns.recordSteer("steered", {
          text: "Keep the export's columns",
          actor: "captain",
          outcome: "mid-turn",
          via: "crewmate-tab",
          decision: null,
          cardId: null,
          inboxId,
        });
      const read = (taskId: string, targets: string[]) =>
        reader.mergeQuestion({
          tasks: [{ taskId, targets }],
          runKey: STARTED_RUN_KEY,
          kinds: TRANSCRIPT_EVENT_KINDS,
        });
      const onParent = [
        vi.spyOn(DecisionStore.prototype, "merge"),
        vi.spyOn(TaskEventStore.prototype, "newestWithObject"),
        vi.spyOn(TaskEventStore.prototype, "listOfKinds"),
      ];
      // Its answer in the ledger and the run that started it.
      expect(await read("swept", [target])).toEqual({ rows: 2 });
      // Another change of the same task has no answer there.
      expect(await read("swept", ["another change"])).toEqual({ rows: 1 });
      expect(await read("steered", [])).toEqual({ rows: 2 });
      expect(await read("plain", [target])).toEqual({ rows: 0 });
      for (const spy of onParent) expect(spy).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
      await reader.dispose();
      db.close();
    }
  });

  // INF-18707: the walk took 32 to 51 ms of the main thread at each close on a record of 25,000 tasks.
  it("reads the live work that holds closed tasks in the record process, escalations among them", async () => {
    const dir = scratchDir("infinitary-record-holds-");
    const db = openDatabase(dir);
    const reader = new RecordReader(forkChildProcess(entry), join(dir, "firstmate.db"));
    try {
      const tasks = new TaskService({ db, now: () => AT });
      seedTask(tasks, { id: "plan", title: "Plan the meter export", status: "cancelled" });
      seedTask(tasks, { id: "first-try", title: "Export the meter readings", status: "cancelled" });
      seedTask(tasks, { id: "unrelated", title: "Fix the footer", status: "cancelled" });
      seedTask(tasks, {
        id: "build",
        title: "Build the meter export",
        status: "idle",
        shape: { kind: "implement", basis: "plan" },
      });
      tasks.turns.recordEscalation({
        from: tasks.get("first-try") as { id: string; key: string },
        to: tasks.get("build") as { id: string; key: string },
        attempt: 2,
        tier: "premium",
      });
      const onParent = vi.spyOn(TaskStore.prototype, "retentionHolds");
      const paths = await reader.retentionHolds(["plan", "first-try", "unrelated"]);
      expect(onParent).not.toHaveBeenCalled();
      const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
      expect([...paths].sort(byId)).toEqual([
        { id: "build", holder: null },
        { id: "first-try", holder: "build" },
        { id: "plan", holder: "build" },
      ]);
    } finally {
      vi.restoreAllMocks();
      await reader.dispose();
      db.close();
    }
  });

  it("orders Recent tasks by cost before the limit in the record process", async () => {
    const dir = scratchDir("infinitary-record-usage-sort-");
    const db = openDatabase(dir);
    const reader = new RecordReader(forkChildProcess(entry), join(dir, "firstmate.db"));
    const now = vi.spyOn(Date, "now").mockReturnValue(AT);
    try {
      let created = AT - 7_200_000;
      const tasks = new TaskService({ db, now: () => created });
      const usage = new UsageStore(db);
      seedTask(tasks, { id: "expensive", title: "Build the report", status: "queued" });
      created += 3_600_000;
      seedTask(tasks, { id: "recent", title: "Review the report", status: "queued" });
      usage.record({
        taskId: "expensive",
        usage: { input: 1000, cost: 4, costSource: "listed-prices" },
        at: AT,
      });
      usage.record({
        taskId: "recent",
        usage: { input: 500, cost: 1, costSource: "listed-prices" },
        at: AT,
      });
      const background = usageReads(usage, { view: () => ({ models: [], byName: [] }) }, reader);
      const onParent = vi.spyOn(UsageStore.prototype, "tasks");
      const result = await background.tasks({
        period: "30d",
        scope: "all",
        limit: 1,
        sort: "highest-cost",
      });
      expect(result.tasks.map((row) => row.task.title)).toEqual(["Build the report"]);
      expect(result.matching).toBe(2);
      expect(onParent).not.toHaveBeenCalled();
    } finally {
      now.mockRestore();
      vi.restoreAllMocks();
      await reader.dispose();
      db.close();
    }
  });

  // Issue #1144: Settings → Intelligence's cost limit row counted the task
  // families of the last 30 days on the core's thread, reading every usage
  // record in them; on a long record each read held the window past 50 ms.
  describe("the cost limit row's count of recent task families", () => {
    const limit = { current: { usd: 50 } as CostLimit };
    const facts = {
      appLimit: () => limit.current,
      projectLimit: () => null,
      isTask: () => true,
      hearEvents: () => {},
    };
    /**
     * A plan with a piece and the piece's review ($54.35), a task alone
     * ($45.80 and an unpriced response), a program's two parts ($52.90), a
     * task 40 days back and the first mate's own conversation, which is no
     * task family: at $50, two of the three recent families would have asked.
     */
    function costLedger(dir: string) {
      const db = openDatabase(dir);
      const tasks = new TaskService({ db, now: () => AT - 41 * DAY });
      const usage = new UsageStore(db);
      const task = (id: string, parentId?: string) =>
        seedTask(tasks, { id, title: id, status: "idle", ...(parentId ? { parentId } : {}) });
      task("plan");
      task("piece", "plan");
      task("review", "piece");
      task("alone");
      task("program");
      task("part-one", "program");
      task("part-two", "program");
      task("old");
      const spend = (taskId: string, cost: number | undefined, at: number) =>
        usage.record({
          taskId,
          accountId: "mini-grok",
          model: GROK,
          usage: {
            input: 120_000,
            output: 4_000,
            ...(cost !== undefined ? { cost, costSource: "listed-prices" as const } : {}),
          },
          at,
        });
      spend("plan", 24.2, AT - 3 * DAY);
      spend("piece", 21.78, AT - 2 * DAY);
      spend("review", 8.37, AT - DAY);
      spend("alone", 45.8, AT - 5 * DAY);
      spend("alone", undefined, AT - 5 * DAY);
      spend("part-one", 29.22, AT - 10 * DAY);
      spend("part-two", 23.68, AT - 9 * DAY);
      spend("old", 126.02, AT - 40 * DAY);
      spend(FIRSTMATE_USAGE_TASK_ID, 100.63, AT - DAY);
      return { db, spend };
    }

    it("counts them in the record process, with usage the core recorded since the last read", async () => {
      const dir = scratchDir("infinitary-record-cost-limit-");
      const { db, spend } = costLedger(dir);
      const reader = new RecordReader(forkChildProcess(entry), join(dir, "firstmate.db"));
      const now = vi.spyOn(Date, "now").mockReturnValue(AT);
      try {
        const background = homeUsage(db, { ...facts, records: reader });
        const here = homeUsage(db, facts);
        const onParent = vi.spyOn(CostLimitStore.prototype, "recent");
        let parentTurns = 0;
        let progress: ReturnType<typeof setImmediate> | undefined;
        const tick = () => {
          parentTurns++;
          progress = setImmediate(tick);
        };
        progress = setImmediate(tick);
        const view = await background.appCostLimitView().finally(() => clearImmediate(progress));
        expect(onParent).not.toHaveBeenCalled();
        expect(parentTurns).toBeGreaterThan(0);
        expect(view).toEqual({ limit: { usd: 50 }, recent: { asked: 2, tasks: 3, days: 30 } });
        expect(view).toEqual(await here.appCostLimitView());

        // Written after that read: the task alone reaches $54.17.
        spend("alone", 8.37, AT - 1_000);
        onParent.mockClear();
        expect((await background.appCostLimitView()).recent).toEqual({
          asked: 3,
          tasks: 3,
          days: 30,
        });
        limit.current = { none: true };
        expect((await background.appCostLimitView()).recent).toEqual({
          asked: 0,
          tasks: 3,
          days: 30,
        });
        expect(onParent).not.toHaveBeenCalled();
      } finally {
        limit.current = { usd: 50 };
        now.mockRestore();
        vi.restoreAllMocks();
        await reader.dispose();
        db.close();
      }
    });

    it("counts them on the core's thread when the record process cannot answer", async () => {
      const dir = scratchDir("infinitary-record-cost-limit-failed-");
      const { db } = costLedger(dir);
      // A record the process cannot open: its read fails as a stopped process's would.
      const reader = new RecordReader(forkChildProcess(entry), join(dir, "missing.db"));
      const now = vi.spyOn(Date, "now").mockReturnValue(AT);
      const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const onParent = vi.spyOn(CostLimitStore.prototype, "recent");
        const view = await homeUsage(db, { ...facts, records: reader }).appCostLimitView();
        expect(view).toEqual({ limit: { usd: 50 }, recent: { asked: 2, tasks: 3, days: 30 } });
        expect(onParent).toHaveBeenCalledTimes(1);
        expect(warned).toHaveBeenCalledTimes(1);
      } finally {
        now.mockRestore();
        vi.restoreAllMocks();
        await reader.dispose();
        db.close();
      }
    });
  });

  // INF-14715's plan, part record-reads-lighter: the process goes when idle,
  // and allowance readings come five minutes apart, so each would otherwise
  // reach a fresh process that starts the cycle again and never learns a price.
  it("learns an allowance price across a reading that reaches a process started again after the idle spell", async () => {
    const dir = scratchDir("infinitary-record-idle-");
    const db = openDatabase(dir);
    const reader = new RecordReader(forkChildProcess(entry), join(dir, "firstmate.db"), {
      ...RECORD_READER_TIMEOUTS,
      idleMs: 50,
    });
    const gone = (pid: number) => {
      try {
        process.kill(pid, 0);
        return false;
      } catch {
        return true;
      }
    };
    try {
      const settings = new SettingsStore(db);
      const scores = new PlacedWorkScores(db, settings, (input) => reader.placed(input));
      scores.observe("mini", snapshot(AT - 1000, [row("grok", "mini-grok", 22)]));
      await scores.prepare([], AT - 1000);
      const first = reader.pid;
      if (!first) throw new Error("the first reading started no process");
      await expect.poll(() => reader.pid === undefined && gone(first)).toBe(true);

      new UsageStore(db).record({
        taskId: FIRSTMATE_USAGE_TASK_ID,
        accountId: "mini-grok",
        model: GROK,
        usage: { cost: 60, costSource: "listed-prices" },
        at: AT - 500,
      });
      scores.observe("mini", snapshot(AT, [row("grok", "mini-grok", 19)]));
      await scores.prepare([], AT);
      expect(reader.pid).toBeDefined();
      expect(reader.pid).not.toBe(first);
      // Three points dropped over $60 since the first reading.
      expect(Object.values(settings.getAllowancePrices())).toEqual([3 / 60]);
    } finally {
      await reader.dispose();
      db.close();
    }
  });

  // INF-17246: an agent's by-key task read parsed the crewmate's sessions on
  // the core's thread; on the captain's record those run to hundreds of MB.
  it("answers a long session's turns in the record process, a step at a time, while the parent's event loop continues", async () => {
    const dir = scratchDir("infinitary-record-turns-");
    const db = openDatabase(dir);
    const reader = new RecordReader(forkChildProcess(entry), join(dir, "firstmate.db"));
    let progress: ReturnType<typeof setImmediate> | undefined;
    try {
      const path = join(dir, "harbour.jsonl");
      const line = (seconds: number, role: string, text: string) =>
        `${JSON.stringify({
          type: "message",
          timestamp: new Date(AT + seconds * 1000).toISOString(),
          message: { role, content: [{ type: "text", text }] },
        })}\n`;
      // Longer than one step (`SESSION_STEP_BYTES`, 16 MB): 20 answers of 1 MB, a minute apart.
      const survey = "East quay 4.2 m, bar 2.9 m. ".repeat(38_000);
      writeFileSync(
        path,
        [
          `${JSON.stringify({ type: "session", version: 3, id: "pi-harbour", cwd: "/work/harbour" })}\n`,
          line(0, "user", "Chart the harbour's soundings."),
          ...Array.from({ length: 20 }, (_, index) => line(60 * (index + 1), "toolResult", survey)),
          line(1_800, "user", "Use the lowest astronomical tide."),
          line(1_860, "assistant", "Switched the datum."),
        ].join(""),
      );
      let parentTurns = 0;
      const tick = () => {
        parentTurns++;
        progress = setImmediate(tick);
      };
      progress = setImmediate(tick);
      expect(await reader.sessionTurns(path)).toEqual({ more: true });
      expect(await reader.sessionTurns(path)).toMatchObject({
        more: false,
        turns: [
          { from: AT, to: AT + 1_200_000 },
          { from: AT + 1_800_000, to: AT + 1_860_000 },
        ],
      });
      expect(parentTurns).toBeGreaterThan(0);
      expect(await reader.sessionTurns(join(dir, "gone.jsonl"))).toEqual({
        more: false,
        file: null,
        turns: [],
      });
    } finally {
      clearImmediate(progress);
      await reader.dispose();
      db.close();
    }
  });

  it("rejects pending reads on shutdown instead of running them on the parent's thread", async () => {
    const dir = scratchDir("infinitary-record-shutdown-");
    const db = openDatabase(dir);
    const reader = new RecordReader(forkChildProcess(entry), join(dir, "firstmate.db"));
    const read = reader.tasks({ limit: 1, skip: 0 });
    const pid = reader.pid;
    reader.dispose();
    await expect(read).rejects.toThrow("shut down");
    await expect(reader.tasks({ limit: 1, skip: 0 })).rejects.toThrow("unavailable");
    if (pid)
      await expect
        .poll(() => {
          try {
            process.kill(pid, 0);
            return true;
          } catch {
            return false;
          }
        })
        .toBe(false);
    db.close();
  });
});
