/**
 * A lane holding thousands of undelivered rows, as a repeated wake can leave
 * behind (docs/inbox.md): the reads that skip a crash-held lane list the rows
 * the rule names, and look the hold up once per read rather than once per row.
 */
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import type { AppDatabase } from "./db";
import { INBOX_ATTEMPT_MAX, InboxStore } from "./inboxStore";

const NOW = 1_000_000;
const MARKS = [null, 1] as const;

type Raw = {
  id: number;
  recipient: string;
  created_at: number;
  delivered_at: number | null;
  escalated_at: number | null;
  stuck_at: number | null;
  stuck_crashes: number | null;
  attempts: number;
  last_attempt_at: number | null;
  next_attempt_at: number | null;
};

const waits = (row: Raw) =>
  row.delivered_at === null && row.escalated_at === null && row.stuck_at === null;

/** When a row was last created, tried or due. */
const touched = (row: Raw) =>
  Math.max(row.created_at, row.last_attempt_at ?? 0, row.next_attempt_at ?? 0);

/** The rule in words, worked out apart from the store's SQL. */
function expected(db: AppDatabase, recipient: string): Raw[] {
  const lane = (db.prepare("SELECT * FROM inbox ORDER BY id").all() as Raw[]).filter(
    (row) => row.recipient === recipient,
  );
  const held = lane.some(
    (row) =>
      row.stuck_crashes !== null &&
      row.stuck_at !== null &&
      row.delivered_at === null &&
      row.escalated_at === null,
  );
  return held ? [] : lane.filter((row) => waits(row) && row.attempts < INBOX_ATTEMPT_MAX);
}

function put(db: AppDatabase, inbox: InboxStore, recipient: string, marks: Partial<Raw>): void {
  const id = inbox.enqueue(recipient, "guidance");
  for (const [column, value] of Object.entries(marks))
    db.prepare(`UPDATE inbox SET ${column} = ? WHERE id = ?`).run(value, id);
}

describe("the reads that skip a crash-held lane", () => {
  it("list the rows the rule names for every mix of a row's marks, one lane never holding another", () => {
    const db = freshDatabase();
    const inbox = new InboxStore(db, { now: () => NOW });
    const lanes: { lane: string; alone: boolean }[] = [];
    let held = 0;
    let listedAlone = 0;
    // Each mix once beside a fresh row and once alone, where the lane lists a row only if the mix does.
    for (const alone of [false, true])
      for (const delivered_at of MARKS)
        for (const escalated_at of MARKS)
          for (const stuck_at of MARKS)
            for (const stuck_crashes of MARKS)
              for (const attempts of [0, INBOX_ATTEMPT_MAX])
                for (const next_attempt_at of [null, NOW + 1]) {
                  const lane = `task-${lanes.length}`;
                  lanes.push({ lane, alone });
                  if (!alone) put(db, inbox, lane, {});
                  put(db, inbox, lane, {
                    delivered_at,
                    escalated_at,
                    stuck_at,
                    stuck_crashes,
                    attempts,
                    next_attempt_at,
                  });
                }
    for (const { lane, alone } of lanes) {
      const rows = expected(db, lane);
      if (!alone && rows.length === 0) held += 1;
      if (alone && rows.length > 0) listedAlone += 1;
      const ids = rows.map((row) => row.id);
      const due = rows.filter((row) => (row.next_attempt_at ?? 0) <= NOW).map((row) => row.id);
      const since = (after: number) =>
        inbox.deliverable(lane, INBOX_ATTEMPT_MAX, after).map((row) => row.id);
      expect(inbox.deliverable(lane, INBOX_ATTEMPT_MAX).map((row) => row.id)).toEqual(ids);
      expect(inbox.hasDeliverable(lane, INBOX_ATTEMPT_MAX)).toBe(ids.length > 0);
      expect(
        inbox.pending(lane, NOW, { maxAttempts: INBOX_ATTEMPT_MAX }).map((row) => row.id),
      ).toEqual(due);
      expect(since(0)).toEqual(ids);
      expect(since(NOW)).toEqual(rows.filter((row) => touched(row) > NOW).map((row) => row.id));
    }
    // Only an unanswered crash hold empties a lane that has a fresh row.
    expect(held).toBe(4);
    // Alone, a row is listed only undelivered, not escalated, not stuck and with attempts left.
    expect(listedAlone).toBe(4);
    db.close();
  });

  it("look the hold up once per read, never once per row", () => {
    const db = freshDatabase();
    const reads: string[] = [];
    const prepare = db.prepare.bind(db);
    db.prepare = ((sql: string) => {
      if (sql.includes("inbox held")) reads.push(sql);
      return prepare(sql);
    }) as typeof db.prepare;
    const inbox = new InboxStore(db, { now: () => NOW });
    inbox.pending("task-1", NOW);
    inbox.pending("task-1", NOW, { maxAttempts: INBOX_ATTEMPT_MAX });
    inbox.deliverable("task-1", INBOX_ATTEMPT_MAX);
    inbox.deliverable("task-1", INBOX_ATTEMPT_MAX, 0);
    inbox.hasDeliverable("task-1", INBOX_ATTEMPT_MAX);
    expect(reads).toHaveLength(5);
    for (const sql of reads) {
      const plan = prepare(`EXPLAIN QUERY PLAN ${sql}`).all(
        ...Array(sql.split("?").length - 1).fill(1),
      ) as { detail: string }[];
      const steps = plan.map((step) => step.detail).join("\n");
      expect(steps).toContain("SCALAR SUBQUERY");
      expect(steps).not.toContain("CORRELATED");
    }
    db.close();
  });
});
