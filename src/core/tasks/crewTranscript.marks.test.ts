import { afterAll, describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { readsRowsOf } from "../../../tests/helpers/statementPlans";
import { statementsDuring } from "../../../tests/helpers/statementRuns";
import { renderWake, replyWordsSpan, type TypedWake } from "../orchestrator/wakes";
import { seedProject } from "../workspace/seedProject";
import { inputNote, TRANSCRIPT_EVENT_KINDS, transcriptMarksOf } from "./crewTranscript";
import { TaskService } from "./taskService";

// The merge question read every steer, stopped turn and brief of each approved change whole on
// each pass, and a long one's words are read from the file around SQLite's cache: 382 disk reads
// a call after the system dropped the record's pages (INF-17895). It now reads the marks its
// kept words are checked against from an index (`TaskService.transcriptMarks`), and those marks
// must be the ones the events themselves give (`transcriptMarksOf`), or the words it keeps go stale.

const T0 = Date.parse("2026-10-09T10:00:00.000Z");
const db = freshDatabase();
afterAll(() => db.close());
let clock = T0;
seedProject(db, {
  id: "r1",
  name: "theme",
  path: "/work/theme",
  delivery: "direct-pr",
  addedAt: 1,
});
const tasks = new TaskService({ db, repos: { get: () => undefined }, now: () => clock });

const typedLine = (words: string): TypedWake => ({ facts: { kind: "crewmate-tab-line", words } });
// A steer as long as the longest the record holds: its words run over many pages.
const LONG = `Keep the toggle reachable with Tab too. ${"Check it in the dark theme as well. ".repeat(1500)}`;

type State = { id: string; inbox: number; noted: number };

/** Each event of the kinds the transcript reads, written the way the app writes it. */
const STEPS = {
  steer(state: State) {
    state.inbox += 1;
    tasks.turns.recordSteer(state.id, {
      text: renderWake(typedLine(LONG)),
      actor: "captain",
      outcome: "mid-turn",
      via: "crewmate-tab",
      decision: null,
      cardId: null,
      inboxId: state.inbox,
      words: replyWordsSpan(typedLine(LONG)),
    });
  },
  /** A steer recorded before the record noted which inputs carried it: no list of reads. */
  unrowedSteer(state: State) {
    tasks.turns.recordSteer(state.id, {
      text: "Use the system setting until someone picks one",
      actor: "firstmate",
      outcome: "mid-turn",
      via: "tool",
      decision: null,
      cardId: null,
      inboxId: null,
    });
  },
  /** The session read the oldest steer not noted yet, or the newest again under another input. */
  note(state: State) {
    if (state.noted < state.inbox) state.noted += 1;
    const row = state.noted;
    tasks.turns.notePromptRows(state.id, [row], inputNote(LONG, `id:u${clock}`));
  },
  stopped(state: State) {
    tasks.turns.recordInterrupt(state.id, {
      actor: "captain",
      mode: "interrupt",
      effect: "aborted-turn",
      via: "crewmate-tab",
      decision: null,
    });
  },
  /** A stop asked for that stopped no turn. */
  asked(state: State) {
    tasks.turns.recordInterrupt(state.id, {
      actor: "captain",
      mode: "interrupt",
      effect: "requested",
      via: "crewmate-tab",
      decision: null,
    });
  },
  brief(state: State) {
    tasks.recordBrief(state.id, [`Goal: add a Theme toggle to Settings. ${LONG}`]);
  },
  /** Time moves on, so the next event is not dated with the last. */
  later() {
    clock += 1000;
  },
};
type Step = keyof typeof STEPS;
const NAMES = Object.keys(STEPS) as Step[];
const BOUND = 4;

function sequences(length: number): Step[][] {
  if (length === 0) return [[]];
  return sequences(length - 1).flatMap((head) => NAMES.map((step) => [...head, step]));
}

describe("the transcript marks the record reads without its words", () => {
  // Formal verification, bounded check: for every sequence of up to 4 steers, notes of their
  // reads, stops and briefs, some dated alike, the marks read from the index are the marks the
  // task's events give.
  it(`equal the marks of the events after every sequence of ${BOUND} writes`, () => {
    let count = 0;
    for (const sequence of sequences(BOUND)) {
      clock = T0;
      const state: State = { id: `t${count}`, inbox: 0, noted: 0 };
      count += 1;
      tasks.create({
        id: state.id,
        title: "Theme toggle",
        prompt: "p",
        repoId: "r1",
        status: "active",
      });
      for (const [index, step] of sequence.entries()) {
        STEPS[step](state);
        const read = tasks.transcriptMarks(state.id);
        const expected = transcriptMarksOf(tasks.eventsOfKinds(state.id, TRANSCRIPT_EVENT_KINDS));
        if (JSON.stringify(read) !== JSON.stringify(expected))
          expect({ sequence: sequence.slice(0, index + 1), read }).toEqual({
            sequence: sequence.slice(0, index + 1),
            read: expected,
          });
      }
    }
    expect(count).toBe(NAMES.length ** BOUND);
  });

  it("reads no steer's or brief's words, only the rows of the turns stopped", () => {
    clock = T0;
    const state: State = { id: "words", inbox: 0, noted: 0 };
    tasks.create({
      id: state.id,
      title: "Theme toggle",
      prompt: "p",
      repoId: "r1",
      status: "active",
    });
    for (const step of ["brief", "steer", "note", "steer", "stopped"] as const) STEPS[step](state);
    const { result, runs: all } = statementsDuring(db, () => tasks.transcriptMarks(state.id));
    // The other statement looks for the index in the schema.
    const runs = all.filter((run) => run.source.includes("FROM task_events"));
    expect(result).toEqual({ steers: 2, lastSteer: expect.any(Number), reads: 1, stops: 1 });
    expect(runs).toHaveLength(2);
    // Each statement's compiled program: whether it reads a column of the table's own rows.
    expect(
      runs.map((run) => [
        run.source.includes("'steered'"),
        readsRowsOf(db, "task_events", run.source),
      ]),
    ).toEqual([
      [true, false],
      [false, true],
    ]);
  });
});
