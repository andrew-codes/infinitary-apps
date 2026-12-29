import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SqlRows, SqlValue } from "@shared/personal/contracts";
import { decode, encode } from "@toon-format/toon";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { boundParams, servedSqlRows, writeSqlRows } from "./agentSqlAnswers";

/**
 * INF-16650's plan, part 1 (`agent-sql`): an agent's query answer shows at
 * most 8,000 characters, cut at a whole row, each cell cut at 300 characters
 * naming its length, and help naming GROUP BY, LIMIT with OFFSET and --out
 * when cut; a crewmate's --out writes every row the engine answered. The
 * numbers are typed from that plan, never read from the code under test.
 */
const SERVED = 8_000;
const CELL = 300;

/** Rows shaped as the record's views answer them: a key, a title, a time and a count. */
function taskRows(count: number, titleLength: number, truncated = false): SqlRows {
  const rows: Record<string, SqlValue>[] = [];
  for (let i = 0; i < count; i++) {
    const words = `Fix the merge card's checks line for batch ${i} `;
    rows.push({
      key: `INF-${16_000 + i}`,
      title: words.repeat(Math.ceil(titleLength / words.length)).slice(0, titleLength),
      closed_at: 1_797_000_000_000 + i * 60_000,
      turns: i % 7,
    });
  }
  return { columns: ["key", "title", "closed_at", "turns"], rows, truncated, elapsedMs: 12 };
}

function cellAsServed(value: SqlValue): SqlValue {
  if (typeof value !== "string" || value.length <= CELL) return value;
  return `${value.slice(0, CELL)}… (cut; ${value.length} characters)`;
}

type Served = {
  columns: string[];
  row_count: number;
  shown_rows?: number;
  engine_cut: boolean;
  rows: Record<string, SqlValue>[] | string;
  help?: string[];
};

describe("an agent's query answer", () => {
  it("shows the most whole rows that fit 8,000 characters, each cell cut at 300, for every row count up to 2,000 and every title length near the cuts", () => {
    // Bounded check: every row count 0-60, then 2,000, by every title length
    // around the cell cut and the served size.
    const counts = [...Array.from({ length: 61 }, (_, i) => i), 2_000];
    const lengths = [0, 1, 40, 299, 300, 301, 1_000, 7_990, 9_000];
    let cases = 0;
    for (const count of counts) {
      for (const length of lengths) {
        for (const seat of ["crewmate", "firstmate"] as const) {
          for (const truncated of [false, true]) {
            cases++;
            const rows = taskRows(count, length, truncated);
            const text = servedSqlRows(rows, seat);
            const label = `${count} rows, titles ${length}, ${seat}, cut ${truncated}`;
            expect(text.length, label).toBeLessThanOrEqual(SERVED);
            const served = decode(text) as Served;
            expect(served.row_count, label).toBe(count);
            expect(served.engine_cut, label).toBe(truncated);
            const shown = Array.isArray(served.rows) ? served.rows : [];
            if (count === 0) expect(served.rows, label).toBe("0 rows");
            // A prefix of whole rows, each cell as served.
            expect(shown, label).toEqual(
              rows.rows
                .slice(0, shown.length)
                .map((row) =>
                  Object.fromEntries(Object.entries(row).map(([k, v]) => [k, cellAsServed(v)])),
                ),
            );
            if (shown.length < count) {
              expect(served.shown_rows, label).toBe(shown.length);
              const help = (served.help ?? []).join(" ");
              for (const named of ["GROUP BY", "LIMIT", "OFFSET", "--out"]) {
                expect(help, label).toContain(named);
              }
              // One more whole row would not have fit.
              const next = rows.rows[shown.length] as Record<string, SqlValue>;
              const more = {
                ...served,
                shown_rows: shown.length + 1,
                rows: [
                  ...shown,
                  Object.fromEntries(Object.entries(next).map(([k, v]) => [k, cellAsServed(v)])),
                ],
              };
              expect(`${encode(more)}\n`.length, label).toBeGreaterThan(SERVED);
            } else {
              expect(served.shown_rows, label).toBeUndefined();
            }
          }
        }
      }
    }
    expect(cases).toBe(62 * 9 * 2 * 2);
  });

  it("binds a plain number as a number and anything else as text", () => {
    expect(boundParams(["7", "-1.5", "0", "007", "1e3", "INF-12", "", " 7"])).toEqual([
      7,
      -1.5,
      0,
      "007",
      "1e3",
      "INF-12",
      "",
      " 7",
    ]);
  });
});

describe("a crewmate's --out", () => {
  it("writes every row the engine answered as JSON lines, for every row count up to 2,000", async () => {
    const copy = scratchDir("infinitary-sql-out-");
    for (const count of [0, 1, 2, 3, 59, 2_000]) {
      for (const length of [0, 301, 9_000]) {
        const rows = taskRows(count, length);
        const answer = decode(
          await writeSqlRows(rows, `exports/merged-${count}-${length}.jsonl`, {
            cwd: copy,
            roots: [copy],
          }),
        ) as { out: string; row_count: number; bytes: number };
        const written = readFileSync(answer.out, "utf8");
        const lines = written.split("\n").filter((line) => line.length > 0);
        expect(lines.map((line) => JSON.parse(line))).toEqual(rows.rows);
        expect(answer.row_count).toBe(count);
        expect(answer.bytes).toBe(Buffer.byteLength(written));
      }
    }
  });

  it("writes nowhere but the working copy or the temporary folder, and never through a link", async () => {
    const copy = scratchDir("infinitary-sql-out-copy-");
    const temp = scratchDir("infinitary-sql-out-temp-");
    const elsewhere = scratchDir("infinitary-sql-out-elsewhere-");
    mkdirSync(join(copy, "real"), { recursive: true });
    symlinkSync(elsewhere, join(copy, "leads-out"));
    writeFileSync(join(elsewhere, "target.jsonl"), "kept\n");
    symlinkSync(join(elsewhere, "target.jsonl"), join(copy, "link.jsonl"));
    const rows = taskRows(3, 10);
    const places = { cwd: copy, roots: [copy, temp] };
    for (const out of [
      join(elsewhere, "a.jsonl"),
      "../a.jsonl",
      "leads-out/a.jsonl",
      "leads-out/new/a.jsonl",
      "link.jsonl",
      "real",
    ]) {
      await expect(writeSqlRows(rows, out, places), out).rejects.toThrow(/--out names a file/);
    }
    expect(readFileSync(join(elsewhere, "target.jsonl"), "utf8")).toBe("kept\n");
    expect(existsSync(join(elsewhere, "new"))).toBe(false);
    const inTemp = decode(await writeSqlRows(rows, join(temp, "rows.jsonl"), places)) as {
      out: string;
    };
    expect(readFileSync(inTemp.out, "utf8").split("\n").filter(Boolean)).toHaveLength(3);
  });
});
