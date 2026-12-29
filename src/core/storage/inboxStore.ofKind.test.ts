import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import type { WakeBody } from "../orchestrator/wakes";
import { FIRSTMATE_RECIPIENT, InboxStore } from "./inboxStore";

const KIND_BODY: WakeBody = { facts: { kind: "turn-resumed", stopped: "update" } };
const PROSE_BODY: WakeBody =
  "The turn-resumed row from this morning's update is still queued on your lane.";

/**
 * The kind `allOfKind("turn-resumed")` reads, and the two rows of another
 * kind whose payload still holds its name: a typed wake whose words name it
 * and prose naming it.
 */
const SHAPES: { name: string; body: WakeBody; ofKind: boolean }[] = [
  { name: "turn-resumed", body: KIND_BODY, ofKind: true },
  {
    name: "captain words naming it",
    body: {
      facts: {
        kind: "captain-turn",
        words: "Why is the turn-resumed row still waiting after the update?",
        imagesDropped: false,
      },
    },
    ofKind: false,
  },
  { name: "prose naming it", body: PROSE_BODY, ofKind: false },
];
const STATES = ["pending", "in flight", "escalated", "revised"] as const;
/** A task's lane and the first mate's, which a turn its time limit cut resumes on. */
const LANES = ["3f887e71", FIRSTMATE_RECIPIENT] as const;
const MOST_ROWS = 3;

type Row = {
  lane: (typeof LANES)[number];
  shape: (typeof SHAPES)[number];
  state: (typeof STATES)[number];
};

/** Every sequence of up to `MOST_ROWS` rows, each a lane, a shape and a state. */
function* cases(): Generator<Row[]> {
  const choices = LANES.flatMap((lane) =>
    SHAPES.flatMap((shape) => STATES.map((state) => ({ lane, shape, state }))),
  );
  let level: Row[][] = [[]];
  yield [];
  for (let length = 1; length <= MOST_ROWS; length++) {
    level = level.flatMap((rows) => choices.map((choice) => [...rows, choice]));
    yield* level;
  }
}

function describeCase(rows: Row[]): string {
  return rows.map((row) => `${row.lane}: ${row.shape.name}, ${row.state}`).join("; ") || "none";
}

/** A row as the inbox holds it after each write, as each write's own description says. */
type Held = {
  id: number;
  lane: string;
  ofKind: boolean;
  inFlight: boolean;
  escalated: boolean;
  gone: boolean;
};
type Write = [name: string, write: (inbox: InboxStore, row: Held) => void];

const bodyOf = (ofKind: boolean) => (ofKind ? KIND_BODY : PROSE_BODY);
const otherLane = (lane: string) => (lane === LANES[0] ? LANES[1] : LANES[0]);

const enqueue = (ofKind: boolean, lane: string): Write => [
  `enqueue ${ofKind ? "turn-resumed" : "prose"}`,
  (inbox, row) => {
    Object.assign(row, { id: inbox.enqueue(lane, bodyOf(ofKind)), lane, ofKind });
  },
];
const deliver: Write = [
  "markDelivered",
  (inbox, row) => {
    inbox.markDelivered([row.id]);
    row.inFlight = true;
  },
];
const escalate: Write = [
  "markEscalated",
  (inbox, row) => {
    inbox.markEscalated(row.id);
    row.escalated = true;
  },
];

/** Each way a row rests and the writes that bring it there, one after another (docs/inbox.md). */
const JOURNEYS: { name: string; writes: (ofKind: boolean, lane: string) => Write[] }[] = [
  { name: "pending", writes: (ofKind, lane) => [enqueue(ofKind, lane)] },
  { name: "in flight", writes: (ofKind, lane) => [enqueue(ofKind, lane), deliver] },
  { name: "escalated", writes: (ofKind, lane) => [enqueue(ofKind, lane), escalate] },
  {
    name: "revised",
    writes: (ofKind, lane) => [
      enqueue(!ofKind, lane),
      [
        "revise",
        (inbox, row) => {
          inbox.revise(row.id, bodyOf(ofKind));
          row.ofKind = ofKind;
        },
      ],
    ],
  },
  {
    name: "released",
    writes: (ofKind, lane) => [
      enqueue(ofKind, lane),
      deliver,
      [
        "release",
        (inbox, row) => {
          inbox.release([row.id]);
          row.inFlight = false;
        },
      ],
    ],
  },
  {
    name: "acked",
    writes: (ofKind, lane) => [
      enqueue(ofKind, lane),
      deliver,
      [
        "ack",
        (inbox, row) => {
          inbox.ack([row.id]);
          row.gone = true;
        },
      ],
    ],
  },
  {
    name: "withdrawn",
    writes: (ofKind, lane) => [
      enqueue(ofKind, lane),
      [
        "withdraw",
        (inbox, row) => {
          inbox.withdraw([row.id]);
          row.gone = true;
        },
      ],
    ],
  },
  {
    name: "reassigned",
    writes: (ofKind, lane) => [
      enqueue(ofKind, otherLane(lane)),
      escalate,
      [
        "reassign",
        (inbox, row) => {
          inbox.reassign([row.id], lane);
          Object.assign(row, { lane, escalated: false });
        },
      ],
    ],
  },
  {
    name: "put back",
    writes: (ofKind, lane) => [
      enqueue(!ofKind, lane),
      escalate,
      [
        "putBack",
        (inbox, row) => {
          inbox.putBack(row.id, bodyOf(ofKind));
          Object.assign(row, { ofKind, escalated: false });
        },
      ],
    ],
  },
];

