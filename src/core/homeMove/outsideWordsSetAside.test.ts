import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { DeviceView } from "@shared/devices";
import { GOOGLE_DATA_KEPT } from "@shared/integrations";
import { fencedAnswer, GOOGLE_DATA_FENCE } from "@shared/outsideData";
import { outsideDataDeletedNote } from "@shared/savedOutsideData";
import { beforeAll, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ANTIGRAVITY_TOKEN_FILE_NAME } from "../antigravity/antigravityFolder";
import { OutsideReads } from "../integrations";
import { startHomeSavedOutsideData } from "../integrations/homeSavedOutsideData";
import { appPathsFor } from "../paths";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { setAsideWordsOnWork } from "./outsideWordsSetAside";
import { homeSetAsideWords } from "./outsideWordsSetAsideHome";

/**
 * INF-17476: "Google content past its 30 days, content the person deletes
 * at once, and closed tasks' Antigravity sign-in files also go from the task
 * folders a move or join set aside under moved-away". Every folder here is
 * made up; the pass is the one the app composes, over a clock a test moves.
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const READ_AT = Date.UTC(2026, 8, 20, 16, 5);
const WORDS = "The invoice for the October shoot is attached.";
const LATER_WORDS = "Payment is due by November 4.";
const NOTE = outsideDataDeletedNote(GOOGLE_DATA_KEPT.what);
const TASK = "t-lena";
/** A computer whose Claude client kept nothing (`setAsideRecords.bounded.test.ts` covers one that did). */
const NO_CLIENT = { terminalFolder: () => "/no-claude-client/.claude" };

