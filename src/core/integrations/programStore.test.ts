import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { GOOGLE_DATA_KEPT } from "@shared/integrations";
import { fencedAnswer, GOOGLE_DATA_FENCE } from "@shared/outsideData";
import { EARLIER_DELETED_NOTES, outsideDataDeletedNote } from "@shared/savedOutsideData";
import { X_CONTENT, X_DATA_FENCE, X_DATA_KEPT_DAYS } from "@shared/x";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { outsidePlaces } from "../../../tests/helpers/outsidePlaces";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { RunningOutput } from "../jobs/jobManager";
import { appPathsFor, crewmateSessionsDir } from "../paths";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { OutsideReads } from "./outsideReads";
import { type PlacedOutsideVisit, SavedOutsideData } from "./savedOutsideData";

/**
 * INF-17920: "Google or X content past its days, or deleted by the person,
 * no longer stays in the Antigravity program's own conversation store". Its
 * databases are never read or edited, so a store holding due words goes
 * whole, and that task's next turn starts a new conversation.
 *
 * Each store is made up in the shape a real one has: a SQLite file with the
 * program's own tables and page settings, and its text files beside it.
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const READ_AT = Date.UTC(2026, 10, 1, 12, 20);
const ID = "11111111-2222-4333-8444-555555555555";
const GOOGLE = "The invoice 2214 for the October shoot is due by Nov 4";
const X = "Shipping the new studio lamp on Tuesday, preorders open";
const REPLY = "I answered Lena.";
const NOTE = outsideDataDeletedNote(GOOGLE_DATA_KEPT.what);

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(path) : [path];
  });
}

/** Every file under a folder whose bytes hold these words, databases included. */
const holding = (dir: string, words: string) =>
  filesUnder(dir).filter((file) => readFileSync(file).includes(words));

const google = (at = READ_AT) =>
  fencedAnswer(GOOGLE, { label: GOOGLE_DATA_FENCE, value: "00aa11bb22cc33dd", at });
const fromX = (at = READ_AT) =>
  fencedAnswer(X, { label: X_DATA_FENCE, value: "44ee55ff66aa77bb", at });

function world() {
  const paths = appPathsFor(join(scratchDir("infinitary-program-store-"), "userData"));
  const clock = { now: READ_AT + DAY };
  const tasks = new TaskService({ db: openInMemoryDatabase(), strict: true });
  seedTask(tasks, { id: "t-lena", title: "Answer Lena", status: "idle" });
  const busy = new Set<string>();
  const released: string[] = [];
  /** What the task's commands running now have printed. */
  const running: RunningOutput[] = [];
  const placed: { asked: { task: string; store: boolean }[]; answers: PlacedOutsideVisit[] } = {
    asked: [],
    answers: [],
  };
  const start = () => {
    const reads = new OutsideReads(paths.integrationsDir);
    const saved = new SavedOutsideData({
      paths,
      reads,
      task: (id) => tasks.get(id),
      tasks: () => tasks.list(),
      openTasks: () => tasks.liveOrClosedSinceIds(Number.POSITIVE_INFINITY),
      kept: () => [
        { label: GOOGLE_DATA_FENCE, ...GOOGLE_DATA_KEPT },
        { label: X_DATA_FENCE, days: X_DATA_KEPT_DAYS, what: X_CONTENT },
      ],
      legacy: () => [],
      claudeConfigDirs: () => [],
      firstmateClaudeSessions: () => [],
      conversations: {
        busy: (reader) => busy.has(reader),
        release: async (reader) => {
          released.push(reader);
          return true;
        },
        held: () => false,
      },
      placed: async ({ id }, { store }) => {
        placed.asked.push({ task: id, store });
        return placed.answers.shift() ?? "unchanged";
      },
      places: outsidePlaces(),
      running: () => running,
      now: () => clock.now,
      log: () => {},
    });
    return { reads, saved };
  };
  /** What a crewmate on Antigravity saved once it was handed `text`: the app's record and the program's store. */
  const conversation = (text: string, task = "t-lena") => {
    const sessions = crewmateSessionsDir(paths, task);
    const program = join(sessions, "antigravity", "antigravity-cli");
    const output = join(program, "brain", ID, ".system_generated/steps/3/output.txt");
    const store = join(program, "conversations", `${ID}.db`);
    mkdirSync(dirname(output), { recursive: true });
    mkdirSync(dirname(store), { recursive: true });
    const message = (role: string, words: string) =>
      `${JSON.stringify({ type: "message", timestamp: new Date(READ_AT).toISOString(), message: { role, content: [{ type: "text", text: words }] } })}\n`;
    const record = join(sessions, `${ID}.jsonl`);
    writeFileSync(record, message("toolResult", text) + message("assistant", REPLY));
    writeFileSync(output, text);
    const db = new Database(store);
    db.pragma("page_size = 32768");
    db.pragma("journal_mode = WAL");
    db.exec(
      "CREATE TABLE steps (idx integer PRIMARY KEY, step_type integer NOT NULL, step_payload blob)",
    );
    db.prepare("INSERT INTO steps VALUES (3, 132, ?)").run(Buffer.from(text));
    db.close();
    for (const file of filesUnder(sessions)) utimesSync(file, READ_AT / 1000, READ_AT / 1000);
    return { sessions, record, store, program: join(sessions, "antigravity") };
  };
  return {
    ...start(),
    paths,
    clock,
    tasks,
    busy,
    released,
    running,
    placed,
    conversation,
    restart: start,
  };
}

