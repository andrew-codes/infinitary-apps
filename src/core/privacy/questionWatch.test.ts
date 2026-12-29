import { readFileSync } from "node:fs";
import { join } from "node:path";
import { computerLoadReadingSchema } from "@shared/load";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ANSWER_WAIT_MS } from "./captureWatch";
import {
  ENDED_CHECK_MS,
  HELD_AFTER_MS,
  PRIVACY_WAIT_KEEP_MS,
  QuestionWatch,
  STILL_HELD_CHECK_MAX_MS,
  STILL_HELD_CHECK_MS,
  UNSEEN_END_MS,
} from "./questionWatch";

/**
 * #922: a crewmate's program made macOS ask for a folder on a Mac nobody sat
 * at, and Infinitary told its person nothing. INF-18541's approved plan shows
 * every question on its task, and has it stand until macOS logs the answer.
 *
 * `folder-questions.ndjson` is a disposable virtual Mac's own log of
 * 2026-12-25, its app standing in for Infinitary: `ls` held at Documents (930)
 * and stopped, a second `ls` held behind that question with no folder line
 * (966), two held at Desktop (969 asked, 970 behind it), `find ~` held (972),
 * then macOS's answers long after every one of them had ended.
 * `whole-disk-search.ndjson` is a Mac's log of 2026-10-24, when `find /`
 * reached other apps' data and macOS answered from an earlier choice. Its
 * first check, for Full Disk Access, is refused without a question, and the
 * search logs its next line 14 seconds later.
 */
const lines = (name: string) =>
  readFileSync(join(__dirname, "../../../tests/fixtures/privacy-log", name), "utf8")
    .split("\n")
    .filter(Boolean);
const FOLDERS = lines("folder-questions.ndjson");
const SEARCH = lines("whole-disk-search.ndjson");
const requests = (from: string[], ...ids: string[]) =>
  from.filter((line) => ids.some((id) => line.includes(`msgID=${id},`)));
const APP_DATA = requests(SEARCH, "4855.321");
const isResult = (line: string) => line.includes("AUTHREQ_RESULT");

const LAB = 919;
const SEARCHING_APP = 58701;
const CREWMATE = 35236;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function watching(
  options: {
    self?: number;
    tasks?: Record<number, string>;
    lookMs?: number;
    someoneUsing?: () => boolean;
  } = {},
) {
  const { self = LAB, tasks = {}, lookMs = 0, someoneUsing = () => true } = options;
  const ended = new Set<number>();
  const goingOn = new Set<number>();
  const looks = { begun: 0, now: 0, most: 0 };
  let changes = 0;
  let lookups = 0;
  const watch = new QuestionWatch({
    self,
    ownBundle: undefined,
    taskOf: async (pid) => {
      lookups += 1;
      return tasks[pid];
    },
    startedAt: async (pid) => `birth of ${pid}`,
    running: (pid) => !ended.has(pid),
    held: async (pid) => {
      const held = !goingOn.has(pid);
      looks.begun += 1;
      looks.now += 1;
      looks.most = Math.max(looks.most, looks.now);
      if (lookMs > 0) await new Promise((done) => setTimeout(done, lookMs));
      looks.now -= 1;
      return held;
    },
    end: (pid) => ended.add(pid),
    someoneUsing,
    onlyShown: async () => false,
    changed: () => {
      changes += 1;
    },
  });
  return {
    watch,
    ended,
    goingOn,
    looks,
    work: () => ({ changes, lookups }),
    hear: async (heard: string[]) => {
      for (const line of heard) watch.heard(line);
      await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS);
    },
    told: () =>
      watch.reading().map(({ taskId, question, program, state, standing }) => ({
        ...(taskId ? { taskId } : {}),
        question,
        program,
        state,
        ...(standing ? { standing } : {}),
      })),
  };
}

