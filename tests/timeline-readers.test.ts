import { expect, it } from "vitest";
import {
  eventTypeIn,
  keysRead,
  LASTING_KEYS,
  problems,
  timelineReads,
} from "../scripts/timeline-readers";

/**
 * The captain's ask of Dec 25, 2026, after a line the app read back was
 * folded away on a long task (#1784): "check other hasNoteWith guards for the
 * same fault". A new reader must not bring that fault back unseen.
 */

const CONSTANTS = new Map([["NEW_KEY", "newFact"]]);

const TODAY = timelineReads();

/** What the check says of today's readers and this one more. */
const withReader = (text: string) =>
  problems([...TODAY, ...keysRead("src/core/tasks/newReader.ts", text, CONSTANTS)]);

it("passes every reader the app has", () => {
  expect(problems(TODAY)).toEqual([]);
});

it.each([
  [
    "a predicate over a timeline",
    `export function told(tasks, id) {
       return tasks.timeline(id).some((event) => event.data?.newFact === true);
     }`,
  ],
  [
    "a cast",
    `class Reader {
       last(id: string) {
         for (const event of this.tasks.timeline(id)) {
           const data = event.data as { newFact?: unknown } | null;
           if (data) return data;
         }
       }
     }`,
  ],
  [
    "a key a constant names",
    `export function factOf(event: TaskEvent) {
       return event.kind === "note" ? event.data?.[NEW_KEY] : undefined;
     }`,
  ],
  [
    "a parameter that takes the data out of the event",
    `export function told(tasks, id) {
       return tasks.timeline(id).some(({ kind, data }) => kind === "note" && data?.newFact === true);
     }`,
  ],
  [
    "a variable that holds the data",
    `export function factOf(event: TaskEvent) {
       const data = event.data ?? {};
       return data.newFact;
     }`,
  ],
  [
    "a destructured key",
    `export function factOf(event: TaskEvent) {
       const { newFact } = event.data ?? {};
       return newFact;
     }`,
  ],
  [
    "a key destructured in a parameter",
    `export function told(tasks, id) {
       return tasks.timeline(id).map(({ data: { newFact: told } }) => told);
     }`,
  ],
  [
    "the rest of the data",
    `export function factOf(event: TaskEvent) {
       const { saved, ...others } = event.data ?? {};
       return others.newFact;
     }`,
  ],
  [
    "an event type built from TaskEvent",
    `type Sources = { events: readonly Pick<TaskEvent, "at" | "data">[] };
     type OwnEvent = Sources["events"][number] & { kind: "note" };
     const spansOf = (events: readonly OwnEvent[]) =>
       events.filter((event) => event.data?.newFact === true);`,
  ],
])("fails when a new reader looks for a fact nothing keeps, through %s", (_how, text) => {
  expect(withReader(text)).toEqual([
    expect.stringMatching(/^src\/core\/tasks\/newReader\.ts:\d+: reads newFact back/),
  ]);
});

it("knows an event type another file built", () => {
  const eventType = eventTypeIn([
    'export type OwnEvent = Pick<TaskEvent, "at" | "data">;',
    "export interface Options { heard: (event: TaskEvent) => void }",
  ]);
  const read = (type: string) =>
    keysRead("a.ts", `const f = (each: ${type}) => each.data?.newFact;`, CONSTANTS, eventType);
  expect(read("OwnEvent").map(({ key }) => key)).toEqual(["newFact"]);
  expect(read("Options")).toEqual([]);
});

it("passes a new reader of a fact that is kept", () => {
  expect(
    withReader(`export function saved(tasks, id) {
      return tasks.timeline(id).findLast((event) => event.data?.saved);
    }`),
  ).toEqual([]);
});

it("fails a ledger entry no reader takes, and one naming a kind that folds", () => {
  expect(problems(TODAY, { ...LASTING_KEYS, unread: "status" })).toEqual([
    expect.stringContaining("LASTING_KEYS names unread"),
  ]);
  expect(problems(TODAY, { ...LASTING_KEYS, status: "ci" as never })).toEqual([
    expect.stringContaining("LASTING_KEYS says ci keeps status"),
  ]);
});
