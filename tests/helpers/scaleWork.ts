import { CustomApiCatalog } from "@core/pi/customApiModels";
import { cardObservationPayloadSchemas } from "@shared/cards";
import Database from "better-sqlite3";
import { vi } from "vitest";
import { recordedStatements } from "./statementCheck";
import { watchStatements } from "./statementRuns";

const empty = () => ({
  runs: 0,
  rows: 0,
  prepares: 0,
  parses: 0,
  checks: 0,
  catalogs: 0,
  bytes: 0,
});
type Work = ReturnType<typeof empty>;
type Reading = {
  shown: number;
  work: Work;
  statements: Map<string, { runs: number; rows: number }>;
};
type Readings = Record<string, Reading>;

export function scaleMeter(db: Database.Database) {
  const readings: Readings = {};
  let current: Work | undefined;
  const catalogs = (count: number) => {
    if (current) current.catalogs += count;
  };
  const payload = (data: unknown) => {
    if (current) current.bytes += Buffer.byteLength(JSON.stringify(data));
  };
  async function measure(trigger: string, run: () => number | Promise<number>) {
    const work = empty();
    const statements: Reading["statements"] = new Map();
    const restore = watchStatements(db.prepare("SELECT 1"), ({ source, rows }) => {
      const count = statements.get(source) ?? { runs: 0, rows: 0 };
      count.runs++;
      count.rows += rows.length;
      statements.set(source, count);
      work.runs++;
      work.rows += rows.length;
    });
    const prepares = vi.spyOn(Database.prototype, "prepare");
    const parses = vi.spyOn(JSON, "parse");
    const models = vi.spyOn(CustomApiCatalog.prototype, "models");
    const checks = Object.values(cardObservationPayloadSchemas).flatMap((schema) => [
      vi.spyOn(schema, "safeParse"),
      vi.spyOn(schema, "parse"),
    ]);
    try {
      current = work;
      const shown = await run();
      work.prepares = prepares.mock.calls.length;
      work.parses = parses.mock.calls.length;
      work.catalogs += models.mock.calls.length;
      work.checks = checks.reduce((sum, spy) => sum + spy.mock.calls.length, 0);
      if (!shown || !Object.values(work).some(Boolean))
        throw new Error(`${trigger} did no measured work`);
      readings[trigger] = { shown, work, statements };
    } finally {
      current = undefined;
      restore();
      prepares.mockRestore();
      parses.mockRestore();
      models.mockRestore();
      for (const check of checks) check.mockRestore();
    }
  }
  return { readings, measure, payload, catalogs };
}

// Main's live-work exceptions. A repair removes its entry; no new trigger or
// higher count belongs here. The closed-history comparison uses none of them.
type Debt = { owner: `INF-${number}`; rows: number; runs?: number };
export const liveDebt: Record<string, Debt> = {};

// A different query plan can replace several reads with one. Compare the
// trigger as a whole, then use individual statements to explain growth.
// Bytes and JSON.parse calls are diagnostic: a longer task key takes more
// bytes, and the first trigger to load a module also parses its metadata.
export function growth(before: Readings, after: Readings, debt: Record<string, Debt> = {}) {
  const found: Record<string, unknown> = {};
  const unused = new Set(Object.keys(debt));
  for (const [trigger, next] of Object.entries(after)) {
    const base = before[trigger]!;
    const moved: Record<string, number[]> = {};
    const known = debt[trigger];
    for (const metric of ["rows", "runs", "prepares", "checks", "catalogs"] as const) {
      const count = next.work[metric];
      const was = base.work[metric];
      const ceiling = metric === "rows" || metric === "runs" ? known?.[metric] : undefined;
      const grew = count * base.shown > was * next.shown;
      if (metric === "rows" && grew) unused.delete(trigger);
      if (ceiling !== undefined ? count > ceiling : grew) moved[metric] = [was, count];
    }
    if (!Object.keys(moved).length) continue;
    const queries = [...next.statements].flatMap(([sql, count]) => {
      const was = base.statements.get(sql) ?? { runs: 0, rows: 0 };
      if (count.rows <= was.rows && count.runs <= was.runs) return [];
      return [
        { sql: sql.replace(/\s+/g, " ").trim(), at: recordedStatements().get(sql), was, count },
      ];
    });
    found[trigger] = { known, shown: [base.shown, next.shown], moved, queries };
  }
  for (const trigger of unused) found[trigger] = { remove: debt[trigger] };
  return found;
}