it("tells of a program held at Documents, and keeps its question standing after the program ended", async () => {
  const { watch, hear, told, ended } = watching({ tasks: { 930: "tidy-notes" } });
  await hear(requests(FOLDERS, "154.51", "154.52").filter((line) => !line.includes("authValue=2")));
  const asked = { taskId: "tidy-notes", question: "documents", program: "ls" };
  expect(told()).toEqual([{ ...asked, state: "waiting", standing: true }]);

  ended.add(930);
  await vi.advanceTimersByTimeAsync(2 * ENDED_CHECK_MS);
  expect(told()).toEqual([{ ...asked, state: "stopped", standing: true }]);
  // Nobody answers for an hour: the question is still on that Mac's screen.
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(told()).toEqual([{ ...asked, state: "stopped", standing: true }]);

  await hear(requests(FOLDERS, "154.52").filter(isResult));
  expect(told()).toEqual([]);
  watch.stop();
});

it("tells of a program held behind another's question, which macOS logs no folder line for", async () => {
  const { watch, hear, told } = watching({
    tasks: { 930: "tidy-notes", 966: "count-words" },
  });
  const [answer, ...before] = requests(FOLDERS, "154.51", "154.52", "154.53").reverse();
  await hear(before.reverse());
  expect(told()).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(HELD_AFTER_MS);
  expect(told()).toEqual([
    {
      taskId: "tidy-notes",
      question: "documents",
      program: "ls",
      state: "waiting",
      standing: true,
    },
    { taskId: "count-words", question: "documents", program: "ls", state: "waiting" },
  ]);
  await hear([answer!]);
  expect(told().map(({ taskId, state }) => [taskId, state])).toEqual([
    ["count-words", "allowed"],
    ["tidy-notes", "allowed"],
  ]);
  watch.stop();
});

it("follows the whole evening: five programs held, two questions, both answered late", async () => {
  const pids = [930, 966, 969, 970, 972];
  const { watch, hear, told } = watching({
    tasks: Object.fromEntries(pids.map((pid) => [pid, `task-${pid}`])),
  });
  const answers = FOLDERS.findIndex((line) => line.includes("authValue=2"));
  await hear(FOLDERS.slice(0, answers));
  await vi.advanceTimersByTimeAsync(HELD_AFTER_MS);
  const byTask = () =>
    Object.fromEntries(told().map(({ taskId, question, state }) => [taskId, [question, state]]));
  // Two questions stand, so which of them holds the last three programs is not known.
  expect(byTask()).toEqual({
    "task-930": ["documents", "waiting"],
    "task-966": ["any", "waiting"],
    "task-969": ["desktop", "waiting"],
    "task-970": ["any", "waiting"],
    "task-972": ["any", "waiting"],
  });
  await hear(FOLDERS.slice(answers, answers + 1));
  expect(byTask()["task-930"]).toEqual(["documents", "allowed"]);
  expect(byTask()["task-972"]).toEqual(["any", "waiting"]);
  await hear(FOLDERS.slice(answers + 1));
  expect(byTask()).toEqual({
    "task-930": ["documents", "allowed"],
    "task-966": ["any", "other"],
    "task-969": ["desktop", "refused"],
    "task-970": ["any", "other"],
    "task-972": ["any", "other"],
  });
  watch.stop();
});

const loggedAt = (line: string) =>
  Date.parse((JSON.parse(line) as { timestamp: string }).timestamp);

it("says nothing of a search macOS refuses Full Disk Access and answers at once, at the log's own times", async () => {
  const { watch, goingOn, told, work } = watching({
    self: SEARCHING_APP,
    tasks: { [CREWMATE]: "search" },
  });
  goingOn.add(CREWMATE);
  let at = loggedAt(SEARCH[0]!);
  for (const line of SEARCH) {
    await vi.advanceTimersByTimeAsync(Math.max(0, loggedAt(line) - at));
    at = Math.max(at, loggedAt(line));
    watch.heard(line);
    expect(told()).toEqual([]);
  }
  await vi.advanceTimersByTimeAsync(HELD_AFTER_MS);
  expect(told()).toEqual([]);
  // Nor does it have the home read its computers, or look for the program.
  expect(work()).toEqual({ changes: 0, lookups: 0 });
  watch.stop();
});

