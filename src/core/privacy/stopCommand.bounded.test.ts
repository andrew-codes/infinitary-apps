import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { processesFromPs } from "../placed/processResources";
import { ProcessRoots } from "../placed/processRoots";
import { ShellGroups } from "../placed/shellGroups";
import { ANSWER_WAIT_MS } from "./captureWatch";
import {
  ENDED_CHECK_MS,
  HELD_AFTER_MS,
  onlyShown,
  QuestionWatch,
  STILL_HELD_CHECK_MAX_MS,
  UNSEEN_END_MS,
} from "./questionWatch";

/**
 * The rule (the any-window plan's Mac privacy control, kept by INF-18541's
 * approved plan): a stop reaches only the program that raised the question,
 * for the same task, while macOS has no answer yet. A bounded check on the
 * real watch: every mix of the seven ways a press can come too late or name
 * the wrong thing, each before the press and between it and the kill.
 */
const lines = readFileSync(
  join(__dirname, "../../../tests/fixtures/privacy-log/whole-disk-search.ndjson"),
  "utf8",
)
  .split("\n")
  .filter((line) => line.includes("msgID=4855.321,"));
const CREWMATE = 35236;
const ENDS = ["open", "answered", "unheard", "program ended"] as const;
const settled = () => vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS);
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("stops only a live, unanswered request belonging to this task and process", async () => {
  let reached = 0;
  for (const changed of [false, true])
    for (const moved of [false, true])
      for (const closed of ENDS)
        for (const during of [false, true])
          for (const stale of [false, true])
            for (const other of [false, true]) {
              const stopped: number[] = [];
              let task = "search";
              let started = "Sat Oct 24 12:53:00 2026";
              let running = true;
              const watch = new QuestionWatch({
                self: 58701,
                ownBundle: undefined,
                taskOf: async () => task,
                startedAt: async () => (running ? started : undefined),
                running: () => running,
                held: async () => undefined,
                someoneUsing: () => true,
                onlyShown: async () => false,
                end: (pid) => stopped.push(pid),
              });
              for (const line of lines) if (!line.includes("AUTHREQ_RESULT")) watch.heard(line);
              await settled();
              const token = watch.reading()[0]?.id;
              if (!token) throw new Error("No question on the task");
              const close = () => {
                if (closed === "answered")
                  for (const line of lines) if (line.includes("AUTHREQ_RESULT")) watch.heard(line);
                if (closed === "unheard") watch.unheard();
                if (closed === "program ended") running = false;
              };
              if (moved) task = "different";
              if (changed) started = "Sun Oct 25 12:53:00 2026";
              if (!during) close();
              const command = watch.stopCommand(
                other ? "different" : "search",
                stale ? "9b2f6c1e-5f0f-4d0a-9d5e-0c1b7a3d2e4f" : token,
              );
              // The program's end is macOS's to tell: one that ends after the look is not seen here.
              if (during && closed !== "program ended") close();
              const open = closed === "open" || (closed === "program ended" && during);
              const expected = !changed && !moved && open && !stale && !other;
              const at = JSON.stringify({ changed, moved, closed, during, stale, other });
              expect(await command, at).toBe(expected);
              expect(stopped, at).toEqual(expected ? [CREWMATE] : []);
              if (expected) {
                reached += 1;
                expect(await watch.stopCommand("search", token)).toBe(false);
                expect(stopped).toEqual([CREWMATE]);
              }
              watch.stop();
            }
  expect(reached).toBe(3);
});

it("never ends Infinitary itself, whose own read macOS may hold", async () => {
  const self = CREWMATE;
  const stopped: number[] = [];
  const watch = new QuestionWatch({
    self,
    ownBundle: undefined,
    taskOf: async () => "search",
    startedAt: async () => "Sat Oct 24 12:53:00 2026",
    running: () => true,
    held: async () => true,
    someoneUsing: () => false,
    onlyShown: async () => false,
    end: (pid) => stopped.push(pid),
  });
  // macOS names nobody as responsible for a program that reached the data for itself.
  for (const line of lines)
    if (!line.includes("AUTHREQ_RESULT"))
      watch.heard(line.replace(/responsible=\{TCCDProcess: [^}]*\}, /, ""));
  await settled();
  const [wait] = watch.reading();
  expect(wait).toMatchObject({ question: "app-data", state: "waiting" });
  expect(wait?.taskId).toBeUndefined();
  expect(await watch.stopCommand("search", wait!.id)).toBe(false);
  await vi.advanceTimersByTimeAsync(10 * UNSEEN_END_MS);
  expect(watch.reading()).toMatchObject([{ state: "waiting" }]);
  expect(stopped).toEqual([]);
  watch.stop();
});