describe("the Antigravity program's store of an open task", () => {
  it("goes whole once Google's and X's words in it are 30 days old, and the app's own record stays", async () => {
    const w = world();
    const at = w.conversation(`${google()}\n${fromX()}`);
    w.reads.note("t-lena", READ_AT, GOOGLE_DATA_FENCE);

    w.clock.now = READ_AT + 30 * DAY - HOUR;
    await w.saved.sweep();
    expect(existsSync(at.store)).toBe(true);
    expect(w.released).toEqual([]);

    w.clock.now = READ_AT + 30 * DAY + HOUR;
    await w.saved.sweep();
    expect(existsSync(at.program)).toBe(false);
    expect(holding(w.paths.userData, GOOGLE)).toEqual([]);
    expect(holding(w.paths.userData, X)).toEqual([]);
    expect(readFileSync(at.record, "utf8")).toContain(NOTE);
    expect(readFileSync(at.record, "utf8")).toContain(REPLY);
    expect(w.released).toEqual(["t-lena"]);
  });

  it("goes at once when the person deletes the words, of one kind or of all, and is counted", async () => {
    for (const label of [undefined, X_DATA_FENCE]) {
      const w = world();
      const at = w.conversation(fromX());
      w.reads.note("t-lena", READ_AT, X_DATA_FENCE);
      expect(await w.saved.deleteNow(label)).toEqual({ conversations: 1, waiting: 0 });
      expect(existsSync(at.program)).toBe(false);
      expect(holding(w.paths.userData, X)).toEqual([]);
    }
  });

  // The program can cut or drop a text file its database still holds whole.
  it("goes on the ledger's word alone when no text file holds the words, by their days or their kind's delete", async () => {
    for (const how of ["days", "delete", "other kind's delete"]) {
      const w = world();
      const at = w.conversation(google());
      writeFileSync(at.record, "");
      for (const file of holding(join(at.program, "antigravity-cli/brain"), GOOGLE))
        writeFileSync(file, "");
      w.reads.note("t-lena", READ_AT, GOOGLE_DATA_FENCE);
      if (how === "days") {
        w.clock.now = READ_AT + 31 * DAY;
        await w.saved.sweep();
      } else await w.saved.deleteNow(how === "delete" ? GOOGLE_DATA_FENCE : X_DATA_FENCE);
      expect(holding(w.paths.userData, GOOGLE), how).toHaveLength(
        how === "other kind's delete" ? 1 : 0,
      );
    }
  });

  it("stays through every delete and sweep when it holds none of the words", async () => {
    const w = world();
    const at = w.conversation("The print proof is aligned.");
    w.busy.add("t-lena");
    expect(await w.saved.deleteNow()).toEqual({ conversations: 0, waiting: 1 });
    w.busy.clear();
    w.clock.now += 31 * DAY;
    await w.saved.sweep();
    expect(await w.saved.deleteNow()).toEqual({ conversations: 0, waiting: 0 });
    expect(existsSync(at.store)).toBe(true);
    expect(w.released).toEqual([]);
  });

  it("stays when only another kind's words are deleted", async () => {
    const w = world();
    const at = w.conversation(google());
    w.reads.note("t-lena", READ_AT, GOOGLE_DATA_FENCE);
    await w.saved.deleteNow(X_DATA_FENCE);
    expect(existsSync(at.store)).toBe(true);
  });

  it("waits for a turn under way, then goes", async () => {
    const w = world();
    const at = w.conversation(google());
    w.reads.note("t-lena", READ_AT, GOOGLE_DATA_FENCE);
    w.busy.add("t-lena");
    expect(await w.saved.deleteNow()).toEqual({ conversations: 0, waiting: 1 });
    expect(existsSync(at.store)).toBe(true);
    w.busy.clear();
    w.clock.now += 60_000;
    await w.saved.sweep();
    expect(existsSync(at.program)).toBe(false);
  });

  // One working day's reads come due an hour at a time.
  it("goes once for reads of several hours, and the conversation begun since stays, after a restart too", async () => {
    const w = world();
    w.conversation(google());
    for (const hours of [0, 1, 2])
      w.reads.note("t-lena", READ_AT + hours * HOUR, GOOGLE_DATA_FENCE);
    w.clock.now = READ_AT + 30 * DAY + HOUR;
    await w.saved.sweep();
    const next = w.conversation("The print proof is aligned.");
    w.clock.now += HOUR;
    await w.saved.sweep();
    w.clock.now += HOUR;
    await w.restart().saved.sweep();
    expect(existsSync(next.store)).toBe(true);
    expect(w.released).toEqual(["t-lena"]);
  });
});