it("says nothing of Infinitary's own read when macOS's answer comes a moment later", async () => {
  const { watch, told, work } = watching({ self: SEARCHING_APP });
  // macOS names nobody as responsible for a program that reached the data for itself.
  const own = APP_DATA.map((line) =>
    line
      .replace(/responsible=\{TCCDProcess: [^}]*\}, /, "")
      .replaceAll(`pid=${CREWMATE}`, `pid=${SEARCHING_APP}`),
  );
  for (const line of own.filter((each) => !isResult(each))) watch.heard(line);
  await vi.advanceTimersByTimeAsync(10);
  expect(told()).toEqual([]);
  for (const line of own.filter(isResult)) watch.heard(line);
  await vi.advanceTimersByTimeAsync(HELD_AFTER_MS);
  expect(told()).toEqual([]);
  expect(work().changes).toBe(0);
  watch.stop();
});

it("ends the wait of a program held behind a question it cannot name, once its stack shows it going on", async () => {
  const { watch, hear, told, goingOn } = watching({ tasks: { 966: "count-words" } });
  // The app started after macOS put its question up, so only the second program's check is heard.
  await hear(requests(FOLDERS, "154.53"));
  await vi.advanceTimersByTimeAsync(HELD_AFTER_MS);
  const held = { taskId: "count-words", question: "any", program: "ls" };
  expect(told()).toEqual([{ ...held, state: "waiting" }]);
  await vi.advanceTimersByTimeAsync(2 * STILL_HELD_CHECK_MS);
  expect(told()).toEqual([{ ...held, state: "waiting" }]);
  goingOn.add(966);
  await vi.advanceTimersByTimeAsync(STILL_HELD_CHECK_MS + ENDED_CHECK_MS);
  expect(told()).toEqual([{ ...held, state: "other" }]);
  watch.stop();
});

it("says nothing of a program held behind a question answered while its stack was read", async () => {
  const { watch, hear, told, goingOn } = watching({
    tasks: { 930: "tidy-notes", 966: "count-words" },
    lookMs: 5_000,
  });
  const [answer, ...before] = requests(FOLDERS, "154.51", "154.52", "154.53").reverse();
  await hear(before.reverse());
  // The look saw the second program held, and a person pressed Allow before it was done.
  await vi.advanceTimersByTimeAsync(HELD_AFTER_MS);
  goingOn.add(966);
  await hear([answer!]);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(told().map(({ taskId, state }) => [taskId, state])).toEqual([["tidy-notes", "allowed"]]);
  watch.stop();
});

it("says nothing of a program that logged a line of its own while its stack was read", async () => {
  const { watch, hear, told } = watching({ tasks: { 930: "tidy-notes" }, lookMs: 5_000 });
  await hear(requests(FOLDERS, "154.51"));
  await vi.advanceTimersByTimeAsync(HELD_AFTER_MS);
  await hear(
    asking("kTCCServiceMediaLibrary").filter((line) => !line.includes("AUTHREQ_PROMPTING")),
  );
  await vi.advanceTimersByTimeAsync(60_000);
  expect(told()).toEqual([]);
  watch.stop();
});

it("reads one stack at a time of a held program, and ever less often over a day", async () => {
  // As slow as a read may be on a busy Mac.
  const lookMs = 60_000;
  const { watch, hear, told, looks } = watching({ tasks: { 966: "count-words" }, lookMs });
  await hear(requests(FOLDERS, "154.53"));
  await vi.advanceTimersByTimeAsync(HELD_AFTER_MS);
  await hear(requests(FOLDERS, "154.53"));
  const day = 24 * 60 * 60_000;
  await vi.advanceTimersByTimeAsync(day);
  expect(looks.most).toBe(1);
  expect(looks.begun).toBeLessThan(day / (lookMs + STILL_HELD_CHECK_MAX_MS) + 10);
  expect(told()).toMatchObject([{ taskId: "count-words", state: "waiting" }]);
  watch.stop();
});