/**
 * The rule (INF-18541's approved plan, "Stop and tell"): the app ends by
 * itself only the process macOS holds, for the task that started it, once its
 * question went two minutes without an answer on a Mac that does not read as
 * in use. Every mix below runs with the question the program raised itself
 * and with one it is held behind, whose own stack must show it held. Each
 * thing that forbids the end holds from the start or comes only while the
 * last look at the program runs, right before the kill. And "a read by the
 * app itself is never ended": a program the app runs for itself is named as
 * the task's only by the working copy it works in, as a crewmate's command
 * the app starts without naming its task is.
 */
const FOLDERS = readFileSync(
  join(__dirname, "../../../tests/fixtures/privacy-log/folder-questions.ndjson"),
  "utf8",
)
  .split("\n")
  .filter(Boolean);
const folder = (id: string) => FOLDERS.filter((line) => line.includes(`msgID=${id},`));
const ASKER = 930;
const BEHIND = 966;
const PRESENCE = { "in use": true, "not in use": false, unknown: undefined, "read fails": "fails" };
const FORBIDS = [
  "nothing",
  "answered",
  "reader ended",
  "another task",
  "another program with its number",
  "someone came",
] as const;

const TASK = "tidy-notes";
const APP_PID = 919;
/** macOS's process table for a program held at a question, `parent` and `group` its own. */
const row = (pid: number, parent: number, group: number) =>
  `${pid} ${parent} ${group} 0:00.01 1216 Thu Nov 12 09:25:58 2026 S`;
const SHELL = 59297;
const CLIENT = 40010;
const GIT = 40100;
const SECRET_RUN = 40200;
type Program = {
  ends: boolean;
  table: (pid: number) => string[];
  roots?: (roots: ProcessRoots, pid: number) => void;
  shells?: (shells: ShellGroups) => void;
};
/** Everything that can be named as a task's program, and whether it is a command of its crewmate. */
const PROGRAMS: Record<string, Program> = {
  "a command in a crewmate's shell": {
    ends: true,
    table: (pid) => [row(SHELL, APP_PID, SHELL), row(pid, SHELL, SHELL)],
    shells: (shells) => shells.add(SHELL, TASK),
  },
  "a command its ended shell left running": {
    ends: true,
    table: (pid) => [row(pid, 1, SHELL)],
    shells: (shells) => shells.add(SHELL, TASK)(),
  },
  "a command left running in a group of its own": {
    ends: true,
    table: (pid) => [row(pid, 1, pid)],
  },
  "a command the model client runs": {
    ends: true,
    table: (pid) => [row(CLIENT, APP_PID, APP_PID), row(pid, CLIENT, pid)],
    roots: (roots) => roots.add(CLIENT, TASK, "session"),
  },
  "a page's saved start command": {
    ends: true,
    table: (pid) => [row(pid, APP_PID, pid)],
    roots: (roots, pid) => roots.add(pid, TASK, true),
  },
  "the model client": {
    ends: false,
    table: (pid) => [row(pid, APP_PID, APP_PID)],
    roots: (roots, pid) => roots.add(pid, TASK, "session"),
  },
  "a search tool the app starts for the crewmate": {
    ends: true,
    table: (pid) => [row(GIT, APP_PID, APP_PID), row(pid, APP_PID, APP_PID)],
    roots: (roots) => roots.addOwnWork(GIT),
  },
  "a command run with a protected secret": {
    ends: true,
    table: (pid) => [row(SECRET_RUN, APP_PID, APP_PID), row(pid, SECRET_RUN, APP_PID)],
  },
  "the app's own git": {
    ends: false,
    table: (pid) => [row(pid, APP_PID, APP_PID)],
    roots: (roots, pid) => roots.addOwnWork(pid),
  },
  "a program the app's own git runs": {
    ends: false,
    table: (pid) => [row(GIT, APP_PID, APP_PID), row(pid, GIT, APP_PID)],
    roots: (roots) => roots.addOwnWork(GIT),
  },
  "a program whose parents cannot be read while the app's git runs": {
    ends: false,
    table: (pid) => [row(GIT, APP_PID, APP_PID), row(pid, SHELL, pid)],
    roots: (roots) => roots.addOwnWork(GIT),
  },
};

