import type { WorkShape } from "@shared/routingPolicy";
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { readsRowsOf } from "../../../tests/helpers/statementPlans";
import { selectTasks } from "../storage/taskSelection";
import { FIRSTMATE_USAGE_TASK_ID, UsageStore } from "../storage/usageStore";
import { seedTask } from "./seedTask";
import { queryTasksAsync, type TaskQueryResult } from "./taskQuery";
import { TaskService } from "./taskService";
import type { WindowTokens } from "./taskWindow";

// INF-16678's approved plan, part review-window-reads: a window's rows carry
// "token use and estimated cost by model from the usage ledger", a summary
// adds "token use by project, rule, model and the first mate's own turns",
// and "its token totals equal the ledger's for that window". The rule, in
// one sentence: every total a window read gives - the whole window, each
// project, rule, model, the first mate and each task - is the sum of the
// ledger rows dated inside the window that belong to it, both ends
// included, with cost summed over the priced rows alone.

/** A small seeded generator (mulberry32), so every run tries the same cases. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(next: () => number, items: readonly T[]): T =>
  items[Math.floor(next() * items.length)] as T;

const HOUR = 3_600_000;
const SINCE = Date.parse("2026-12-14T09:00:00.000Z");
const UNTIL = Date.parse("2026-12-21T09:00:00.000Z");
const MODELS = [
  { provider: "anthropic", id: "claude-opus-5-6" },
  { provider: "anthropic", id: "claude-haiku-5-5" },
  { provider: "openai-codex", id: "gpt-5.3-codex" },
] as const;

/** One ledger row as the test wrote it, the expectation's only input. */
type Written = {
  taskId: string;
  provider: string;
  model: string;
  at: number;
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  cost?: number;
  costSource?: "listed-prices" | "reported";
};

/** Sums written rows as the ledger defines a priced row: a positive cost, or a zero listed prices worked out. */
function sum(rows: readonly Written[]): WindowTokens {
  const priced = rows.filter(
    (row) =>
      row.cost !== undefined &&
      (row.cost > 0 || (row.cost === 0 && row.costSource === "listed-prices")),
  );
  return {
    input: rows.reduce((total, row) => total + (row.input ?? 0), 0),
    output: rows.reduce((total, row) => total + (row.output ?? 0), 0),
    cache_read: rows.reduce((total, row) => total + (row.cacheRead ?? 0), 0),
    cache_write: rows.reduce((total, row) => total + (row.cacheWrite ?? 0), 0),
    cost: priced.length === 0 ? null : priced.reduce((total, row) => total + (row.cost ?? 0), 0),
    records: rows.length,
  };
}

function groups<K>(rows: readonly Written[], keyOf: (row: Written) => K | undefined) {
  const out = new Map<K, Written[]>();
  for (const row of rows) {
    const key = keyOf(row);
    if (key === undefined) continue;
    out.set(key, [...(out.get(key) ?? []), row]);
  }
  return out;
}

const tokensOf = (row: WindowTokens): WindowTokens => ({
  input: row.input,
  output: row.output,
  cache_read: row.cache_read,
  cache_write: row.cache_write,
  cost: row.cost,
  records: row.records,
});

function world() {
  const db = freshDatabase();
  let clock = SINCE + HOUR;
  const tasks = new TaskService({ db, strict: true, now: () => clock });
  tasks.projects.ensureForRepo({ id: "infinitary", name: "Infinitary" }, "INF");
  tasks.projects.ensureForRepo({ id: "nimbus", name: "nimbus-api" }, "NIM");
  const usage = new UsageStore(db);
  const read = (): Promise<TaskQueryResult> =>
    queryTasksAsync(
      tasks,
      { since: SINCE, until: UNTIL, limit: 100, snapshot: true },
      undefined,
      undefined,
      undefined,
      { windowUsage: async (window) => usage.windowUsage(window) },
    );
  const at = (moment: number) => {
    clock = moment;
  };
  return { db, tasks, usage, read, at };
}

