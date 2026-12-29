import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { renderWake, replyWordsSpan, type TypedWake } from "../orchestrator/wakes";
import type { TaskRecord } from "../storage/taskRecords";
import { seedProject } from "../workspace/seedProject";
import {
  CrewTranscripts,
  captainSentWords,
  inputNote,
  TRANSCRIPT_EVENT_KINDS,
} from "./crewTranscript";
import { TaskService } from "./taskService";

// INF-17122: the merge question reads the captain's words of every approved change on each pass
// over a project's batch, and the first pass after a start read every one's sessions whole. The
// reader keeps them on disk against the files and record they were read from.

type Line = Record<string, unknown>;

const WORKTREE = "/work/theme-toggle";
const T0 = Date.parse("2026-10-09T10:00:00.000Z");
const iso = (seconds: number) => new Date(T0 + seconds * 1000).toISOString();
const BRIEF = "Goal: add a Theme toggle to Settings.";
const WORDS = [
  "Keep the toggle reachable with Tab too",
  "Put the toggle in the menu bar as well",
  "Use the system setting until someone picks one",
];

const jsonl = (lines: Line[]) => `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`;
/** The lines a Claude client writes: a prompt, and one line per content block of a reply. */
const prompt = (session: string, uuid: string, seconds: number, text: string): Line => ({
  type: "user",
  sessionId: session,
  uuid,
  timestamp: iso(seconds),
  message: { role: "user", content: text },
});
const said = (session: string, seconds: number, text: string): Line => ({
  type: "assistant",
  sessionId: session,
  isSidechain: false,
  uuid: `a${seconds}`,
  timestamp: iso(seconds),
  message: { id: `m${seconds}`, role: "assistant", content: [{ type: "text", text }] },
});
const typedLine = (words: string): TypedWake => ({ facts: { kind: "crewmate-tab-line", words } });

const root = scratchDir("infinitary-kept-words-");
const db = freshDatabase();
afterAll(() => db.close());
let clock = T0;
seedProject(db, { id: "r1", name: "theme", path: WORKTREE, delivery: "direct-pr", addedAt: 1 });
const tasks = new TaskService({ db, repos: { get: () => undefined }, now: () => clock });
const recordDirOf = (taskId: string) => join(root, taskId, "sessions");
const keptWordsOf = (taskId: string) => join(root, taskId, "captain-words.json");
const reader = () => new CrewTranscripts({ recordDirOf, keptWordsOf });
const task = (id: string) => ({ id, worktreeDir: WORKTREE }) as TaskRecord;

/** Each time the merge question read the task's transcript events themselves. */
let eventReads = 0;
/**
 * What the merge question reads (`homeCrew.ts`): the marks of the record's transcript events,
 * and the events themselves only when it reads the words again.
 */
const asked = (transcripts: CrewTranscripts, id: string) =>
  transcripts.captainSent(
    task(id),
    {
      marks: tasks.transcriptMarks(id),
      events: () => {
        eventReads += 1;
        return tasks.eventsOfKinds(id, TRANSCRIPT_EVENT_KINDS);
      },
    },
    false,
  );
/** The words a reader that keeps nothing reads from the task's whole timeline. */
const freshWords = (id: string) =>
  captainSentWords(
    new CrewTranscripts({ recordDirOf }).of(task(id), tasks.timeline(id), false).lines,
  );

/**
 * A crewmate's task as the app records it: a session that holds the brief, and two lines the
 * captain sent from the Crewmate tab that the session does not hold yet.
 */
function crewTask(id: string) {
  clock = T0;
  tasks.create({ id, title: "Theme toggle", prompt: "p", repoId: "r1", status: "active" });
  const dir = recordDirOf(id);
  mkdirSync(dir, { recursive: true });
  const state = {
    id,
    seconds: 1,
    session: "5a1d2c3e-0f00-4bcd-8e11-2a6f0c9d7b10",
    sessions: 1,
    steers: [] as { inbox: number; text: string; delivered: boolean; noted: boolean }[],
  };
  writeFileSync(
    join(dir, `${state.session}.jsonl`),
    jsonl([prompt(state.session, "u1", 1, BRIEF)]),
  );
  return state;
}
type CrewTask = ReturnType<typeof crewTask>;
const tick = (state: CrewTask) => {
  state.seconds += 10;
  clock = T0 + state.seconds * 1000;
  return state.seconds;
};
const sessionFile = (state: CrewTask) => join(recordDirOf(state.id), `${state.session}.jsonl`);