// The rule INF-17915 carries: a saved output that is still due is by itself no sign
// that the conversation held due words, while its own text is.
describe("a store begun after the one that held the words went", () => {
  it.each([
    { due: "a command's saved output", stays: true },
    { due: "the conversation's own text", stays: false },
  ])("with only $due still due, stays: $stays", async ({ due, stays }) => {
    const w = world();
    const first = w.conversation(google());
    w.reads.note("t-lena", READ_AT, GOOGLE_DATA_FENCE);
    // Its command runs on past the first pass, so the task is visited again a minute later.
    w.running.push({ text: google() });
    w.clock.now = READ_AT + 31 * DAY;
    await w.saved.sweep();
    expect(existsSync(first.program)).toBe(false);

    const next = w.conversation(stays ? "The print proof is aligned." : google());
    const output = join(w.paths.crewmatesDir, "t-lena", "command-output", "b7k2x9qpd.txt");
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, stays ? google() : "Nothing of Google's.");
    w.running.length = 0;
    w.clock.now += 60_000;
    await w.saved.sweep();
    expect(existsSync(next.store), due).toBe(stays);
    expect(w.released).toEqual(stays ? ["t-lena"] : ["t-lena", "t-lena"]);
    expect(holding(w.paths.userData, GOOGLE)).toEqual([]);
  });
});

describe("a store whose text an earlier version had already cleaned", () => {
  it("goes at the first pass, once, and one with no note in its text stays", async () => {
    for (const note of [NOTE, ...Object.values(EARLIER_DELETED_NOTES).flatMap((n) => n ?? [])]) {
      const w = world();
      seedTask(w.tasks, { id: "t-other", title: "Align the proof", status: "idle" });
      const cleaned = w.conversation(note);
      const other = w.conversation("The print proof is aligned.", "t-other");
      await w.saved.sweep();
      expect(existsSync(cleaned.program)).toBe(false);
      expect(existsSync(other.store)).toBe(true);

      // The new conversation reads the note in the record the app points it to.
      const next = w.conversation(note);
      w.clock.now += 40 * DAY;
      await w.restart().saved.sweep();
      expect(existsSync(next.store)).toBe(true);
    }
  });
});