describe("a review window's token use", () => {
  it("equals the ledger's own rows inside the window, by project, rule, model, first mate and task (seed 16693)", async () => {
    const next = seededRandom(16693);
    const CASES = 60;
    for (let run = 0; run < CASES; run++) {
      const { db, tasks, usage, read } = world();
      try {
        const projectOf = new Map<string, string>();
        const ruleOf = new Map<string, string>();
        const count = 1 + Math.floor(next() * 7);
        for (let index = 0; index < count; index++) {
          const id = `t${index}`;
          const project = pick(next, ["INF", "NIM"] as const);
          seedTask(tasks, {
            id,
            title: `Review the ${id} report`,
            repoId: project === "INF" ? "infinitary" : "nimbus",
            status: "idle",
          });
          projectOf.set(id, project);
          const roll = next();
          if (roll < 0.6) {
            const rule = roll < 0.3 ? "r-weekly-review" : "r-nightly-audit";
            tasks.capture.saveOrigin(id, {
              kind: "automation",
              ruleId: rule,
              name: rule === "r-weekly-review" ? "Weekly review" : "Nightly audit",
            });
            ruleOf.set(id, rule);
          }
        }
        const owners = [...projectOf.keys(), FIRSTMATE_USAGE_TASK_ID, "question-about-none"];
        const written: Written[] = [];
        const rows = Math.floor(next() * 40);
        for (let index = 0; index < rows; index++) {
          const model = pick(next, MODELS);
          const roll = next();
          const moment =
            roll < 0.1
              ? SINCE
              : roll < 0.2
                ? UNTIL
                : roll < 0.27
                  ? SINCE - 1
                  : roll < 0.34
                    ? UNTIL + 1
                    : SINCE - 24 * HOUR + Math.floor(next() * (UNTIL - SINCE + 48 * HOUR));
          const count = () => (next() < 0.2 ? undefined : Math.floor(next() * 50_000));
          const price = next();
          const row: Written = {
            taskId: pick(next, owners),
            provider: model.provider,
            model: model.id,
            at: moment,
            ...{ input: count(), output: count(), cacheRead: count(), cacheWrite: count() },
            // Eighths of a dollar add exactly, so totals compare equal in any order.
            ...(price < 0.4
              ? { cost: Math.floor(next() * 40) / 8, costSource: "listed-prices" as const }
              : price < 0.55
                ? { cost: 0, costSource: "listed-prices" as const }
                : price < 0.7
                  ? { cost: 0, costSource: "reported" as const }
                  : price < 0.8
                    ? { cost: 0.375, costSource: "reported" as const }
                    : {}),
          };
          written.push(row);
          usage.record({
            taskId: row.taskId,
            model: { provider: row.provider, id: row.model },
            at: row.at,
            usage: {
              ...(row.input !== undefined ? { input: row.input } : {}),
              ...(row.output !== undefined ? { output: row.output } : {}),
              ...(row.cacheRead !== undefined ? { cacheRead: row.cacheRead } : {}),
              ...(row.cacheWrite !== undefined ? { cacheWrite: row.cacheWrite } : {}),
              ...(row.cost !== undefined ? { cost: row.cost, costSource: row.costSource } : {}),
            },
          });
        }
        const inside = written.filter((row) => row.at >= SINCE && row.at <= UNTIL);
        const result = await read();
        const summary = result.summary;
        const label = `case ${run}`;
        expect(summary, label).toBeDefined();
        if (!summary) continue;
        expect(tokensOf(summary.tokens), label).toEqual(sum(inside));
        expect(tokensOf(summary.first_mate), label).toEqual(
          sum(inside.filter((row) => row.taskId === FIRSTMATE_USAGE_TASK_ID)),
        );
        const elsewhere = inside.filter((row) => row.taskId === "question-about-none");
        expect(summary.other && tokensOf(summary.other), label).toEqual(
          elsewhere.length > 0 ? sum(elsewhere) : undefined,
        );
        const byProject = groups(inside, (row) => projectOf.get(row.taskId));
        expect(
          Object.fromEntries(summary.by_project.map((row) => [row.project, tokensOf(row)])),
          label,
        ).toEqual(Object.fromEntries([...byProject].map(([key, part]) => [key, sum(part)])));
        const byRule = groups(inside, (row) => ruleOf.get(row.taskId));
        expect(
          Object.fromEntries(summary.by_rule.map((row) => [row.rule, tokensOf(row)])),
          label,
        ).toEqual(Object.fromEntries([...byRule].map(([key, part]) => [key, sum(part)])));
        const byModel = groups(inside, (row) => `${row.provider}/${row.model}`);
        expect(
          Object.fromEntries(
            summary.by_model.map((row) => [`${row.provider}/${row.model}`, tokensOf(row)]),
          ),
          label,
        ).toEqual(Object.fromEntries([...byModel].map(([key, part]) => [key, sum(part)])));
        // Each task's row: its own rows inside the window, and the same by model.
        const byTask = groups(inside, (row) =>
          projectOf.has(row.taskId) ? row.taskId : undefined,
        );
        expect(result.rows.map((row) => row.task_id).sort(), label).toEqual(
          [...projectOf.keys()].sort(),
        );
        for (const row of result.rows) {
          const own = byTask.get(row.task_id);
          expect(row.usage && tokensOf(row.usage), `${label} ${row.task_id}`).toEqual(
            own ? sum(own) : undefined,
          );
          const ownModels = groups(own ?? [], (part) => `${part.provider}/${part.model}`);
          expect(
            Object.fromEntries(
              (row.usage?.models ?? []).map((part) => [
                `${part.provider}/${part.model}`,
                tokensOf(part),
              ]),
            ),
            `${label} ${row.task_id}`,
          ).toEqual(Object.fromEntries([...ownModels].map(([key, part]) => [key, sum(part)])));
          expect(row.rule?.id, `${label} ${row.task_id}`).toBe(ruleOf.get(row.task_id));
        }
      } finally {
        db.close();
      }
    }
  });

  // INF-16678's plan names "the automation rule its work came from" on a row and token use "by
  // rule" in the summary. The totals read every task's rule in one statement (`firstRunsOf`,
  // INF-17247) and a row reads its own (`windowRuleOf`), so the two must name the same rule: a
  // task's first run note's, else, for a program's part, its program's.
  it("counts each task under the rule its row names, a program's part under its program's (seed 17247)", async () => {
    const next = seededRandom(17247);
    const RULES = {
      "r-weekly-review": "Weekly review",
      "r-nightly-audit": "Nightly audit",
      "r-unnamed": undefined,
    } as const;
    const rules = Object.keys(RULES) as (keyof typeof RULES)[];
    for (let run = 0; run < 60; run++) {
      const { db, tasks, usage, read } = world();
      try {
        const ruleOf = new Map<string, keyof typeof RULES>();
        const input = new Map<string, number>();
        const count = 2 + Math.floor(next() * 8);
        for (let index = 0; index < count; index++) {
          const id = `t${index}`;
          const parentId = index > 0 && next() < 0.7 ? `t${Math.floor(next() * index)}` : undefined;
          const part = parentId !== undefined && next() < 0.7;
          seedTask(tasks, {
            id,
            title: `Check the ${id} package`,
            repoId: "infinitary",
            status: "idle",
            ...(parentId ? { parentId } : {}),
            ...(part
              ? {
                  shape: {
                    kind: "chore",
                    program_part: { call: index, hash: `h${index}`, label: "check" },
                  } as WorkShape,
                }
              : {}),
          });
          const inherited = part ? ruleOf.get(parentId) : undefined;
          if (inherited) ruleOf.set(id, inherited);
          if (next() < 0.4) {
            const origin = pick(next, rules);
            const name = RULES[origin];
            tasks.capture.saveOrigin(id, {
              kind: "automation",
              ruleId: origin,
              ...(name ? { name } : {}),
            });
            ruleOf.set(id, origin);
          }
          const tokens = 1 + Math.floor(next() * 50_000);
          input.set(id, tokens);
          usage.record({
            taskId: id,
            model: MODELS[0],
            at: SINCE + index * HOUR,
            usage: { input: tokens },
          });
        }
        const result = await read();
        const label = `case ${run}`;
        expect(
          Object.fromEntries(result.rows.map((row) => [row.task_id, row.rule])),
          label,
        ).toEqual(
          Object.fromEntries(
            [...input.keys()].map((id) => {
              const rule = ruleOf.get(id);
              const name = rule && RULES[rule];
              return [id, rule && { id: rule, ...(name ? { name } : {}) }];
            }),
          ),
        );
        const totals = new Map<string, number>();
        for (const [id, rule] of ruleOf)
          totals.set(rule, (totals.get(rule) ?? 0) + (input.get(id) ?? 0));
        expect(
          Object.fromEntries(
            (result.summary?.by_rule ?? []).map((row) => [row.rule, [row.name, row.input]]),
          ),
          label,
        ).toEqual(
          Object.fromEntries(
            [...totals].map(([rule, tokens]) => [
              rule,
              [RULES[rule as keyof typeof RULES], tokens],
            ]),
          ),
        );
      } finally {
        db.close();
      }
    }
  });

  it("gives a later page's rows the same token use the first page would", async () => {
    const { db, tasks, usage, at } = world();
    try {
      for (let index = 0; index < 5; index++) {
        at(SINCE + index * HOUR);
        seedTask(tasks, {
          id: `t${index}`,
          title: `Review ${index}`,
          repoId: "infinitary",
          status: "idle",
        });
        usage.record({
          taskId: `t${index}`,
          model: { provider: "anthropic", id: "claude-opus-5-6" },
          at: SINCE + index * HOUR,
          usage: { input: 1000 + index, output: 10, cost: 0.25, costSource: "listed-prices" },
        });
      }
      const reach = {
        windowUsage: async (window: Parameters<UsageStore["windowUsage"]>[0]) =>
          usage.windowUsage(window),
      };
      const page = await queryTasksAsync(
        tasks,
        { since: SINCE, until: UNTIL, ids: ["t3", "t1"] },
        undefined,
        undefined,
        undefined,
        reach,
      );
      expect(page.summary).toBeUndefined();
      expect(page.rows.map((row) => [row.task_id, row.usage?.input, row.usage?.cost])).toEqual([
        ["t3", 1003, 0.25],
        ["t1", 1001, 0.25],
      ]);
    } finally {
      db.close();
    }
  });
});