it("tells of other apps' data once for one search's several requests, and ends with the last answer", async () => {
  const { watch, hear, told } = watching({
    self: SEARCHING_APP,
    tasks: { [CREWMATE]: "search" },
  });
  const second = APP_DATA.map((line) => line.replaceAll("4855.321", "4855.322"));
  await hear([...APP_DATA, ...second].filter((line) => !isResult(line)));
  const wait = { taskId: "search", question: "app-data", program: "2.1.309" };
  expect(told()).toEqual([{ ...wait, state: "waiting", standing: true }]);
  await hear(APP_DATA.filter(isResult));
  expect(told()).toEqual([{ ...wait, state: "waiting", standing: true }]);
  await hear(second.filter(isResult).map((line) => line.replace("authValue=2", "authValue=0")));
  expect(told()).toEqual([{ ...wait, state: "refused" }]);
  await vi.advanceTimersByTimeAsync(PRIVACY_WAIT_KEEP_MS + 1);
  expect(told()).toEqual([]);
  watch.stop();
});

it("passes over another app's request, and names no task for a program no task owns", async () => {
  const open = APP_DATA.filter((line) => !isResult(line));
  const other = watching({ self: 4242, tasks: { [CREWMATE]: "search" } });
  await other.hear(open);
  expect(other.told()).toEqual([]);

  const unowned = watching({ self: SEARCHING_APP });
  await unowned.hear(open);
  expect(unowned.told()).toEqual([
    { question: "app-data", program: "2.1.309", state: "waiting", standing: true },
  ]);
  other.watch.stop();
  unowned.watch.stop();
});

it("closes an open question when the log reader ends, and tells of none it had not told yet", async () => {
  const open = APP_DATA.filter((line) => !isResult(line));
  const heard = watching({ self: SEARCHING_APP, tasks: { [CREWMATE]: "search" } });
  await heard.hear(open);
  heard.watch.unheard();
  expect(heard.told()).toEqual([
    { taskId: "search", question: "app-data", program: "2.1.309", state: "unheard" },
  ]);
  await heard.hear(APP_DATA.filter(isResult));
  expect(heard.told()).toHaveLength(1);

  const looking = watching({ self: SEARCHING_APP, tasks: { [CREWMATE]: "search" } });
  for (const line of open) looking.watch.heard(line);
  looking.watch.unheard();
  await vi.advanceTimersByTimeAsync(HELD_AFTER_MS);
  expect(looking.told()).toEqual([]);
  heard.watch.stop();
  looking.watch.stop();
});

/** The lines of one request, the first Documents one with its permission named another way. */
const asking = (service: string, preflight = "no") =>
  requests(FOLDERS, "154.52")
    .filter((line) => !isResult(line))
    .map((line) =>
      line
        .replaceAll("kTCCServiceSystemPolicyDocumentsFolder", service)
        .replace("preflight=no", `preflight=${preflight}`),
    );

it("tells of an unlisted permission only once macOS shows its question, and never of a device", async () => {
  const tasks = { 930: "tidy-notes" };
  const contacts = watching({ tasks });
  const [prompting, ...quiet] = asking("kTCCServiceAddressBook").reverse();
  await contacts.hear(quiet.reverse());
  expect(contacts.told()).toEqual([]);
  await contacts.hear([prompting!]);
  expect(contacts.told()).toEqual([
    { taskId: "tidy-notes", question: "any", program: "ls", state: "waiting", standing: true },
  ]);
  contacts.watch.stop();
  for (const service of ["kTCCServiceMicrophone", "kTCCServiceCamera"]) {
    const device = watching({ tasks });
    await device.hear(asking(service));
    expect(device.told()).toEqual([]);
    device.watch.stop();
  }
});

// INF-18541's approved plan, "Stop and tell": on a Mac nobody is using, the app
// ends a command macOS has held for 2 minutes. `stopCommand.bounded.test.ts`
// owns what forbids it; these are the times it counts from.
const open = (...ids: string[]) => requests(FOLDERS, ...ids).filter((line) => !isResult(line));

it("ends a held command once the person leaves the Mac, and keeps its question standing", async () => {
  let there = true;
  const { watch, hear, told, ended } = watching({
    tasks: { 930: "tidy-notes" },
    someoneUsing: () => there,
  });
  await hear(open("154.51", "154.52"));
  await vi.advanceTimersByTimeAsync(3 * UNSEEN_END_MS);
  expect([...ended]).toEqual([]);
  there = false;
  await vi.advanceTimersByTimeAsync(ENDED_CHECK_MS);
  expect([...ended]).toEqual([930]);
  const asked = { taskId: "tidy-notes", question: "documents", program: "ls" };
  expect(told()).toEqual([{ ...asked, state: "ended", standing: true }]);
  await vi.advanceTimersByTimeAsync(PRIVACY_WAIT_KEEP_MS + ENDED_CHECK_MS);
  await hear(requests(FOLDERS, "154.52").filter(isResult));
  expect(told()).toEqual([]);
  watch.stop();
});

