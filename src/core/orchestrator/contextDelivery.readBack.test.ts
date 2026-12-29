import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { type HeldContext, readContext } from "../../../tests/helpers/contextReader";
import {
  ContextDelivery,
  type ContextSection,
  DELIVERY_COMPACT,
  DELIVERY_COMPLETE,
} from "./contextDelivery";

/**
 * INF-16819 (part 3 of INF-16813's plan): the rule the complete context's
 * words state must give back the facts. Whatever order a crew's rows change
 * in, and whichever inputs the model reads, a reader that applies each read
 * context by those words (`readContext`, written from them) holds every row
 * as it stands now, except a time inside a field, which holds its value from
 * when that field's words last changed or the row came whole.
 *
 * Bounded checks: two rows, each absent or present with a status of absent,
 * running or idle and a report time of two values; and one row with a status
 * of absent or running, two report times and a check-back absent or of two
 * times and two words. Every sequence of three states, the middle one read,
 * left unread, built before the last and read just ahead of it, or built
 * before the last and read just after it; read late or reversed, the rule
 * holds the decision fields exactly once one more wake settles what the
 * out-of-order input put back.
 */

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

type Row = Record<string, string> | undefined;

const TIMES = ["2026-12-22T08:43:41.544Z", "2026-12-22T08:44:05.458Z"];

/** What decides a field, as `rosterRows` declares it: a report time never, a check-back by its words. */
const SAME: Record<string, (value: string) => string | null> = {
  reported_at: () => null,
  check_back: (value) => value.slice(value.indexOf(": ") + 2),
};
const keyOf = (field: string, value: string | undefined) =>
  value === undefined ? undefined : (SAME[field]?.(value) ?? (field in SAME ? null : value));

function section(state: readonly Row[], ids: readonly string[]): ContextSection {
  return {
    kind: "rows",
    rows: state.flatMap((row, at) => {
      if (!row) return [];
      const id = ids[at] as string;
      const same = Object.fromEntries(
        Object.entries(row)
          .filter(([field]) => field in SAME)
          .map(([field, value]) => [field, keyOf(field, value)]),
      );
      return [{ id, value: { task_id: id, ...row }, same }];
    }),
  };
}

const SHAPE = { ids: { crew: "task_id" }, rolling: [], turnOnly: ["delivery"] };

/** Serve one state; when read, the reader applies the context the model got. */
function serve(
  delivery: ContextDelivery,
  state: readonly Row[],
  ids: readonly string[],
  read: boolean,
): HeldContext {
  const rendered = delivery.render({ crew: section(state, ids) });
  const context = {
    delivery: rendered.complete ? DELIVERY_COMPLETE : "changes",
    ...rendered.payload,
  };
  const body = JSON.stringify(context);
  delivery.offer(body, rendered.offer);
  delivery.expect(body);
  if (read) delivery.read(sha(body));
  // The reader gets the text the model gets, never the object it was written from.
  return JSON.parse(body);
}

/** A built input read later, in the order the model reads it. */
function build(delivery: ContextDelivery, state: readonly Row[], ids: readonly string[]) {
  const rendered = delivery.render({ crew: section(state, ids) });
  const body = JSON.stringify({
    delivery: rendered.complete ? DELIVERY_COMPLETE : "changes",
    ...rendered.payload,
  });
  delivery.offer(body, rendered.offer);
  delivery.expect(body);
  return {
    read: (): HeldContext => {
      delivery.read(sha(body));
      return JSON.parse(body);
    },
  };
}

/** Field order is no difference to a reader. */
const sorted = (row: Record<string, unknown> | undefined) =>
  row ? JSON.stringify(Object.fromEntries(Object.entries(row).sort())) : "none";

/**
 * What the rule says the model holds for one row id: the row now when it is
 * new to the reader; else, field by field, the value now when its decision
 * key moved and the value it held when not.
 */
function expected(
  held: Record<string, string> | undefined,
  now: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!now) return undefined;
  if (!held) return now;
  const next: Record<string, string> = {};
  for (const field of new Set([...Object.keys(held), ...Object.keys(now)])) {
    const value = keyOf(field, held[field]) === keyOf(field, now[field]) ? held[field] : now[field];
    if (value !== undefined) next[field] = value;
  }
  return next;
}

