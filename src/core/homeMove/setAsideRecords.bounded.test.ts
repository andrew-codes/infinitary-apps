import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { GOOGLE_DATA_KEPT } from "@shared/integrations";
import { fencedAnswer, GOOGLE_DATA_FENCE } from "@shared/outsideData";
import { SET_ASIDE_WORDS_ORDER, setAsideWordsOrders } from "@shared/outsideWordsSetAside";
import { outsideDataDeletedNote } from "@shared/savedOutsideData";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { OutsideDue } from "../integrations";
import { openDatabase } from "../storage/db";
import { encodeWake, FIRSTMATE_RECIPIENT } from "../storage/inboxStore";
import { SettingsStore } from "../storage/settingsStore";
import { setAsideWordsOnWork } from "./outsideWordsSetAside";
import { homeSetAsideWords } from "./outsideWordsSetAsideHome";

/**
 * INF-17483: "Google or X content past its days, or deleted by the person,
 * also goes from the first mate's own conversation, rule runs and waiting
 * messages that a move set aside under moved-away, and from the Claude
 * client's saved transcripts on the computer it left." Every record here is
 * made up, over real files and databases as the app lays them out.
 */

const DAY = 24 * 60 * 60 * 1000;
const READ_AT = Date.UTC(2026, 8, 20, 16, 5);
const LATER_AT = READ_AT + 10 * DAY;
const WORDS = "The invoice for the October shoot is attached.";
const LATER_WORDS = "Payment is due by November 4.";
const OWN = "I answered Lena.";
const NOTE = outsideDataDeletedNote(GOOGLE_DATA_KEPT.what);
const TASK = "t-lena";
const SESSION = "b0cd136b-1ae0-4fc3-b4e1-3c8a17807411";
/** The session the first mate was in as it left, whose first copy the app had not made. */
const UNCOPIED = "0f3b1a52-7c1d-4a86-9f55-0d5b0c1e7a44";
const TASK_SESSION = "5f0c1f0e-93d2-4c1b-8a4e-6a1c2b7d9e10";

const due = (until: number): OutsideDue => ({
  kinds: [{ label: GOOGLE_DATA_FENCE, until, note: NOTE }],
  legacy: [],
});
const PASSES = {
  "the older words are due": { until: READ_AT, older: false, later: true },
  "the person deletes them all": { until: LATER_AT + DAY, older: false, later: false },
  "nothing is due": { until: READ_AT - DAY, older: true, later: true },
};