type KeptRow = { lane: string; ofKind: boolean; journey: (typeof JOURNEYS)[number] };

/** Every sequence of up to two rows, each a lane, a shape and a way it rests. */
function* keptCases(): Generator<KeptRow[]> {
  const choices = LANES.flatMap((lane) =>
    [true, false].flatMap((ofKind) => JOURNEYS.map((journey) => ({ lane, ofKind, journey }))),
  );
  yield [];
  for (const first of choices) {
    yield [first];
    for (const second of choices) yield [first, second];
  }
}

describe("InboxStore.allOfKind", () => {
  // Intent: an update's Resuming work (docs/devices.md, "Settings -> Devices"; docs/alpha.md,
  // "Saving work before an update") reads the turn-resumed rows through `allOfKind` on every task
  // write while a task resumes, so the read gives back exactly the not-in-flight rows of the kind,
  // by lane and then oldest first, whatever else the lanes hold. Bounded check: every sequence of
  // up to three rows over two lanes, three shapes and four states, run on the real store.
  it("gives back every not-in-flight row of the kind and nothing else, by lane and then oldest first", () => {
    const db = freshDatabase();
    let checked = 0;
    for (const rows of cases()) {
      db.exec("DELETE FROM inbox");
      const inbox = new InboxStore(db);
      const written = rows.map((row) => {
        if (row.state !== "revised") return inbox.enqueue(row.lane, row.shape.body);
        const before = SHAPES.find((shape) => shape.ofKind !== row.shape.ofKind)?.body ?? "";
        const id = inbox.enqueue(row.lane, before);
        inbox.revise(id, row.shape.body);
        return id;
      });
      rows.forEach((row, index) => {
        const id = written[index] as number;
        if (row.state === "in flight") inbox.markDelivered([id]);
        if (row.state === "escalated") inbox.markEscalated(id);
      });
      const expected = rows
        .map((row, index) => ({ row, id: written[index] as number }))
        .filter(({ row }) => row.shape.ofKind && row.state !== "in flight")
        .sort((a, b) => (a.row.lane < b.row.lane ? -1 : a.row.lane > b.row.lane ? 1 : a.id - b.id))
        .map(({ id }) => id);
      const read = inbox.allOfKind("turn-resumed").map((row) => row.id);
      if (read.join() !== expected.join())
        expect({ case: describeCase(rows), read }).toEqual({
          case: describeCase(rows),
          read: expected,
        });
      checked += 1;
    }
    expect(checked).toBe(1 + 24 + 24 ** 2 + 24 ** 3);
  });

  // Intent: `allOfKind` keeps its rows until the next inbox write, so the Resuming work list
  // (docs/devices.md, "Settings -> Devices") reads the inbox once per inbox write, not once per task
  // write; what it gives back after any write is what the inbox holds then. Bounded check: every
  // sequence of up to two rows over two lanes, two shapes and nine ways a row rests, read after
  // every write, run on the real store.
  it("gives back what the inbox holds after each write, never the rows it read before it", () => {
    const db = freshDatabase();
    let checked = 0;
    for (const rows of keptCases()) {
      db.exec("DELETE FROM inbox");
      const inbox = new InboxStore(db);
      const held: Held[] = [];
      const step: string[] = [];
      const compare = () => {
        const expected = held
          .filter((row) => !row.gone && row.ofKind && !row.inFlight)
          .sort((a, b) => (a.lane < b.lane ? -1 : a.lane > b.lane ? 1 : a.id - b.id))
          .map((row) => `${row.lane} #${row.id}${row.escalated ? " escalated" : ""}`);
        const read = inbox
          .allOfKind("turn-resumed")
          .map((row) => `${row.recipient} #${row.id}${row.escalatedAt ? " escalated" : ""}`);
        if (read.join() !== expected.join())
          expect({ after: step.join(", ") || "no write", read }).toEqual({
            after: step.join(", ") || "no write",
            read: expected,
          });
      };
      compare();
      for (const row of rows) {
        const one: Held = {
          id: 0,
          lane: row.lane,
          ofKind: false,
          inFlight: false,
          escalated: false,
          gone: false,
        };
        held.push(one);
        for (const [name, write] of row.journey.writes(row.ofKind, row.lane)) {
          write(inbox, one);
          step.push(`${row.lane}: ${name}`);
          compare();
        }
      }
      checked += 1;
    }
    expect(checked).toBe(1 + 36 + 36 ** 2);
  });
});