const crewOf = (held: HeldContext) =>
  new Map(
    ((held.crew as Record<string, unknown>[] | undefined) ?? []).map((row) => [
      row.task_id as string,
      row,
    ]),
  );

/** The decision keys of a row, by field: what the rule promises exactly in every order. */
const decided = (row: Record<string, unknown> | undefined) =>
  row
    ? JSON.stringify(
        Object.entries(row)
          .map(([field, value]) => [field, keyOf(field, value as string)])
          .sort(),
      )
    : "none";

/**
 * Every three-state sequence, the middle read at once, never, late - built
 * before the last and read just ahead of it - or reversed - built before the
 * last and read just after it - the late and reversed orders settled by one
 * more wake; the failures, at most three.
 */
function check(states: readonly (readonly Row[])[], ids: readonly string[]) {
  let cases = 0;
  const failures: string[] = [];
  const fail = (line: string) => {
    if (failures.length < 3) failures.push(line);
  };
  for (const first of states)
    for (const middle of states)
      for (const mode of ["read", "unread", "late", "reversed"] as const)
        for (const last of states) {
          const delivery = new ContextDelivery();
          let held: HeldContext = {};
          let model: Record<string, Record<string, string> | undefined> = {};
          const take = (state: readonly Row[]) => {
            const next: typeof model = {};
            state.forEach((row, at) => {
              const id = ids[at] as string;
              next[id] = expected(model[id], row ? { task_id: id, ...row } : undefined);
            });
            model = next;
          };
          const compare = (label: string) => {
            const rows = crewOf(held);
            for (const id of ids)
              if (sorted(rows.get(id)) !== sorted(model[id]))
                fail(
                  `${label} ${JSON.stringify([first, middle, last])} ${id}: held ${JSON.stringify(rows.get(id))}, rule ${JSON.stringify(model[id])}`,
                );
          };
          held = readContext(held, serve(delivery, first, ids, true), SHAPE);
          take(first);
          compare("first");
          if (mode === "late" || mode === "reversed") {
            const early = build(delivery, middle, ids);
            const later = build(delivery, last, ids);
            for (const input of mode === "late" ? [early, later] : [later, early])
              held = readContext(held, input.read(), SHAPE);
            // Read out of order of their building, a fact the earlier one put back
            // goes again in the next input: one wake settles it.
            held = readContext(held, serve(delivery, last, ids, true), SHAPE);
            const rows = crewOf(held);
            for (const [at, row] of last.entries()) {
              const id = ids[at] as string;
              const now = row ? { task_id: id, ...row } : undefined;
              if (decided(rows.get(id)) !== decided(now))
                fail(
                  `${mode} ${JSON.stringify([first, middle, last])} ${id}: held ${JSON.stringify(rows.get(id))}, now ${JSON.stringify(now)}`,
                );
            }
          } else {
            const context = serve(delivery, middle, ids, mode === "read");
            if (mode === "read") {
              held = readContext(held, context, SHAPE);
              take(middle);
              compare("middle");
            }
            held = readContext(held, serve(delivery, last, ids, true), SHAPE);
            take(last);
            compare("last");
          }
          cases += 1;
        }
  return { cases, failures };
}

describe("a reader of the delivery rule gets the crew back (bounded check)", () => {
  it("holds two rows as they stand, report times as of the row's whole send, for every three-state sequence", () => {
    const rows: Row[] = [undefined];
    for (const status of [undefined, "running", "idle"])
      for (const reported_at of TIMES) rows.push({ ...(status ? { status } : {}), reported_at });
    const states = rows.flatMap((a) => rows.map((b) => [a, b]));
    const { cases, failures } = check(states, ["t1", "t2"]);
    expect(cases).toBe(states.length ** 3 * 4);
    expect(failures).toEqual([]);
  });

  it("holds a check-back's time as of when its words last changed, for every three-state sequence", () => {
    const rows: Row[] = [undefined];
    for (const status of [undefined, "running"])
      for (const reported_at of TIMES)
        for (const check_back of [
          undefined,
          ...TIMES.map((at) => `${at}: the unit tests`),
          `${TIMES[1]}: the replay gate`,
        ])
          rows.push({
            ...(status ? { status } : {}),
            reported_at,
            ...(check_back ? { check_back } : {}),
          });
    const states = rows.map((row) => [row]);
    const { cases, failures } = check(states, ["t1"]);
    expect(cases).toBe(states.length ** 3 * 4);
    expect(failures).toEqual([]);
  });
});