function put(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

/** Google's words between their marks, as an agent is handed them. */
const fenced = (words: string, at: number) =>
  fencedAnswer(words, { label: GOOGLE_DATA_FENCE, value: "0123456789abcdef", at });

/** A saved tool result holding Google's words, as Pi writes one. */
function answer(words: string, at: number): string {
  const text = fenced(words, at);
  const message = { role: "toolResult", toolCallId: "call-1", content: [{ type: "text", text }] };
  return `${JSON.stringify({ type: "message", timestamp: new Date(at).toISOString(), message })}\n`;
}

const REPLY = `${JSON.stringify({ type: "message", message: { role: "assistant", content: [{ type: "text", text: "I answered Lena." }] } })}\n`;

/** Each place a move's folder holds a task's, with where that task's conversation is saved. */
const PLACES = ["crewmates", "made-since/crewmates", "handed-over/crewmates", "work/tasks"];

/** One conversation of `task` in each place of `move` under the main data folder, holding Google's words. */
function setAside(homeData: string, words = answer(WORDS, READ_AT) + REPLY, task = TASK): string[] {
  return PLACES.map((place) =>
    put(join(homeData, "moved-away", "joined-1", place, task, "sessions", "s1.jsonl"), words),
  );
}

const holding = (files: readonly string[], words: string) =>
  files.map((file) => readFileSync(file, "utf8").includes(words));
const ALL = PLACES.map(() => true);
const NONE = PLACES.map(() => false);

let tasks: TaskService;
beforeAll(() => {
  tasks = new TaskService({ db: openInMemoryDatabase(), strict: true });
  seedTask(tasks, { id: TASK, title: "Answer Lena", status: "cancelled" });
});

/** A computer that runs work for the home: its work run's answer, whether it is in reach, and what it was asked. */
function computer(id: string) {
  const homeData = join(scratchDir("infinitary-set-aside-computer-"), "userData");
  mkdirSync(join(homeData, "work"), { recursive: true });
  return {
    id,
    homeData,
    answer: setAsideWordsOnWork(join(homeData, "work"), () => {}, NO_CLIENT),
    inReach: true,
    changes: ["set-aside-words"],
    asked: 0,
  };
}

function home(computers: ReturnType<typeof computer>[] = []) {
  const paths = appPathsFor(join(scratchDir("infinitary-set-aside-home-"), "userData"));
  const clock = { now: READ_AT + DAY };
  const outsideReads = new OutsideReads(paths.integrationsDir);
  let tick: () => unknown = () => {};
  const at = (id: string) => computers.find((each) => each.id === id);
  const start = () =>
    startHomeSavedOutsideData({
      paths,
      outsideReads,
      tasks,
      integrations: {
        kept: () => [{ label: GOOGLE_DATA_FENCE, ...GOOGLE_DATA_KEPT }],
        legacyCalls: () => [],
      },
      claudeLoginFolders: () => [],
      settings: { getFirstmateClaudeSession: () => null, getKeptFilesThere: () => ({}) },
      firstmate: {
        conversationBusy: () => false,
        releaseConversation: async () => true,
        conversationHeld: () => false,
      },
      supervisor: {
        sessions: {
          conversationBusy: () => false,
          releaseConversation: async () => true,
          conversationHeld: () => false,
        },
        cards: { scheduleBroadcast: () => {} },
      },
      placed: { deleteOutside: async () => "gone", cleaningOutputs: () => [] },
      jobs: { runningOutputs: () => [] },
      setAside: homeSetAsideWords(
        paths.userData,
        {
          inReach: (id) => at(id)?.inReach ?? false,
          version: (id) => ({ contract: "1.0.0", takesWork: true, changes: at(id)?.changes }),
          ask: async (id, _channel, args) => {
            const asked = at(id);
            if (!asked) throw new Error("No such computer.");
            asked.asked += 1;
            return asked.answer(args);
          },
        },
        {
          list: () =>
            computers.map(({ id }): Pick<DeviceView, "id" | "kind"> => ({ id, kind: "work" })),
        },
        () => clock.now,
        NO_CLIENT,
        (taskId) => tasks.get(taskId),
      ),
      scheduleStore: { rewriteRuns: () => 0 },
      inbox: { rewritePending: () => new Set() },
      panelOutside: { sweep: async () => {}, deleteAll: async () => {} },
      ticker: {
        now: () => clock.now,
        register: (_name: string, _every: number, run: () => unknown) => {
          tick = run;
        },
      },
    } as unknown as Parameters<typeof startHomeSavedOutsideData>[0]);
  const saved = start();
  return {
    homeData: paths.userData,
    clock,
    outsideReads,
    saved,
    /** The app quit and started again. */
    restart: start,
    /** The minute's pass, to its end. */
    tick: async () => void (await tick()),
  };
}

describe("Google content in the task folders a move set aside on the first mate's computer", () => {
  it("goes from every place 30 days after it was read, and what was read later stays until its own 30 days", async () => {
    const at = home();
    const files = setAside(
      at.homeData,
      answer(WORDS, READ_AT) + REPLY + answer(LATER_WORDS, READ_AT + 10 * DAY),
    );
    const written = new Date(READ_AT + 10 * DAY);
    for (const file of files) utimesSync(file, written, written);

    at.clock.now = READ_AT + 30 * DAY - HOUR;
    await at.tick();
    expect(holding(files, WORDS)).toEqual(ALL);

    at.clock.now = READ_AT + 30 * DAY;
    await at.tick();
    expect(holding(files, WORDS)).toEqual(NONE);
    expect(holding(files, NOTE)).toEqual(ALL);
    expect(holding(files, LATER_WORDS)).toEqual(ALL);
    expect(holding(files, "I answered Lena.")).toEqual(ALL);
    // A conversation's copies are told apart by when each was written last.
    expect(files.map((file) => statSync(file).mtimeMs)).toEqual(files.map(() => written.getTime()));

    at.restart();
    at.clock.now = READ_AT + 40 * DAY;
    await at.tick();
    expect(holding(files, LATER_WORDS)).toEqual(NONE);
    expect(holding(files, "I answered Lena.")).toEqual(ALL);
  });

  it("goes at once when the person deletes it, and counts each conversation once", async () => {
    const at = home();
    const files = [...setAside(at.homeData), ...setAside(at.homeData, undefined, "t-unknown")];
    expect(await at.saved.deleteNow()).toEqual({ conversations: 2, waiting: 0 });
    expect(files.filter((file) => readFileSync(file, "utf8").includes(WORDS))).toEqual([]);
    expect(await at.saved.deleteNow()).toEqual({ conversations: 0, waiting: 0 });
  });

  it("goes from the answers kept for a task that ran on another computer", async () => {
    const at = home();
    const calls = put(
      join(at.homeData, "moved-away/joined-1/crewmates", TASK, "placed/calls.jsonl"),
      answer(WORDS, READ_AT),
    );
    await at.saved.deleteNow();
    expect(holding([calls], WORDS)).toEqual([false]);
    expect(holding([calls], NOTE)).toEqual([true]);
  });

  it("goes from the outputs and steers kept beside the conversation, and leaves a file the crewmate made", async () => {
    const at = home();
    const text = `Reading the mail.\n${fenced(WORDS, READ_AT)}`;
    const unread = { type: "turn_ended", turn: 1, outcome: "interrupted", undelivered: [text] };
    // Only the end of a finished command's output is kept, so the words' opening mark can be cut off.
    const tail = `${text.slice(text.indexOf(WORDS))}\nReading the mail.`;
    const ended = {
      id: "0a1b2c3d",
      command: "mail",
      startedAt: READ_AT,
      exit: { exitCode: 0, tail },
    };
    const saved = {
      // A command's file takes only what its live output dropped, so its end, the closing mark too, is not there.
      "command-output/job-output-0a1b2c3d.txt": text.slice(0, text.indexOf(WORDS) + WORDS.length),
      "temp/answers/use_integration-0a1b2c3d.txt": text,
      "temp/claude-501/-work-shoot/5f0c1f0e/tasks/b1xcagmzo.output": text,
      // The Claude client's scratch on a Windows PC.
      "temp/claude/C--work-shoot/5f0c1f0e/tasks/b1xcagmzo.output": text,
      "outbox.jsonl": `${JSON.stringify({ seq: 1, at: READ_AT, event: unread })}\n`,
      "jobs.json": `${JSON.stringify([ended])}\n`,
    };
    const folders = PLACES.map((place) => join(at.homeData, "moved-away/joined-1", place, TASK));
    const files = folders.flatMap((folder) =>
      Object.entries(saved).map(([name, held]) => put(join(folder, name), held)),
    );
    // Words cut before their opening mark are dated by when their file was written.
    for (const file of files) utimesSync(file, new Date(READ_AT), new Date(READ_AT));
    const made = folders.map((folder) => put(join(folder, "temp/draft.txt"), text));

    at.clock.now = READ_AT + 30 * DAY - HOUR;
    await at.tick();
    expect(files.filter((file) => !readFileSync(file, "utf8").includes(WORDS))).toEqual([]);

    at.clock.now = READ_AT + 30 * DAY;
    await at.tick();
    expect(files.filter((file) => readFileSync(file, "utf8").includes(WORDS))).toEqual([]);
    expect(files.filter((file) => !readFileSync(file, "utf8").includes(NOTE))).toEqual([]);
    expect(
      files.filter((file) => !readFileSync(file, "utf8").includes("Reading the mail.")),
    ).toEqual([]);
    expect(holding(made, WORDS)).toEqual(ALL);
  });

  it("takes the files saved from Google with it and leaves the files a person handed over", async () => {
    const at = home();
    const named = "0123456789abcdef-invoice-2214.pdf";
    const noted = "fedcba9876543210-shoot.pdf";
    const handedOver = "00112233445566aa-brief.pdf";
    const path = `/tasks/${TASK}/temp/handover/${named}`;
    setAside(at.homeData, answer(JSON.stringify({ path }), READ_AT));
    // Its copy of the conversation ends before the answer that saved it: the ledger alone names it.
    at.outsideReads.saved(TASK, noted, GOOGLE_DATA_FENCE, READ_AT);
    const folders = PLACES.map((place) =>
      join(at.homeData, "moved-away/joined-1", place, TASK, "temp/handover"),
    );
    for (const folder of folders)
      for (const file of [named, noted, handedOver]) put(join(folder, file), "made-up bytes");

    at.clock.now = READ_AT + 29 * DAY;
    await at.tick();
    expect(folders.map((folder) => readdirSync(folder).length)).toEqual(PLACES.map(() => 3));

    at.clock.now = READ_AT + 30 * DAY;
    await at.tick();
    expect(folders.map((folder) => readdirSync(folder))).toEqual(PLACES.map(() => [handedOver]));
  });

  // INF-19921: the same file saved again keeps its one name, and its days start over.
  it("leaves a file saved from Google while a newer answer names it too", async () => {
    const at = home();
    const named = "0123456789abcdef-invoice-2214.pdf";
    const said = JSON.stringify({ path: `/tasks/${TASK}/temp/handover/${named}` });
    const folder = join(at.homeData, "moved-away/joined-1/crewmates", TASK);
    const copy = join(folder, "sessions/s1.jsonl");
    put(copy, answer(said, READ_AT) + answer(said, READ_AT + 24 * DAY));
    const file = put(join(folder, "temp/handover", named), "made-up bytes");

    at.clock.now = READ_AT + 31 * DAY;
    await at.tick();
    expect(readFileSync(copy, "utf8").split(NOTE)).toHaveLength(2);
    expect(existsSync(file)).toBe(true);

    at.clock.now = READ_AT + 55 * DAY;
    await at.tick();
    expect(readFileSync(copy, "utf8").split(NOTE)).toHaveLength(3);
    expect(existsSync(file)).toBe(false);
  });

  it("goes from a folder that changed or was set aside since the last pass", async () => {
    const at = home();
    const [first] = setAside(at.homeData, REPLY);
    await at.tick();
    put(first ?? "", REPLY + answer(WORDS, READ_AT));
    const second = put(
      join(at.homeData, "moved-away/move-2/crewmates", TASK, "sessions/s1.jsonl"),
      answer(WORDS, READ_AT),
    );
    at.clock.now = READ_AT + 30 * DAY;
    await at.tick();
    expect(holding([first ?? "", second], WORDS)).toEqual([false, false]);
  });

  // Windows holds a file with no permission bits to take away.
  it.skipIf(process.platform === "win32")(
    "goes later from a file that could not be read, whose folder is never taken for clean",
    async () => {
      const at = home();
      const files = setAside(at.homeData);
      const beside = files.map((file) =>
        put(join(dirname(file), "s2.jsonl"), answer(WORDS, READ_AT)),
      );
      for (const file of files) chmodSync(file, 0o000);
      await at.saved.deleteNow();
      for (const file of files) chmodSync(file, 0o600);
      expect(holding(files, WORDS)).toEqual(ALL);
      expect(holding(beside, WORDS)).toEqual(NONE);

      at.clock.now += HOUR;
      await at.tick();
      expect(holding(files, WORDS)).toEqual(NONE);
      expect(holding(files, NOTE)).toEqual(ALL);
    },
  );

  it("goes from a line that was cut, as the last or with lines after it, and from a last one never ended", async () => {
    const at = home();
    const whole = answer(LATER_WORDS, READ_AT);
    const cut = whole.slice(0, whole.indexOf("by November"));
    const files = [
      ...setAside(at.homeData, REPLY + cut),
      ...setAside(at.homeData, `${REPLY}${cut}\n${REPLY}`, "t-reopened"),
      ...setAside(at.homeData, REPLY + whole.trimEnd(), "t-unknown"),
    ];
    expect(files.map((file) => readFileSync(file, "utf8").includes("Payment is due"))).toEqual([
      ...ALL,
      ...ALL,
      ...ALL,
    ]);
    expect(await at.saved.deleteNow()).toEqual({ conversations: 3, waiting: 0 });
    expect(files.filter((file) => readFileSync(file, "utf8").includes("Payment is due"))).toEqual(
      [],
    );
    expect(files.filter((file) => !readFileSync(file, "utf8").startsWith(REPLY))).toEqual([]);
    expect(await at.saved.deleteNow()).toEqual({ conversations: 0, waiting: 0 });
  });

  it("goes from the live conversation while a saved file set aside cannot be removed, which goes once it can", async () => {
    const at = home();
    const kept = "0123456789abcdef-invoice-2214.pdf";
    const other = "fedcba9876543210-shoot.pdf";
    const live = join(at.homeData, "crewmates", TASK);
    const conversation = put(join(live, "sessions/s1.jsonl"), answer(WORDS, READ_AT) + REPLY);
    const aside = join(at.homeData, "moved-away/joined-1/crewmates", TASK, "temp/handover");
    for (const file of [kept, other]) {
      put(join(live, "temp/handover", file), "made-up bytes");
      at.outsideReads.saved(TASK, file, GOOGLE_DATA_FENCE, READ_AT);
    }
    at.outsideReads.note(TASK, READ_AT, GOOGLE_DATA_FENCE);
    put(join(aside, other), "made-up bytes");
    // Stands in on every system for a file another program holds open: a folder with something in it is not removed.
    put(join(aside, kept, "held"), "made-up bytes");

    at.clock.now = READ_AT + 30 * DAY + HOUR;
    await at.tick();
    expect(holding([conversation], WORDS)).toEqual([false]);
    expect(readdirSync(join(live, "temp/handover"))).toEqual([]);
    expect(readdirSync(aside)).toEqual([kept]);

    rmSync(join(aside, kept), { recursive: true });
    put(join(aside, kept), "made-up bytes");
    at.clock.now += 60_000;
    await at.tick();
    expect(readdirSync(aside)).toEqual([]);
    expect(at.outsideReads.filesOf(TASK)).toEqual([]);
  });

  it("never brings back a folder that was removed", async () => {
    const at = home();
    setAside(at.homeData);
    await at.tick();
    rmSync(join(at.homeData, "moved-away/joined-1"), { recursive: true });
    at.clock.now = READ_AT + 30 * DAY;
    await at.tick();
    await at.saved.deleteNow();
    expect(existsSync(join(at.homeData, "moved-away/joined-1"))).toBe(false);
  });
});

describe("Google content in the task folders set aside on a computer the first mate left", () => {
  it("goes there 30 days after it was read", async () => {
    const left = computer("macbook");
    const files = setAside(left.homeData);
    const at = home([left]);
    at.clock.now = READ_AT + 29 * DAY;
    await at.tick();
    expect(holding(files, WORDS)).toEqual(ALL);
    at.clock.now = READ_AT + 30 * DAY;
    await at.tick();
    expect(holding(files, WORDS)).toEqual(NONE);
    expect(holding(files, NOTE)).toEqual(ALL);
  });

  it("goes at the person's delete there too, or once that computer is back in reach", async () => {
    const left = computer("macbook");
    const away = computer("mini");
    const files = setAside(left.homeData);
    const later = setAside(away.homeData);
    const at = home([left, away]);
    // Both were asked within the hour, before one went out of reach.
    await at.tick();
    away.inReach = false;
    expect(await at.saved.deleteNow()).toEqual({ conversations: 1, waiting: 0 });
    expect(holding(files, WORDS)).toEqual(NONE);
    expect(holding(later, WORDS)).toEqual(ALL);

    away.inReach = true;
    at.clock.now += 60_000;
    await at.tick();
    expect(holding(later, WORDS)).toEqual(NONE);
  });

  it("is asked for once an hour, and never of a computer without the change", async () => {
    const left = computer("macbook");
    const older = computer("older");
    older.changes = [];
    const at = home([left, older]);
    await at.tick();
    at.clock.now += HOUR - 60_000;
    await at.tick();
    expect(left.asked).toBe(1);
    at.clock.now += 60_000;
    await at.tick();
    expect(left.asked).toBe(2);
    expect(older.asked).toBe(0);
  });

  it("is left to the first mate that lives there now", async () => {
    const left = computer("macbook");
    const files = setAside(left.homeData);
    put(join(left.homeData, "firstmate.db"), "");
    const at = home([left]);
    expect(await at.saved.deleteNow()).toEqual({ conversations: 0, waiting: 0 });
    expect(holding(files, WORDS)).toEqual(ALL);
  });
});

/**
 * INF-17920: Google or X content "no longer stays in the Antigravity
 * program's own conversation store: in a task's folder, open, closed or set
 * aside, on every computer that runs work, or in the first mate's old
 * firstmate/antigravity folder". Nothing opens these copies where they are,
 * so each goes whole, its sign-in with it (INF-17476).
 */
describe("the Antigravity program's folder where nothing opens it", () => {
  function stores(homeData: string) {
    const programs = PLACES.map((place) =>
      join(homeData, "moved-away/joined-1", place, TASK, "sessions/antigravity/antigravity-cli"),
    );
    for (const program of programs) {
      put(join(program, ANTIGRAVITY_TOKEN_FILE_NAME), "made-up token");
      put(join(program, "conversations/c1.db"), "conversation");
      put(join(program, "../../session-1.jsonl"), REPLY);
    }
    return () => programs.map((program) => readdirSync(join(program, "../..")));
  }
  const RECORD_ONLY = PLACES.map(() => ["session-1.jsonl"]);

  /** The first mate's old folder where it stood, and where a move set one aside. */
  function firstmateStores(homeData: string) {
    const conversation = "firstmate/antigravity/antigravity-cli/conversations/c1.db";
    const files = [conversation, `moved-away/joined-1/${conversation}`].map((at) =>
      put(join(homeData, at), "conversation"),
    );
    const beside = put(join(homeData, "firstmate/claude/s1.jsonl"), REPLY);
    return () => ({ stores: files.map((file) => existsSync(file)), beside: existsSync(beside) });
  }

  it("goes as the first mate's app starts, and the app's own record stays", async () => {
    const at = home();
    const left = stores(at.homeData);
    at.restart();
    await expect.poll(left).toEqual(RECORD_ONLY);
  });

  it("goes from the first mate's old folder on both kinds of computer, and its other conversations stay", async () => {
    const at = home();
    const here = firstmateStores(at.homeData);
    at.restart();
    await expect.poll(here).toEqual({ stores: [false, false], beside: true });

    const away = join(scratchDir("infinitary-set-aside-computer-"), "userData");
    const there = firstmateStores(away);
    setAsideWordsOnWork(join(away, "work"), () => {}, NO_CLIENT);
    await expect.poll(there).toEqual({ stores: [false, false], beside: true });
  });

  it("goes as the work run starts on a computer the first mate left, unless a first mate lives there", async () => {
    const away = join(scratchDir("infinitary-set-aside-computer-"), "userData");
    const left = stores(away);
    const lived = join(scratchDir("infinitary-set-aside-computer-"), "userData");
    const stays = stores(lived);
    put(join(lived, "firstmate.db"), "");
    setAsideWordsOnWork(join(lived, "work"), () => {}, NO_CLIENT);
    setAsideWordsOnWork(join(away, "work"), () => {}, NO_CLIENT);
    await expect.poll(left).toEqual(RECORD_ONLY);
    expect(stays()).toEqual(PLACES.map(() => ["antigravity", "session-1.jsonl"]));
  });

  it("is never reached through a linked folder", async () => {
    const at = home();
    const account = scratchDir("infinitary-set-aside-account-");
    const token = put(
      join(account, "sessions/antigravity/antigravity-cli", ANTIGRAVITY_TOKEN_FILE_NAME),
      "made-up token",
    );
    const left = stores(at.homeData);
    symlinkSync(account, join(at.homeData, "moved-away/joined-1/crewmates/linked"), "dir");
    at.restart();
    await expect.poll(left).toEqual(RECORD_ONLY);
    expect(existsSync(token)).toBe(true);
  });
});