function put(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

const fenced = (words: string, at: number) =>
  fencedAnswer(words, { label: GOOGLE_DATA_FENCE, value: "0123456789abcdef", at });
const TEXT = `${fenced(WORDS, READ_AT)}\n${OWN}\n${fenced(LATER_WORDS, LATER_AT)}`;
const LINES = `${[fenced(WORDS, READ_AT), OWN, fenced(LATER_WORDS, LATER_AT)]
  .map((text) =>
    JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text }] } }),
  )
  .join("\n")}\n`;

/** The database a first mate left: a rule's run, a message no turn was handed and one its last turn was. */
function leaveDatabase(dir: string): void {
  mkdirSync(dir, { recursive: true });
  const db = openDatabase(dir);
  new SettingsStore(db).setFirstmateClaudeSession(UNCOPIED);
  db.prepare(
    "INSERT INTO schedule_runs (schedule_id, revision, planned_at, fired_at, prompt, events, found) VALUES ('mail', 1, ?, ?, ?, ?, ?)",
  ).run(
    READ_AT,
    READ_AT,
    `Prompt. ${TEXT}`,
    JSON.stringify([{ id: "m1", summary: TEXT }]),
    `Found. ${TEXT}`,
  );
  const message = db.prepare(
    "INSERT INTO inbox (recipient, payload, created_at, delivered_at) VALUES (?, ?, ?, ?)",
  );
  message.run(FIRSTMATE_RECIPIENT, encodeWake(`Waiting. ${TEXT}`), READ_AT, null);
  message.run(FIRSTMATE_RECIPIENT, encodeWake(`Handed. ${TEXT}`), READ_AT, READ_AT);
  db.close();
}

function databaseTexts(dir: string): Record<string, string> {
  const db = new Database(join(dir, "firstmate.db"), { readonly: true });
  try {
    const run = db.prepare("SELECT prompt, events, found FROM schedule_runs").get() as {
      prompt: string;
      events: string;
      found: string;
    };
    const [waiting, handed] = db.prepare("SELECT payload FROM inbox ORDER BY id").all() as {
      payload: string;
    }[];
    return {
      "a run's prompt": run.prompt,
      "a run's event": run.events,
      "what a run found": run.found,
      "a waiting message": waiting?.payload ?? "",
      "a message its last turn was handed": handed?.payload ?? "",
    };
  } finally {
    db.close();
  }
}

/** One computer with a first mate's record and a task's folder set aside at `place`, and the Claude client's files for both. */
function computer(place: string) {
  const root = scratchDir("infinitary-set-aside-record-");
  const homeData = join(root, "userData");
  const terminal = join(root, ".claude");
  const aside = join(homeData, "moved-away", place);
  leaveDatabase(aside);
  const client = (folder: string, session: string) => join(folder, "projects/-made-up", session);
  const files = {
    "a Pi conversation": put(join(aside, "firstmate/sessions/s1.jsonl"), LINES),
    "the copy of a Claude conversation": put(
      join(aside, `firstmate/claude/${SESSION}.jsonl`),
      LINES,
    ),
    "a retired supervision's": put(join(aside, "supervision/sessions/s1.jsonl"), LINES),
    "a long output": put(join(aside, "overflow/use_integration-0a1b2c3d.txt"), TEXT),
    "a task's copy": put(join(aside, `crewmates/${TASK}/sessions/${TASK_SESSION}.jsonl`), LINES),
  };
  const firstmateClient = {
    "the client's transcript": put(`${client(terminal, SESSION)}.jsonl`, LINES),
    "the client's transcript in an account's folder": put(
      `${client(join(root, ".claude-infinitary-ada"), SESSION)}.jsonl`,
      LINES,
    ),
    "an output the client saved": put(
      join(client(terminal, SESSION), "tool-results/toolu_01.txt"),
      TEXT,
    ),
  };
  const uncopied = put(`${client(terminal, UNCOPIED)}.jsonl`, LINES);
  const taskClient = put(`${client(terminal, TASK_SESSION)}.jsonl`, LINES);
  // Neither is a set-aside conversation's: another program's session, and the person's own pasted text.
  const others = [
    put(`${client(terminal, "9d8c7b6a-0000-4000-8000-000000000001")}.jsonl`, LINES),
    put(join(aside, "overflow/pasted-text-0a1b2c3d.txt"), TEXT),
  ];
  return { homeData, terminal, aside, files, firstmateClient, uncopied, taskClient, others };
}

type Computer = ReturnType<typeof computer>;

/** What the first mate's computer holds of its own, and what happens there as the client's files are listed. */
type Lives = {
  currentSession?: string;
  /** The task's record: the computer it runs on, null for this one; no record when absent. */
  runsOn?: string | null;
  whileRead?: () => void;
};
/** The computer that runs work on the first mate's list. */
const STUDIO = "studio";

/** The pass as each kind of computer runs it: the first mate's own, and one that runs work. */
const RUNS = {
  "the first mate's computer": async (at: Computer, until: number, lives: Lives = {}) =>
    [
      ...(await homeSetAsideWords(
        at.homeData,
        { inReach: () => false, version: () => undefined, ask: async () => ({ tasks: [] }) },
        { list: () => [{ id: STUDIO, kind: "work" }] },
        () => LATER_AT,
        {
          terminalFolder: () => {
            lives.whileRead?.();
            return at.terminal;
          },
          currentSession: () => lives.currentSession ?? null,
        },
        () => (lives.runsOn === undefined ? undefined : { deviceId: lives.runsOn }),
      ).delete(due(until))),
    ].sort(),
  "a computer that runs work": async (at: Computer, until: number, lives: Lives = {}) =>
    setAsideWordsOrders[SET_ASIDE_WORDS_ORDER].response
      .parse(
        await setAsideWordsOnWork(join(at.homeData, "work"), () => {}, {
          terminalFolder: () => {
            lives.whileRead?.();
            return at.terminal;
          },
        })([due(until)]),
      )
      .tasks.sort(),
};

const read = (files: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(files).map(([name, file]) => [name, readFileSync(file, "utf8")]),
  );
const holds = (texts: Record<string, string>, words: string) =>
  Object.fromEntries(Object.entries(texts).map(([name, text]) => [name, text.includes(words)]));
const all = (texts: Record<string, string>, value: boolean) =>
  Object.fromEntries(Object.keys(texts).map((name) => [name, value]));

const CASES = Object.keys(RUNS).flatMap((on) =>
  ["move-1", "move-1/made-since"].flatMap((place) =>
    Object.keys(PASSES).map((when) => ({ on, place, when })),
  ),
) as { on: keyof typeof RUNS; place: string; when: keyof typeof PASSES }[];

describe("words from outside in a first mate's record set aside", () => {
  it.each(CASES)("on $on, in $place, go exactly when due: $when", async ({ on, place, when }) => {
    const at = computer(place);
    const written = new Date(LATER_AT);
    utimesSync(at.aside, written, written);
    const pass = PASSES[when];
    const changed = await RUNS[on](at, pass.until);
    expect(changed).toEqual(pass.older ? [] : ["firstmate", TASK]);

    // The move's folder keeps the time it is told apart by (`leftRecordFor`).
    expect(statSync(at.aside).mtimeMs).toBe(written.getTime());
    const texts = {
      ...read({
        ...at.files,
        ...at.firstmateClient,
        "a session not copied yet": at.uncopied,
        "the client's transcript of a task": at.taskClient,
      }),
      ...databaseTexts(at.aside),
    };
    expect(holds(texts, WORDS)).toEqual(all(texts, pass.older));
    expect(holds(texts, LATER_WORDS)).toEqual(all(texts, pass.later));
    expect(holds(texts, NOTE)).toEqual(all(texts, !pass.older));
    expect(holds(texts, OWN)).toEqual(all(texts, true));
    for (const other of at.others) expect(readFileSync(other, "utf8")).toContain(WORDS);
    // Neither the file's freed space nor its log keeps what was replaced.
    const bytes = readdirSync(at.aside)
      .filter((name) => name.startsWith("firstmate.db"))
      .map((name) => readFileSync(join(at.aside, name), "latin1"));
    expect(bytes.some((text) => text.includes(WORDS))).toBe(pass.older);
    expect(bytes.some((text) => text.includes(LATER_WORDS))).toBe(pass.later);
  });

  const LIVE = {
    "the first mate's, by its copy": {
      record: `firstmate/claude/${SESSION}.jsonl`,
      kept: (at: Computer) => Object.values(at.firstmateClient),
      gone: (at: Computer) => [at.uncopied, at.taskClient],
    },
    "the first mate's, before its first copy": {
      currentSession: UNCOPIED,
      kept: (at: Computer) => [at.uncopied],
      gone: (at: Computer) => [...Object.values(at.firstmateClient), at.taskClient],
    },
    "a task's on the first mate's computer": {
      runsOn: null,
      record: `crewmates/${TASK}/sessions/${TASK_SESSION}.jsonl`,
      kept: (at: Computer) => [at.taskClient],
      gone: (at: Computer) => [...Object.values(at.firstmateClient), at.uncopied],
    },
    "a task's whose computer left the first mate's list": {
      runsOn: "a computer no longer listed",
      record: `crewmates/${TASK}/sessions/${TASK_SESSION}.jsonl`,
      kept: (at: Computer) => [at.taskClient],
      gone: (at: Computer) => [...Object.values(at.firstmateClient), at.uncopied],
    },
    "a task's in the work folder": {
      record: `work/tasks/${TASK}/sessions/${TASK_SESSION}.jsonl`,
      kept: (at: Computer) => [at.taskClient],
      gone: (at: Computer) => [...Object.values(at.firstmateClient), at.uncopied],
    },
  };
  it.each(Object.keys(LIVE) as (keyof typeof LIVE)[])(
    "leave the client's files of a conversation that is live here to its own pass: %s",
    async (name) => {
      const live: Lives & {
        record?: string;
        kept: (at: Computer) => string[];
        gone: (at: Computer) => string[];
      } = LIVE[name];
      const at = computer("move-1");
      if (live.record) put(join(at.homeData, live.record), LINES);
      await RUNS["the first mate's computer"](at, LATER_AT + DAY, live);
      expect(live.kept(at).map((file) => readFileSync(file, "utf8").includes(WORDS))).toEqual(
        live.kept(at).map(() => true),
      );
      expect(live.gone(at).map((file) => readFileSync(file, "utf8").includes(WORDS))).toEqual(
        live.gone(at).map(() => false),
      );
      if (live.record)
        expect(readFileSync(join(at.homeData, live.record), "utf8")).toContain(WORDS);
    },
  );

  it.each([STUDIO, undefined])(
    "go from the client's files of a task whose folder here is only a copy: it runs on %s",
    async (runsOn) => {
      const at = computer("move-1");
      const copy = put(
        join(at.homeData, `crewmates/${TASK}/sessions/${TASK_SESSION}.jsonl`),
        LINES,
      );
      await RUNS["the first mate's computer"](at, LATER_AT + DAY, { runsOn });
      expect(readFileSync(at.taskClient, "utf8")).not.toContain(WORDS);
      expect(readFileSync(copy, "utf8")).toContain(WORDS);
    },
  );

  it("go from a conversation's client files once it is no longer live here", async () => {
    const at = computer("move-1");
    put(join(at.homeData, `crewmates/${TASK}/sessions/${TASK_SESSION}.jsonl`), LINES);
    await RUNS["the first mate's computer"](at, LATER_AT + DAY, { runsOn: null });
    expect(readFileSync(at.taskClient, "utf8")).toContain(WORDS);
    await RUNS["the first mate's computer"](at, LATER_AT + DAY, { runsOn: STUDIO });
    expect(readFileSync(at.taskClient, "utf8")).not.toContain(WORDS);
  });

  const COMES_BACK: {
    name: string;
    on: keyof typeof RUNS;
    runsOn?: null;
    /** Removed first, so the client's files are listed only as the task's own folder is read. */
    without?: string[];
    file: string;
    kept: (at: Computer) => string[];
  }[] = [
    {
      name: "a first mate that lives there",
      on: "a computer that runs work",
      file: "firstmate.db",
      kept: (at) => [...Object.values(at.firstmateClient), at.uncopied, at.taskClient],
    },
    {
      name: "a first mate still arriving",
      on: "a computer that runs work",
      file: "work/home-arriving/move-2/arriving.json",
      kept: (at) => [...Object.values(at.firstmateClient), at.uncopied, at.taskClient],
    },
    {
      name: "a task that runs here again",
      on: "the first mate's computer",
      runsOn: null,
      without: ["firstmate", "firstmate.db"],
      file: `crewmates/${TASK}/sessions/${TASK_SESSION}.jsonl`,
      kept: (at) => [at.taskClient],
    },
  ];
  it.each(COMES_BACK)(
    "stay in the client's files of $name since the folder was looked at",
    async ({ on, runsOn, without = [], file, kept }) => {
      const at = computer("move-1");
      for (const name of without) rmSync(join(at.aside, name), { recursive: true });
      const back = join(at.homeData, file);
      await RUNS[on](at, LATER_AT + DAY, { runsOn, whileRead: () => put(back, LINES) });
      expect(existsSync(back)).toBe(true);
      expect(kept(at).map((each) => readFileSync(each, "utf8").includes(WORDS))).toEqual(
        kept(at).map(() => true),
      );

      // The folder is read again by the next pass, once nothing live holds them.
      rmSync(back);
      await RUNS[on](at, LATER_AT + DAY);
      expect(kept(at).map((each) => readFileSync(each, "utf8").includes(WORDS))).toEqual(
        kept(at).map(() => false),
      );
    },
  );

  it("go from a database an earlier version left, before a run kept its events and what it found", async () => {
    const at = computer("move-1");
    const file = join(at.aside, "firstmate.db");
    const db = new Database(file);
    for (const column of ["events", "found"])
      db.exec(`ALTER TABLE schedule_runs DROP COLUMN ${column}`);
    db.close();
    await RUNS["a computer that runs work"](at, LATER_AT + DAY);
    const left = new Database(file, { readonly: true });
    const texts = left
      .prepare("SELECT prompt AS text FROM schedule_runs UNION ALL SELECT payload FROM inbox")
      .pluck()
      .all() as string[];
    left.close();
    expect(texts.map((text) => [text.includes(WORDS), text.includes(OWN)])).toEqual([
      [false, true],
      [false, true],
      [false, true],
    ]);
  });

  it("go from the files while the database cannot be read, and from it once it can", async () => {
    const at = computer("move-1");
    const database = join(at.aside, "firstmate.db");
    const whole = readFileSync(database);
    // The same size and time either way: only the pass's own note of the fault brings it back to this file.
    const written = new Date(LATER_AT);
    const stand = (bytes: Buffer) => {
      writeFileSync(database, bytes);
      utimesSync(database, written, written);
    };
    stand(Buffer.alloc(whole.length, "not a database "));
    await RUNS["a computer that runs work"](at, LATER_AT + DAY);
    expect(readFileSync(at.files["a Pi conversation"], "utf8")).not.toContain(WORDS);

    stand(whole);
    expect(await RUNS["a computer that runs work"](at, LATER_AT + DAY)).toEqual(["firstmate"]);
    expect(Object.values(databaseTexts(at.aside)).join()).not.toContain(WORDS);
  });

  it("are looked for in the client's files again after a pass that read none of those", async () => {
    const at = computer("move-1");
    await RUNS["a computer that runs work"](at, READ_AT - DAY);
    const note = join(at.homeData, "moved-away/outside-words.json");
    // As the version before kept it: what it asked names no client's files.
    const kept = JSON.parse(readFileSync(note, "utf8")) as { kinds: string; folders: unknown };
    const folders = JSON.parse(JSON.stringify(kept.folders)) as Record<string, { left: unknown }>;
    for (const folder of Object.values(folders)) folder.left = {};
    writeFileSync(
      note,
      JSON.stringify({ kinds: JSON.stringify([[GOOGLE_DATA_FENCE], []]), folders }),
    );
    await RUNS["a computer that runs work"](at, LATER_AT + DAY);
    expect(readFileSync(at.taskClient, "utf8")).not.toContain(WORDS);
  });

  it("never bring back a record that was removed", async () => {
    const at = computer("move-1");
    rmSync(join(at.aside, "firstmate.db"));
    await RUNS["the first mate's computer"](at, READ_AT);
    expect(existsSync(join(at.aside, "firstmate.db"))).toBe(false);
    rmSync(at.aside, { recursive: true });
    await RUNS["the first mate's computer"](at, LATER_AT + DAY);
    expect(existsSync(at.aside)).toBe(false);
  });
});