/**
 * INF-16820, the approved plan's part 4: after a fold an idle task's full row
 * "arrives whole on its first change after the fold". The rule, for every
 * row: a reader of the compact context holds each task either whole or as its
 * line, and it holds only the line exactly while nothing that decides the row
 * has changed since the fold; the row that changed comes whole, once.
 *
 * Bounded: one task, seven states (closed, running or idle, two report times,
 * with and without a hold), every order of a state before the fold, one an
 * input was built with before the fold and read after it (or no such input),
 * one at the fold, and one after it.
 */
describe("a reader of the compact context after a fold gets the crew back (bounded check)", () => {
  const KEY = "MET-7";
  const LINED = { ...SHAPE, lines: { crew: "crew_lines" }, lineIds: { crew: "key" } };
  const quiet = (row: Row) => row?.status === "idle";
  const lined = (state: Row): Record<string, ContextSection> => {
    const crew = section([state], ["t1"]);
    if (crew.kind !== "rows") throw new Error("crew is rows");
    return {
      crew: {
        ...crew,
        lines: "crew_lines",
        lineId: "key",
        rows: crew.rows.map((row) => ({
          ...row,
          ...(quiet(state) ? { line: { key: KEY, title: "Fix the gauge" } } : {}),
        })),
      },
    };
  };
  const send = (delivery: ContextDelivery, state: Row) => {
    const { payload, complete, offer } = delivery.render(lined(state));
    const words = delivery.compact ? DELIVERY_COMPACT : DELIVERY_COMPLETE;
    const body = JSON.stringify({ delivery: complete ? words : "changes", ...payload });
    delivery.offer(body, offer);
    delivery.expect(body);
    return {
      payload,
      read: (held: HeldContext): HeldContext => {
        delivery.read(sha(body));
        return readContext(held, JSON.parse(body), LINED);
      },
    };
  };

  it("holds each task whole or, until its first change, as its line, for every order of four states", () => {
    const states: Row[] = [undefined];
    for (const status of ["running", "idle"])
      for (const reported_at of TIMES) {
        states.push({ key: KEY, status, reported_at });
      }
    states.push({
      key: KEY,
      status: "idle",
      reported_at: TIMES[0] as string,
      hold: "the captain's yes",
    });
    states.push({
      key: KEY,
      status: "running",
      reported_at: TIMES[0] as string,
      hold: "the captain's yes",
    });
    let cases = 0;
    const failures: string[] = [];
    for (const before of states)
      for (const queued of [...states, null])
        for (const atFold of states)
          for (const after of states) {
            const delivery = new ContextDelivery();
            let held = send(delivery, before).read({});
            const stale = queued === null ? undefined : send(delivery, queued);
            delivery.reset("compact");
            held = send(delivery, atFold).read({});
            if (stale) held = stale.read(held);
            held = send(delivery, after).read(held);
            // A field only the stale input gave leaves in the input after the row (`readBack`'s rule).
            if (stale) held = send(delivery, after).read(held);
            const row = crewOf(held).get("t1");
            const line = ((held.crew_lines as unknown[] | undefined) ?? []).length > 0;
            const now = after ? { task_id: "t1", ...after } : undefined;
            const decidedNow = decided(now);
            const lineStands =
              quiet(atFold) &&
              decidedNow === decided(atFold ? { task_id: "t1", ...atFold } : undefined);
            const right = stale
              ? // A line beside part of a row is neither: its reader holds the stale part as the task.
                decided(row) === decidedNow || (line && !row && lineStands)
              : lineStands
                ? line && !row
                : !line &&
                  // Whole at the fold or at its change: every field, its times included.
                  (quiet(atFold) || !atFold
                    ? sorted(row) === sorted(now)
                    : decided(row) === decidedNow);
            const again = Object.keys(send(delivery, after).payload);
            if ((!right || again.length > 0) && failures.length < 3)
              failures.push(
                `${JSON.stringify({ before, queued, atFold, after })}: row ${JSON.stringify(row)}, line ${line}, sent again ${again}`,
              );
            cases += 1;
          }
    expect(cases).toBe(states.length ** 3 * (states.length + 1));
    expect(failures).toEqual([]);
  });
});