/** That computer's answer once it removed the store. */
const WENT = { visit: "changed", stays: [], storeWent: true } as const;

describe("the store of a task on a computer that runs work", () => {
  // It removes one on its own text's word too, and before the rest of a clean-up it could not finish.
  it("is known gone from its answer, so only what is read since makes the next one due", async () => {
    for (const visit of ["changed", "waiting"] as const) {
      const w = world();
      seedTask(w.tasks, {
        id: "t-there",
        title: "Answer Lena there",
        status: "running",
        deviceId: "875ece86-3e09-4c54-a108-15fafad9b31b",
      });
      w.reads.note("t-there", READ_AT, X_DATA_FENCE);
      w.placed.answers.push({ ...WENT, visit });
      await w.saved.deleteNow(GOOGLE_DATA_FENCE);
      const later = READ_AT + 10 * DAY;
      w.reads.note("t-there", later, X_DATA_FENCE);
      for (const read of [READ_AT, later]) {
        w.clock.now = read + 30 * DAY + HOUR;
        await w.saved.sweep();
      }
      expect(
        w.placed.asked.map(({ store }) => store),
        visit,
      ).toEqual([false, false, true]);
    }
  });

  it("is that computer's to remove, asked until it answers and then no more", async () => {
    const w = world();
    seedTask(w.tasks, {
      id: "t-there",
      title: "Answer Lena there",
      status: "running",
      deviceId: "875ece86-3e09-4c54-a108-15fafad9b31b",
    });
    for (const hours of [0, 1]) w.reads.note("t-there", READ_AT + hours * HOUR, GOOGLE_DATA_FENCE);
    w.clock.now = READ_AT + 30 * DAY + HOUR;
    w.placed.answers.push({ computer: "Mac mini", until: "update" }, "waiting", WENT);
    for (let pass = 0; pass < 3; pass += 1) {
      await w.saved.sweep();
      w.clock.now += 60_000;
    }
    // The next hour's words are due too, and the store that held them is gone.
    w.clock.now += HOUR;
    await w.saved.sweep();
    expect(w.placed.asked).toEqual([
      { task: "t-there", store: true },
      { task: "t-there", store: true },
      { task: "t-there", store: true },
      { task: "t-there", store: false },
    ]);
  });

  // INF-17555's visit for a saved file alone leaves the conversation, its store included.
  it("is still that computer's to remove after a visit for a saved file alone", async () => {
    const w = world();
    seedTask(w.tasks, {
      id: "t-there",
      title: "Answer Lena there",
      status: "running",
      deviceId: "875ece86-3e09-4c54-a108-15fafad9b31b",
    });
    w.reads.note("t-there", READ_AT, GOOGLE_DATA_FENCE);
    w.reads.saved("t-there", "invoice.pdf", GOOGLE_DATA_FENCE, READ_AT);
    // The file is due to the moment, its conversation's words once their hour has passed.
    w.clock.now = READ_AT + 30 * DAY;
    w.placed.answers.push("unchanged", WENT);
    await w.saved.sweep();
    w.clock.now += HOUR;
    await w.saved.sweep();
    expect(w.placed.asked).toEqual([
      { task: "t-there", store: false },
      { task: "t-there", store: true },
    ]);
  });

  it("goes from this computer's copy once that computer is no longer on the list", async () => {
    const w = world();
    seedTask(w.tasks, {
      id: "t-gone",
      title: "Answer Lena there",
      status: "running",
      deviceId: "875ece86-3e09-4c54-a108-15fafad9b31b",
    });
    const at = w.conversation(google(), "t-gone");
    w.reads.note("t-gone", READ_AT, GOOGLE_DATA_FENCE);
    w.placed.answers.push("gone");
    w.clock.now = READ_AT + 31 * DAY;
    await w.saved.sweep();
    expect(existsSync(at.program)).toBe(false);
  });
});
