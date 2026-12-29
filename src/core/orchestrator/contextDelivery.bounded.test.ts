import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  type ContextShape,
  type HeldContext,
  readContext,
} from "../../../tests/helpers/contextReader";
import { ContextDelivery, type ContextSection } from "./contextDelivery";

/**
 * INF-16813's approved plan, part 2, the rule to check in every case: "a
 * changes block is sent only on top of a context the same conversation has
 * read". Reopening the same conversation keeps what it read; a new
 * conversation, a fold, a rewrite of its transcript and an app restart do not.
 *
 * A bounded check: every order of up to BOUND events, run on the real
 * `ContextDelivery`. Each conversation's knowledge is what a reader holds
 * after reading each context it was sent, in order (`readContext`); at every
 * context sent, reading it on top of that knowledge must give the facts as
 * they stand.
 *
 * INF-16820 adds the part on what follows a fold: only the complete context
 * after a fold says rows as lines, and a new conversation, a rewritten one
 * and a restart still get every row whole.
 */

const BOUND = 6;

type Fields = { v: number; w?: number };
type Facts = { crew: Record<string, Fields>; quota?: number; quotaNamed: boolean };

const FACTS: Facts[] = [
  { crew: {}, quotaNamed: true },
  { crew: { a: { v: 0, w: 0 } }, quota: 0, quotaNamed: true },
  // Row a keeps v and loses w, so its change carries w alone.
  { crew: { a: { v: 0 }, b: { v: 1 } }, quota: 1, quotaNamed: true },
  // The quota section not named at all, as when a section leaves the context.
  { crew: { b: { v: 0 } }, quotaNamed: false },
];

const SHAPE: ContextShape = {
  ids: { crew: "id" },
  rolling: [],
  lines: { crew: "crew_lines" },
  turnOnly: ["delivery"],
};

const EVENTS = [
  "send",
  "read",
  "fold",
  "rewrite",
  "reopen-same",
  "open-other",
  "restart",
  ...FACTS.map((_, n) => `facts-${n}`),
] as const;
type Event = (typeof EVENTS)[number];

type Row = { id: string } & Record<string, unknown>;

function crewRows(facts: Facts): Row[] {
  return Object.entries(facts.crew).map(([id, fields]) => ({ id, ...fields }));
}

function sections(facts: Facts): Record<string, ContextSection> {
  const crew: ContextSection = {
    kind: "rows",
    lines: "crew_lines",
    // A row whose v is 0 is quiet, so a compact context says it as a line.
    rows: crewRows(facts).map((value) => ({
      id: value.id,
      value,
      ...(value.v === 0 ? { line: value } : {}),
    })),
  };
  return facts.quotaNamed ? { crew, quota: { kind: "whole", value: facts.quota } } : { crew };
}

/** Row and field order is no fact, and a crew section not held is an empty one. */
function same(held: HeldContext): string {
  const crew = [...((held.crew ?? []) as Row[]), ...((held.crew_lines ?? []) as Row[])]
    .map((row) => Object.entries(row).sort(([a], [b]) => a.localeCompare(b)))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return JSON.stringify({ crew, quota: held.quota ?? null });
}

type Sent = { text: string; complete: boolean; context: HeldContext };