// INF-17287: a window's selection and totals read every task row it touched, 82 MB of a real record in
// scattered pages, so with none of them cached they took up to 8.1 s of the record process's 10 s.
describe("what a review window reads of each task it holds", () => {
  it("comes from the covering indexes, never from the tasks' own rows", () => {
    const { db, tasks, usage, at } = world();
    try {
      at(SINCE + HOUR);
      const { id, projectId } = seedTask(tasks, {
        id: "nightly-audit",
        title: "Review the nightly audit",
        repoId: "infinitary",
        status: "idle",
      });
      usage.record({
        taskId: id,
        model: { provider: "anthropic", id: "claude-opus-5-6" },
        at: SINCE + HOUR,
        usage: { input: 1_000, cost: 0.25, costSource: "listed-prices" },
      });
      const seen = new Set<string>();
      const prepare = db.prepare;
      db.prepare = ((sql: string) => {
        seen.add(sql);
        return prepare.call(db, sql);
      }) as typeof db.prepare;
      const window = { since: SINCE, until: UNTIL };
      for (const project of [{}, { projectId }])
        expect(selectTasks(db, { ...window, ...project, limit: 30, skip: 0 }).ids).toEqual([id]);
      expect(usage.windowUsage({ ...window, taskIds: [id], totals: true }).totals).toMatchObject({
        by_project: [{ project: "INF", input: 1_000 }],
      });
      db.prepare = prepare;
      const ofTasks = [...seen].filter((sql) => /\b(tasks|task_records)\b/.test(sql));
      // The two selections, then each task's project and its program's parent.
      expect(ofTasks).toHaveLength(4);
      expect(ofTasks.filter((sql) => readsRowsOf(db, "tasks", sql))).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe("a review window's task rows", () => {
  it("carry the decisions made inside the window with the choice and answers, and the rule", async () => {
    const { db, tasks, read, at } = world();
    try {
      at(SINCE - 2 * HOUR);
      seedTask(tasks, {
        id: "audit",
        title: "Check package versions",
        repoId: "infinitary",
        status: "idle",
      });
      tasks.capture.saveOrigin("audit", {
        kind: "automation",
        ruleId: "r-nightly-audit",
        name: "Nightly product audit",
      });
      tasks.capture.recordCardResolved("audit", {
        cardId: "plan-old",
        title: "Plan for the version bump",
        action: "Approve and build",
        actor: "captain",
      });
      at(SINCE + 5 * HOUR);
      tasks.capture.recordCardResolved("audit", {
        cardId: "merge",
        title: "Bump the package versions",
        action: "merge",
        actor: "captain",
        answers: [{ name: "release", values: ["next-alpha"], changed: true }],
      });
      const row = (await read()).rows.find((entry) => entry.task_id === "audit");
      expect(row?.rule).toEqual({ id: "r-nightly-audit", name: "Nightly product audit" });
      expect(row?.decisions?.map((decision) => decision.at)).toEqual([
        new Date(SINCE + 5 * HOUR).toISOString(),
      ]);
      expect(row?.decisions?.[0]?.data).toMatchObject({
        action: "merge",
        answers: [{ name: "release", values: ["next-alpha"], changed: true }],
      });
    } finally {
      db.close();
    }
  });
});