/** Each way a task's sessions, its record or the reader's start can move. */
const MOVES = {
  /** The captain sends a line from the Crewmate tab: the record moves. */
  steer(state: CrewTask) {
    tick(state);
    const words = WORDS[state.steers.length % WORDS.length] ?? "";
    const text = renderWake(typedLine(words));
    const inbox = state.steers.length + 1;
    tasks.turns.recordSteer(state.id, {
      text,
      actor: "captain",
      outcome: "mid-turn",
      via: "crewmate-tab",
      decision: null,
      cardId: null,
      inboxId: inbox,
      words: replyWordsSpan(typedLine(words)),
    });
    state.steers.push({ inbox, text, delivered: false, noted: false });
  },
  /** The session's copy gains the oldest line it does not hold yet: a session moves. */
  deliver(state: CrewTask) {
    const seconds = tick(state);
    const next = state.steers.find((steer) => !steer.delivered);
    if (!next) {
      appendFileSync(sessionFile(state), jsonl([said(state.session, seconds, "Working on it.")]));
      return;
    }
    next.delivered = true;
    appendFileSync(
      sessionFile(state),
      jsonl([prompt(state.session, `u${next.inbox}`, seconds, next.text)]),
    );
  },
  /** The session's read of the oldest line not noted yet is noted on its steer: no event is added. */
  note(state: CrewTask) {
    tick(state);
    const next = state.steers.find((steer) => !steer.noted);
    if (!next) return;
    next.noted = true;
    tasks.turns.notePromptRows(state.id, [next.inbox], inputNote(next.text, `id:u${next.inbox}`));
  },
  /** The crewmate's next session starts in a file of its own. */
  rotate(state: CrewTask) {
    const seconds = tick(state);
    state.sessions += 1;
    state.session = `5a1d2c3e-0f00-4bcd-8e11-2a6f0c9d7b1${state.sessions}`;
    writeFileSync(
      sessionFile(state),
      jsonl([said(state.session, seconds, "Picking it up again.")]),
    );
  },
};
/** Each way the app can start again: with its kept words as they landed, an older copy, or a cut one. */
const STARTS = {
  restart: () => {},
  stale: (id: string, first: string | undefined) => {
    if (first !== undefined) writeFileSync(keptWordsOf(id), first);
  },
  torn: (id: string) => {
    const text = readFileSync(keptWordsOf(id), "utf8");
    writeFileSync(keptWordsOf(id), text.slice(0, Math.floor(text.length / 2)));
  },
};
type Step = keyof typeof MOVES | keyof typeof STARTS;
const STEPS = [...Object.keys(MOVES), ...Object.keys(STARTS)] as Step[];
/** Every sequence of steps this long: each one's prefixes are checked on the way. */
const BOUND = 3;

function sequences(length: number): Step[][] {
  if (length === 0) return [[]];
  return sequences(length - 1).flatMap((head) => STEPS.map((step) => [...head, step]));
}

describe("the captain's words the merge question keeps", () => {
  // Formal verification, bounded check: after a start, the merge question reads the same
  // captain's words for a task as a fresh reading of its sessions and record would, and reads
  // them fresh once any session file or the record's steers moved. The sequences that open with
  // each step have a test of their own: one test replaying all of them on real files takes nearly
  // its whole limit on GitHub.
  it.each(STEPS)(
    `reads what a fresh reading would after every sequence of ${BOUND} moves and starts: %s first`,
    async (opening) => {
      let count = 0;
      for (const rest of sequences(BOUND - 1)) {
        const sequence = [opening, ...rest];
        const state = crewTask(`${opening}${count}`);
        count += 1;
        // Two lines the captain sent before the first read, the first one's read noted ahead of the
        // session's copy, so a delivery or a note in either order reorders them.
        MOVES.steer(state);
        MOVES.steer(state);
        MOVES.note(state);
        let transcripts = reader();
        expect(asked(transcripts, state.id)).toEqual(freshWords(state.id));
        await transcripts.kept();
        const first = readFileSync(keptWordsOf(state.id), "utf8");
        for (const [index, step] of sequence.entries()) {
          if (step in MOVES) MOVES[step as keyof typeof MOVES](state);
          else {
            await transcripts.kept();
            STARTS[step as keyof typeof STARTS](state.id, first);
            transcripts = reader();
          }
          const expected = freshWords(state.id);
          const read = asked(transcripts, state.id);
          if (JSON.stringify(read) !== JSON.stringify(expected))
            expect({ sequence: sequence.slice(0, index + 1), read }).toEqual({
              sequence: sequence.slice(0, index + 1),
              read: expected,
            });
        }
        await transcripts.kept();
      }
      expect(count).toBe(STEPS.length ** (BOUND - 1));
    },
  );

  // INF-17895: the record's steers and briefs are left unread too, since a long one's words are
  // read from disk around SQLite's cache.
  it("reads no session and no event's words on the first read after a start while none moved, and reads the new line once one did", async () => {
    const state = crewTask("start");
    MOVES.steer(state);
    MOVES.deliver(state);
    MOVES.note(state);
    const before = reader();
    expect(asked(before, state.id)).toEqual([WORDS[0]]);
    await before.kept();

    const started = reader();
    const read = vi.spyOn(started, "of");
    eventReads = 0;
    expect(asked(started, state.id)).toEqual([WORDS[0]]);
    expect(asked(started, state.id)).toEqual([WORDS[0]]);
    expect(read).not.toHaveBeenCalled();
    expect(eventReads).toBe(0);

    MOVES.steer(state);
    expect(asked(started, state.id)).toEqual([WORDS[0], WORDS[1]]);
    // INF-17326: nor is the conversation read whole then.
    expect(read).not.toHaveBeenCalled();
    expect(eventReads).toBe(1);
    await started.kept();
  });

  it("keeps no words for a task whose record holds no session, so no read makes its folder", async () => {
    tasks.create({
      id: "none",
      title: "Theme toggle",
      prompt: "p",
      repoId: "r1",
      status: "active",
    });
    const transcripts = reader();
    expect(asked(transcripts, "none")).toEqual([]);
    await transcripts.kept();
    expect(existsSync(dirname(keptWordsOf("none")))).toBe(false);
  });
});