/** Runs one order of events; returns the first broken case, or undefined. */
function run(order: readonly Event[]): string | undefined {
  let delivery = new ContextDelivery();
  let facts = FACTS[0] as Facts;
  const conversations = ["c1", "c2", "c3"];
  let next = 1;
  let attached = "c1";
  // What each conversation's transcript holds, read in order; undefined: nothing to build on.
  const knowledge = new Map<string, HeldContext | undefined>();
  let inFlight: Sent[] = [];
  let seq = 0;
  // What reset the delivery last was a fold.
  let folded = false;
  delivery.attach(attached);
  for (const [step, event] of order.entries()) {
    const at = `step ${step} (${event}) of ${order.join(",")}`;
    switch (event) {
      case "send": {
        const { payload, complete, offer } = delivery.render(sections(facts));
        seq += 1;
        const text = `context ${seq} ${JSON.stringify(payload)}`;
        const context = { delivery: complete ? "complete" : "changes", ...payload };
        delivery.offer(text, offer);
        delivery.expect(text);
        const quiet = Object.values(facts.crew).some((row) => row.v === 0);
        const compact = "crew_lines" in payload;
        if (compact !== (complete && folded && quiet))
          return `${at}: ${compact ? "lines went where rows go whole" : "a quiet row went whole after a fold"}`;
        const base = knowledge.get(attached);
        if (!complete && base === undefined)
          return `${at}: a changes block went to ${attached}, which has read no context to build on`;
        const after = same(readContext(base ?? {}, context, SHAPE));
        const now = same({ crew: crewRows(facts), quota: facts.quota });
        if (after !== now) return `${at}: reading the block gives ${after}, not ${now}`;
        inFlight.push({ text, complete, context });
        break;
      }
      case "read": {
        const sent = inFlight.shift();
        if (!sent) break;
        const base = knowledge.get(attached);
        // A change with nothing under it leaves nothing whole to build on.
        if (sent.complete || base !== undefined)
          knowledge.set(attached, readContext(base ?? {}, sent.context, SHAPE));
        delivery.read(createHash("sha256").update(sent.text).digest("hex"));
        break;
      }
      case "fold":
        // The backend summarized the conversation: nothing it read before is held whole.
        knowledge.set(attached, undefined);
        inFlight = [];
        folded = true;
        delivery.reset("compact");
        break;
      case "rewrite":
        // The sweep let go of the conversation and rewrote its files.
        knowledge.set(attached, undefined);
        inFlight = [];
        folded = false;
        delivery.reset();
        delivery.attach(attached);
        break;
      case "reopen-same":
        inFlight = [];
        delivery.attach(attached);
        break;
      case "open-other":
        // A renewal, a move, a context recovery or a client with no transcript: a new id.
        inFlight = [];
        folded = false;
        attached = conversations[next % conversations.length] as string;
        next += 1;
        if (!knowledge.has(attached)) knowledge.set(attached, undefined);
        delivery.attach(attached);
        break;
      case "restart":
        // A new process: the transcripts stay, the delivery starts empty.
        inFlight = [];
        folded = false;
        delivery = new ContextDelivery();
        delivery.attach(attached);
        break;
      default:
        facts = FACTS[Number(event.slice("facts-".length))] as Facts;
    }
  }
  return undefined;
}

function* orders(length: number): Generator<Event[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const head of orders(length - 1)) for (const event of EVENTS) yield [...head, event];
}

describe("context delivery across reopens (INF-16813 part 2)", () => {
  it(`sends changes only on top of what the same conversation read, in every order of ${BOUND} events`, () => {
    let cases = 0;
    for (const order of orders(BOUND)) {
      const broken = run(order);
      if (broken) expect.fail(broken);
      cases += 1;
    }
    expect(cases).toBe(EVENTS.length ** BOUND);
  }, 300_000);

  it("keeps the view when the same conversation reopens, so the next context carries only changes", () => {
    const delivery = new ContextDelivery();
    delivery.attach("claude:7a1f03c2");
    const first = delivery.render(sections(FACTS[1] as Facts));
    delivery.offer("first", first.offer);
    delivery.expect("first");
    delivery.read(createHash("sha256").update("first").digest("hex"));
    delivery.attach("claude:7a1f03c2");
    const reopened = delivery.render(sections(FACTS[1] as Facts));
    expect(reopened.complete).toBe(false);
    expect(reopened.payload).toEqual({});
    delivery.attach("claude:0c55e2d9");
    expect(delivery.render(sections(FACTS[1] as Facts)).complete).toBe(true);
  });
});