it("ends by itself only a held command of its task, two minutes unanswered, while nobody uses the Mac", {
  timeout: 60_000,
}, async () => {
  let reached = 0;
  for (const behind of [false, true])
    for (const [presence, someone] of Object.entries(PRESENCE))
      for (const [name, program] of Object.entries(PROGRAMS))
        for (const stack of [true, false, undefined])
          for (const forbids of FORBIDS)
            for (const late of [false, true]) {
              const target = behind ? BEHIND : ASKER;
              const ended: { pid: number; after: number }[] = [];
              let owner = TASK;
              const roots = new ProcessRoots();
              program.roots?.(roots, target);
              const shells = new ShellGroups();
              program.shells?.(shells);
              const table = [row(1, 0, 1), row(APP_PID, 1, APP_PID), ...program.table(target)];
              const rows = processesFromPs(table.join("\n"));
              if (rows?.length !== table.length) throw new Error("The process table does not read");
              let birth = "first";
              let there = someone;
              let looked: (() => void) | undefined;
              const watch = new QuestionWatch({
                self: APP_PID,
                ownBundle: undefined,
                // The program ahead of the held one belongs to no task, so nothing ends it.
                taskOf: async (pid) => {
                  if (pid !== target) return undefined;
                  // Read again right before the kill, so what comes now was not there at any earlier look.
                  looked?.();
                  return owner;
                },
                startedAt: async () => birth,
                running: (pid) => !ended.some((each) => each.pid === pid),
                held: async () => (Date.now() - from < 2 * HELD_AFTER_MS ? true : stack),
                someoneUsing: () => {
                  if (there === "fails") throw new Error("No presence here");
                  return there as boolean | undefined;
                },
                onlyShown: async (pid) => onlyShown(pid, rows, roots),
                end: (pid) => ended.push({ pid, after: Date.now() - from }),
              });
              let from = Date.now();
              const asked = [...folder("154.51"), ...folder("154.52")];
              for (const line of asked) if (!line.includes("authValue=2")) watch.heard(line);
              if (behind) {
                await settled();
                from = Date.now();
                for (const line of folder("154.53")) watch.heard(line);
                await vi.advanceTimersByTimeAsync(HELD_AFTER_MS);
              } else await settled();
              const forbid = () => {
                if (forbids === "answered")
                  for (const line of asked) if (line.includes("authValue=2")) watch.heard(line);
                if (forbids === "reader ended") watch.unheard();
                if (forbids === "another task") owner = "count-words";
                if (forbids === "another program with its number") birth = "second";
                if (forbids === "someone came") there = true;
              };
              if (late) looked = forbid;
              else forbid();
              await vi.advanceTimersByTimeAsync(UNSEEN_END_MS + STILL_HELD_CHECK_MAX_MS);
              const at = JSON.stringify({ behind, presence, name, stack, forbids, late });
              const expected =
                presence !== "in use" &&
                program.ends &&
                (!behind || stack === true) &&
                forbids === "nothing";
              expect(
                ended.map(({ pid }) => pid),
                at,
              ).toEqual(expected ? [target] : []);
              if (expected) {
                reached += 1;
                expect(ended[0]?.after, at).toBeGreaterThanOrEqual(UNSEEN_END_MS);
                if (!behind)
                  expect(ended[0]?.after, at).toBeLessThanOrEqual(UNSEEN_END_MS + ENDED_CHECK_MS);
                const wait = watch.reading().find(({ taskId }) => taskId === TASK);
                expect(wait?.state, at).toBe("ended");
              }
              watch.stop();
            }
  expect(reached).toBe(7 * 3 * 2 * (3 + 1));
});
