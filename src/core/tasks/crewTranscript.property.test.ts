import {
  appendFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { CrewLine } from "@shared/crewTranscript";
import { afterAll, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { renderWake, replyWordsSpan, type TypedWake } from "../orchestrator/wakes";
import type { TaskRecord } from "../storage/taskRecords";
import { seedProject } from "../workspace/seedProject";
import {
  CREW_BLOCK_TOOLS,
  CrewTranscripts,
  entryNote,
  inputNote,
  TRANSCRIPT_EVENT_KINDS,
} from "./crewTranscript";
import { TaskService } from "./taskService";

/**
 * Since #934 a Crewmate tab read keeps the lines it built and builds only the entries that changed,
 * so an entry whose lines depend on something the reader does not watch would show old text. The
 * rule, checked over seeded random tasks of both backends:
 *
 * Whatever happened to a task's sessions and record since its last read, and however many other
 * sessions were read meanwhile, a reader that kept its lines answers the transcript a reader that
 * never read before answers.
 *
 * The expected transcript is a new reader's, which holds no line, so each case also counts the
 * lines the first reader did keep: a reader that kept none would pass without checking anything.
 */

const SEED = 20459;
const CASES = 240;
const T0 = Date.parse("2026-12-27T17:00:00.000Z");
/** The reader follows this many session files at once (`FOLLOWED_MAX`); a crowded case holds more. */
const FOLLOWED = 16;

type Line = Record<string, unknown>;
type Next = () => number;

/** A prompt a session was given, with the lane rows it carried. */
type Prompt = { text: string; rows: number[] };

type Session = {
  name: string;
  claude: boolean;
  path: string;
  /** The Claude client's own file, further along than the app's copy at `path` until that catches up. */
  client: string | null;
  lines: Line[];
  /** The end of a line its writer has not finished. */
  torn: string;
  /** The Claude messages a later line may still add a block to. */
  messages: string[];
};

type Task = {
  id: string;
  worktree: string;
  closed: boolean;
  /** Its lines are recorded as before the record noted which inputs carried them, so none names a lane row. */
  older: boolean;
  sessions: Session[];
  brief: Prompt | null;
  waiting: Prompt[];
  /** Prompts a session holds whose read the record has not noted yet, with the note to come. */
  unnoted: { rows: number[]; note: string }[];
  given: Prompt[];
  calls: string[];
};

const db = freshDatabase();
afterAll(() => db.close());
seedProject(db, { id: "r1", name: "harbour", path: "/work", delivery: "direct-pr", addedAt: 1 });
let clock = T0;
const tasks = new TaskService({ db, repos: { get: () => undefined }, now: () => clock });

const jsonl = (lines: readonly Line[]) => lines.map((line) => `${JSON.stringify(line)}\n`).join("");
const typed = (words: string): TypedWake => ({ facts: { kind: "crewmate-tab-line", words } });

/** Few words, so lines sent again and prompts quoting each other come up often. */
const WORDS = ["Sound the north berth.", "Leave the survey as it is."];
const SAID = [
  "Reading the survey.",
  "The tide first.",
  " ",
  "Two soundings differ from the survey.",
];

/** What happens more often than the rest: the conversation itself, beside what moves around it. */
const OFTEN = [
  "works",
  "works",
  "answers",
  "sends",
  "sends",
  "reads",
  "asks",
  "asks",
  "notes",
  "rewrites",
] as const;

/** One seeded task's history: what its crewmate, its app and its captain can do between two reads. */
class History {
  readonly ran = new Map<string, number>();
  readonly tasks: Task[];
  readonly steps: string[] = [];
  private ids = 0;

  constructor(
    private readonly next: Next,
    private readonly root: string,
    private readonly name: string,
    tasksHeld: number,
    sessionsHeld: number,
  ) {
    this.tasks = Array.from({ length: tasksHeld }, (_, index) => this.begin(`${name}-${index}`));
    for (const task of this.tasks) {
      for (let count = 0; count < sessionsHeld; count += 1) this.does.opens(task);
      this.does.asks(task);
    }
  }

  recordDirOf = (taskId: string) => join(this.root, taskId, "sessions");

  /** As the app resolves it: the client's own file while it holds more than the app's copy. */
  currentSession = (record: TaskRecord): string | null => {
    const live = this.tasks
      .find((task) => task.id === record.id)
      ?.sessions.find((session) => session.client);
    if (!live?.client) return null;
    return sizeOf(live.client) > sizeOf(live.path) ? live.client : live.path;
  };

  step(): Task {
    const task = pickFrom(this.next, this.tasks);
    const names = Object.keys(this.does) as (keyof typeof this.does)[];
    const name = pickFrom(this.next, [...names, ...OFTEN]);
    clock += Math.floor(this.next() * 4) * 1000;
    if (this.does[name](task) !== false) {
      this.ran.set(name, (this.ran.get(name) ?? 0) + 1);
      this.steps.push(`${task.id} ${name}`);
    }
    return task;
  }

  /** Each change, false when the task has nothing for it to change. */
  private readonly does = {
    /** The crewmate speaks or calls; a Claude message may grow by a block, replacing its entry's content. */
    works: (task: Task) => this.inSession(task, (session) => this.works(task, session)),
    /** A call answers, in its own session or another, and some calls answer twice. */
    answers: (task: Task) => {
      if (task.calls.length === 0) return false;
      const at = Math.floor(this.next() * task.calls.length);
      const call = task.calls[at] as string;
      if (this.next() < 0.85) task.calls.splice(at, 1);
      this.answers(pickFrom(this.next, task.sessions), call);
    },
    /** A line is sent to the crewmate, which its session may read later or never. */
    sends: (task: Task) => {
      const wake = typed(pickFrom(this.next, WORDS));
      const byCaptain = this.next() < 0.7;
      const row = this.next() < 0.1 || !task.older ? this.id() : null;
      tasks.turns.recordSteer(task.id, {
        text: renderWake(wake),
        actor: byCaptain ? "captain" : "firstmate",
        outcome: pickFrom(this.next, ["mid-turn", "queued-next-turn", "recorded-held"]),
        via: byCaptain ? "crewmate-tab" : "tool",
        decision: null,
        cardId: null,
        inboxId: row,
        words: replyWordsSpan(wake),
      });
      task.waiting.push({ text: renderWake(wake), rows: row === null ? [] : [row] });
    },
    /** The session reads some of the lines waiting, or one of the app's own, as one prompt. */
    reads: (task: Task) => {
      const carried = task.waiting.splice(0, Math.floor(this.next() * 4));
      return this.prompts(task, {
        text: carried.map(({ text }) => text).join("\n\n") || "Check 4 passed.",
        rows: carried.flatMap(({ rows }) => rows),
      });
    },
    /** A prompt a session was given is given again, there or in another session. */
    asks: (task: Task) => {
      const again = task.given.length > 0 ? pickFrom(this.next, task.given) : task.brief;
      return this.prompts(task, again ?? { text: "Goal: sound the harbour.", rows: [] });
    },
    /** The record notes a read after the transcript may have shown its prompt, a row at a time. */
    notes: (task: Task) => {
      const late = task.unnoted[0];
      if (!late) return false;
      tasks.turns.notePromptRows(task.id, late.rows.splice(0, 1), late.note);
      if (late.rows.length === 0) task.unnoted.shift();
    },
    stops: (task: Task) => {
      tasks.turns.recordInterrupt(task.id, {
        actor: "captain",
        mode: "interrupt",
        effect: this.next() < 0.7 ? "aborted-turn" : "requested",
        via: "crewmate-tab",
        decision: null,
      });
    },
    /** A saved session is written again whole, with words replaced or entries gone. */
    rewrites: (task: Task) =>
      this.inSession(task, (session) => {
        this.settles(session);
        const at = 1 + Math.floor(this.next() * session.lines.length);
        const change = this.next();
        if (change < 0.5)
          session.lines = session.lines.map((line) =>
            JSON.parse(JSON.stringify(line).replaceAll("survey", "[removed]")),
          );
        else if (change < 0.8) session.lines.splice(at, 1 + Math.floor(this.next() * 3));
        else session.lines.length = Math.min(session.lines.length, at);
        writeFileSync(`${session.path}.next`, jsonl(session.lines));
        this.setAside(session.path);
        renameSync(`${session.path}.next`, session.path);
      }),
    leaves: (task: Task) => {
      if (task.sessions.length < 2) return false;
      const [gone] = task.sessions.splice(Math.floor(this.next() * task.sessions.length), 1);
      if (!gone) return false;
      this.settles(gone);
      this.setAside(gone.path);
    },
    /** A new session, which may open with the last lines of another, their ids and calls included. */
    opens: (task: Task) => {
      const claude = this.next() < 0.6;
      const name = `s${this.id()}`;
      const path = join(this.recordDirOf(task.id), `${name}.jsonl`);
      const from = task.sessions.find((session) => session.claude === claude);
      for (const session of task.sessions) this.settles(session);
      const client =
        claude && this.next() < 0.8 ? join(this.root, "client", `${name}.jsonl`) : null;
      const session = { name, claude, path, client, lines: [], torn: "", messages: [] };
      task.sessions.push(session);
      if (!claude)
        this.write(session, { type: "session", version: 3, id: name, timestamp: this.at() });
      if (!from || this.next() < 0.7) return;
      for (const line of from.lines.slice(1).slice(-4))
        this.write(session, claude ? { ...line, sessionId: name } : line);
    },
    /** The task's working copy is another folder, as after a move between computers. */
    moves: (task: Task) => {
      task.worktree = pickFrom(this.next, ["/work/harbour", "/work/harbour-2", ""]);
    },
    closes: (task: Task) => {
      task.closed = !task.closed;
    },
    /** The app's copy catches up with the client's file, and stands in for it from here on. */
    copies: (task: Task) => {
      const live = task.sessions.find((session) => session.client);
      if (!live) return false;
      this.settles(live);
    },
  };

  private begin(id: string): Task {
    mkdirSync(this.recordDirOf(id), { recursive: true });
    mkdirSync(join(this.root, "client"), { recursive: true });
    tasks.create({ id, title: "Harbour", prompt: "p", repoId: "r1", status: "active" });
    const task: Task = {
      id,
      worktree: "/work/harbour",
      closed: false,
      older: this.next() < 0.4,
      sessions: [],
      brief: null,
      waiting: [],
      unnoted: [],
      given: [],
      calls: [],
    };
    if (this.next() < 0.7) {
      const goal = "Goal: sound the harbour against the survey.";
      const row = this.id();
      tasks.recordBrief(id, [goal], row);
      if (this.next() < 0.4) this.does.sends(task);
      const lane = task.waiting.splice(0);
      const context = "\n\nDirections: Leave the survey as it is.";
      const head = [goal, ...lane.map(({ text }) => text)].join("\n\n");
      const rows = [row, ...lane.flatMap((prompt) => prompt.rows)];
      task.brief = { text: head + context, rows };
      // The turn keeps its context's length before its session holds the prompt, for an attempt
      // the session refused as well; a prompt sent before turns kept it has none.
      if (this.next() < 0.3) tasks.turns.notePromptContext(id, rows, `${head}\n\nRefused.`, 10);
      if (this.next() < 0.8)
        tasks.turns.notePromptContext(id, rows, task.brief.text, context.length);
    }
    return task;
  }

  private id(): number {
    this.ids += 1;
    return this.ids;
  }

  /** A time for a line: now, or a little before, as a line queued behind another is stamped. */
  private at(): string {
    return new Date(clock - (this.next() < 0.2 ? 5000 : 0)).toISOString();
  }

  private inSession(task: Task, act: (session: Session) => void): boolean {
    if (task.sessions.length === 0) return false;
    const last = task.sessions.at(-1) as Session;
    act(this.next() < 0.5 ? last : pickFrom(this.next, task.sessions));
    return true;
  }

  /** An entry's own id and time; a Pi entry may have neither, and takes its place and the time before it. */
  private entry(session: Session, back: Line): Line {
    const id = `e${this.id()}`;
    const timed = this.next() < 0.9 ? { timestamp: this.at() } : {};
    if (session.claude) return { sessionId: session.name, uuid: id, ...timed, ...back };
    return { ...(this.next() < 0.9 ? { id } : {}), ...timed, ...back };
  }

  private works(task: Task, session: Session): void {
    if (this.next() < 0.08) {
      const summary = "So far.";
      const message = { role: "user", content: summary };
      const compacted = session.claude
        ? { type: "user", isCompactSummary: true, message }
        : { type: "compaction", summary };
      this.write(session, this.entry(session, compacted));
      return;
    }
    const failed = this.next() < 0.08;
    const blocks = Array.from({ length: failed ? 0 : 1 + Math.floor(this.next() * 3) }, () =>
      this.block(task),
    );
    if (!session.claude) {
      const content = blocks.map((block) =>
        block.type === "tool_use"
          ? { type: "toolCall", id: block.id, name: block.name, arguments: block.input }
          : block,
      );
      const end = failed ? { stopReason: "error", errorMessage: "The provider is busy." } : {};
      const message = { role: "assistant", content, ...end };
      this.write(session, this.entry(session, { type: "message", message }));
      return;
    }
    if (failed) {
      const content = [{ type: "text", text: "The provider is busy." }];
      const message = { id: `m${this.id()}`, role: "assistant", content };
      const line = { type: "assistant", isApiErrorMessage: true, message };
      this.write(session, this.entry(session, line));
      return;
    }
    // The client writes one line per block, and other lines may come between two of one message.
    for (const block of blocks) {
      const grows = session.messages.length > 0 && this.next() < 0.5;
      const id = grows ? pickFrom(this.next, session.messages) : `m${this.id()}`;
      if (!grows) session.messages = [...session.messages, id].slice(-3);
      const message = { id, role: "assistant", content: [block] };
      this.write(session, this.entry(session, { type: "assistant", message }));
    }
  }

  private block(task: Task): Line {
    if (this.next() < 0.45) return { type: "text", text: pickFrom(this.next, SAID) };
    const file_path = `/work/harbour/src/berth-${Math.floor(this.next() * 4)}.ts`;
    const [name, input] = pickFrom<readonly [string, Line]>(this.next, [
      ["Read", { file_path }],
      ["Edit", { file_path, old_string: "depth: 3", new_string: "depth: 4" }],
      ["Bash", { command: "pnpm test berth", description: "Run the survey tests" }],
      [CREW_BLOCK_TOOLS.plan, { text: "Sounding.", plan: [{ label: "Sound", state: "current" }] }],
      [CREW_BLOCK_TOOLS.report, { text: "The survey is done." }],
    ]);
    const id = `c${this.id()}`;
    task.calls.push(id);
    return { type: "tool_use", id, name, input };
  }

  private answers(session: Session, call: string): void {
    const picture = this.next() < 0.2;
    const text = {
      type: "text",
      text: pickFrom(this.next, ["the survey\ncharts", "a survey", ""]),
    };
    const failed = this.next() < 0.2;
    if (session.claude) {
      const source = { type: "base64", media_type: "image/png", data: "aGFyYm91cg==" };
      const content = [text, ...(picture ? [{ type: "image", source }] : [])];
      const result = { type: "tool_result", tool_use_id: call, content, is_error: failed };
      const message = { role: "user", content: [result] };
      this.write(session, this.entry(session, { type: "user", message }));
      return;
    }
    const image = { type: "image", data: "aGFyYm91cg==", mimeType: "image/png" };
    const content = [text, ...(picture ? [image] : [])];
    const message = { role: "toolResult", toolCallId: call, content, isError: failed };
    this.write(session, this.entry(session, { type: "message", message }));
  }

  /** A session is given a prompt, whose read the record notes now, later or never. */
  private prompts(task: Task, prompt: Prompt): boolean {
    return this.inSession(task, (session) => {
      const user = { role: "user", content: prompt.text };
      const folded = session.claude && this.next() < 0.4;
      const line = this.entry(
        session,
        folded
          ? {
              type: "attachment",
              attachment: {
                type: "queued_command",
                source_uuid: `q${this.id()}`,
                prompt: prompt.text,
              },
            }
          : session.claude
            ? { type: "user", message: user }
            : { type: "message", message: user },
      );
      this.write(session, line);
      if (prompt.rows.length > 0 || task.older) task.given = [...task.given, prompt].slice(-3);
      const queued = (line.attachment as Line | undefined)?.source_uuid;
      const held = session.claude
        ? `id:${queued ?? line.uuid}`
        : line.id === undefined
          ? undefined
          : `id:${session.name}/${line.id}`;
      // A prompt an earlier run of the app gave is noted by its entry alone.
      const adopted = held !== undefined && this.next() < 0.3;
      const note = adopted ? entryNote(held) : inputNote(prompt.text, held);
      const when = this.next();
      if (when < 0.45) tasks.turns.notePromptRows(task.id, prompt.rows, note);
      else if (when < 0.9 && prompt.rows.length > 0)
        task.unnoted.push({ rows: [...prompt.rows], note });
    });
  }

  /** Adds a line to the session's file, its end left out for now when its writer is not done with it. */
  private write(session: Session, line: Line): void {
    session.lines.push(line);
    const text = session.torn + jsonl([line]);
    const end = this.next() < 0.1 ? Math.floor(this.next() * text.length) : text.length;
    session.torn = text.slice(end);
    appendFileSync(session.client ?? session.path, text.slice(0, end));
    if (session.client && this.next() < 0.3) this.copyUp(session);
  }

  private copyUp(session: Session): void {
    if (!session.client) return;
    const whole = jsonl(session.lines);
    const held = whole.length - session.torn.length;
    appendFileSync(session.path, whole.slice(sizeOf(session.path), held));
  }

  /** The session's writer is done with it for now: its last line is whole, and the app's copy is up to date. */
  private settles(session: Session): void {
    appendFileSync(session.client ?? session.path, session.torn);
    session.torn = "";
    this.copyUp(session);
    session.client = null;
  }

  /** Out of the record's folder but never deleted, so no later file is given its inode. */
  private setAside(path: string): void {
    const aside = join(this.root, "aside", `${this.id()}`);
    mkdirSync(dirname(aside), { recursive: true });
    renameSync(path, aside);
  }
}

function sizeOf(path: string): number {
  return existsSync(path) ? statSync(path).size : 0;
}

it(`answers from the lines it kept what a new reader answers, over ${CASES} histories from seed ${SEED}`, () => {
  const seen = { reads: 0, kept: 0, built: 0, crowded: 0 };
  const ran = new Map<string, number>();
  for (let index = 0; index < CASES; index += 1) {
    const next = seededRandom(SEED + index);
    clock = T0;
    const crowded = index % 12 === 0;
    const many = FOLLOWED + 1 + Math.floor(next() * 3);
    const manyTasks = next() < 0.5;
    const history = new History(
      next,
      scratchDir("infinitary-kept-lines-"),
      `case${index}`,
      crowded && manyTasks ? many : next() < 0.3 ? 2 : 1,
      crowded && !manyTasks ? many : 1,
    );
    const options = {
      recordDirOf: history.recordDirOf,
      currentSession: history.currentSession,
      linesMax: pickFrom(next, [8, 24, undefined, undefined]),
    };
    const reader = new CrewTranscripts(options);
    const lines = new WeakSet<CrewLine>();
    const read = (task: Task) => {
      const { id, worktree, closed } = task;
      const record = { id, worktreeDir: worktree } as TaskRecord;
      const events = tasks.eventsOfKinds(id, TRANSCRIPT_EVENT_KINDS);
      const from = (transcripts: CrewTranscripts) => {
        const transcript = transcripts.of(record, events, closed, (one) => tasks.servedBrief(one));
        return { lines: transcript.lines, earlier: transcript.earlier };
      };
      const answer = from(reader);
      expect(answer, `case ${index}, reading ${id} after ${history.steps.join(", ")}`).toEqual(
        from(new CrewTranscripts(options)),
      );
      seen.reads += 1;
      for (const line of answer.lines) {
        if (lines.has(line)) seen.kept += 1;
        else seen.built += 1;
        lines.add(line);
      }
    };
    for (const task of history.tasks) read(task);
    for (let step = crowded ? 12 : 40; step > 0; step -= 1) {
      const changed = history.step();
      // Several changes may pass between two reads, and other tasks are read meanwhile.
      if (next() < 0.7) read(changed);
      if (next() < (crowded ? 0.5 : 0.2)) for (const task of history.tasks) read(task);
      if (history.tasks.flatMap((task) => task.sessions).length > FOLLOWED) seen.crowded += 1;
    }
    for (const task of history.tasks) read(task);
    for (const [name, count] of history.ran) ran.set(name, (ran.get(name) ?? 0) + count);
  }
  // The cases reach what the rule is about: every kind of change, and reads that kept lines.
  for (const [name, count] of ran) expect(count, name).toBeGreaterThan(CASES / 5);
  expect(ran.size).toBe(13);
  expect(seen.kept).toBeGreaterThan(seen.built);
  expect(seen.built).toBeGreaterThan(CASES * 10);
  expect(seen.crowded).toBeGreaterThan(CASES / 4);
}, 60_000);

// The difference the histories above found: a kept read named files by the working copy the task
// had before it moved, until its session or record changed.
it("names a call's file by the task's working copy again once only that copy moved", () => {
  const root = scratchDir("infinitary-kept-lines-");
  mkdirSync(join(root, "t1", "sessions"), { recursive: true });
  const call = { type: "tool_use", id: "c1", name: "Read", input: { file_path: "/new/berth.ts" } };
  const message = { id: "m1", role: "assistant", content: [call] };
  const line = { sessionId: "s1", uuid: "e1", timestamp: "2026-12-27T17:00:00.000Z" };
  writeFileSync(
    join(root, "t1", "sessions", "s1.jsonl"),
    jsonl([{ ...line, type: "assistant", message }]),
  );
  const reader = new CrewTranscripts({ recordDirOf: (id) => join(root, id, "sessions") });
  const read = (worktreeDir: string) =>
    reader.of({ id: "t1", worktreeDir } as TaskRecord, [], false);
  const before = read("/old");
  expect(before.lines).toMatchObject([{ kind: "tool", target: "/new/berth.ts" }]);
  const moved = read("/new");
  expect(moved.lines).toMatchObject([{ kind: "tool", target: "berth.ts" }]);
  expect(moved.revision).not.toBe(before.revision);
  expect(read("/new")).toBe(moved);
});