it("ends it at two minutes, the time the approved plan names", async () => {
  const { watch, hear, ended } = watching({
    tasks: { 930: "tidy-notes" },
    someoneUsing: () => false,
  });
  await hear(open("154.51", "154.52"));
  await vi.advanceTimersByTimeAsync(118_000 - ANSWER_WAIT_MS);
  expect([...ended]).toEqual([]);
  await vi.advanceTimersByTimeAsync(4_000);
  expect([...ended]).toEqual([930]);
  watch.stop();
});

it("counts the two minutes from the question that still holds the command", async () => {
  const { watch, hear, ended } = watching({
    self: SEARCHING_APP,
    tasks: { [CREWMATE]: "search" },
    someoneUsing: () => false,
  });
  const second = APP_DATA.map((line) => line.replaceAll("4855.321", "4855.322"));
  await hear(APP_DATA.filter((line) => !isResult(line)));
  await vi.advanceTimersByTimeAsync(UNSEEN_END_MS / 2);
  await hear(second.filter((line) => !isResult(line)));
  await hear(APP_DATA.filter(isResult));
  await vi.advanceTimersByTimeAsync(UNSEEN_END_MS - 2 * ENDED_CHECK_MS);
  expect([...ended]).toEqual([]);
  await vi.advanceTimersByTimeAsync(2 * ENDED_CHECK_MS);
  expect([...ended]).toEqual([CREWMATE]);
  watch.stop();
});

it("gives a program behind two questions two more minutes after one is answered", async () => {
  const { watch, hear, ended } = watching({
    tasks: { 972: "find-notes" },
    someoneUsing: () => false,
  });
  const answers = FOLDERS.findIndex((line) => line.includes("authValue=2"));
  await hear(FOLDERS.slice(0, answers));
  await vi.advanceTimersByTimeAsync(UNSEEN_END_MS - 10_000);
  await hear(FOLDERS.slice(answers, answers + 1));
  await vi.advanceTimersByTimeAsync(UNSEEN_END_MS - ENDED_CHECK_MS);
  expect([...ended]).toEqual([]);
  await vi.advanceTimersByTimeAsync(STILL_HELD_CHECK_MAX_MS);
  expect([...ended]).toEqual([972]);
  watch.stop();
});

it("ends a command that asks for an unlisted permission only while its stack shows it held", async () => {
  const contacts = asking("kTCCServiceAddressBook");
  for (const goesOn of [true, false]) {
    const { watch, hear, told, ended, goingOn } = watching({
      tasks: { 930: "tidy-notes" },
      someoneUsing: () => false,
    });
    if (goesOn) goingOn.add(930);
    await hear(contacts);
    await vi.advanceTimersByTimeAsync(5 * UNSEEN_END_MS);
    expect([...ended]).toEqual(goesOn ? [] : [930]);
    expect(told()).toMatchObject([{ question: "any", state: goesOn ? "waiting" : "ended" }]);
    watch.stop();
  }
});

// The approved plan: "no reading, line or card carries a file path".
it("carries a program's file name and nothing of its folder, in a reading the home accepts", async () => {
  const { watch, hear } = watching({ tasks: { 930: "tidy-notes" } });
  await hear(
    asking("kTCCServiceSystemPolicyDocumentsFolder").map((line) =>
      // The log's JSON escapes each slash.
      line.replaceAll("\\/bin\\/ls", "/Users/person/Private client/bin/count words"),
    ),
  );
  const reading = computerLoadReadingSchema.parse({
    status: "fresh",
    runs: [],
    privacyWaits: watch.reading(),
  });
  expect(reading.privacyWaits?.[0]?.program).toBe("count words");
  expect(JSON.stringify(reading)).not.toMatch(/Private client|\/bin/);
  watch.stop();
});
