import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type PrivacyLogRun,
  type ProcessReader,
  readPrivacyLogLine,
  sharedPrivacyLog,
  taskOfProcess,
} from "./privacyLog";

/**
 * What every watch on a computer reads from macOS's privacy log
 * (docs/macos-privacy.md, "What the log says").
 *
 * The fixture is this Mac's own privacy log as `log show --style ndjson`
 * printed it on 2026-10-24 at 12:53 PM, when INF-1169's `find /` reached
 * other apps' data: a Full Disk Access request macOS refused by policy
 * (4855.319), then an app-data request answered at once (4855.321). Only
 * the home folder's name is changed.
 */
const LOG = readFileSync(
  join(__dirname, "../../../tests/fixtures/privacy-log/whole-disk-search.ndjson"),
  "utf8",
)
  .split("\n")
  .filter(Boolean);

const FOLDERS = readFileSync(
  join(__dirname, "../../../tests/fixtures/privacy-log/folder-questions.ndjson"),
  "utf8",
).split("\n");

/** The app's process and the crewmate's, as that log names them. */
const APP = 58701;
const CREWMATE = 35236;

/** The app-data request's lines, in the order tccd wrote them. */
const APP_DATA = LOG.filter((line) => line.includes("msgID=4855.321,"));
const FULL_DISK = LOG.filter((line) => line.includes("msgID=4855.319,"));

const resultOf = (lines: string[]) => lines.find((line) => line.includes("AUTHREQ_RESULT"))!;

describe("reading macOS's privacy log", () => {
  it("reads the service, the processes and the answer of a real request", () => {
    expect(APP_DATA.map(readPrivacyLogLine)).toEqual([
      {
        kind: "context",
        request: "4855.321",
        service: "kTCCServiceSystemPolicyAppData",
        preflight: false,
      },
      {
        kind: "attribution",
        request: "4855.321",
        responsible: APP,
        startedBy: "/Applications/Infinitary.app/Contents/MacOS/Infinitary",
        accessing: CREWMATE,
        asksItself: false,
        program: "/Users/captain/.local/share/claude/versions/2.1.309",
      },
      // The subject line names no process and no answer.
      undefined,
      { kind: "result", request: "4855.321", answer: "allowed" },
    ]);
    expect(readPrivacyLogLine(resultOf(FULL_DISK))).toEqual({
      kind: "result",
      request: "4855.319",
      answer: "refused",
    });
  });

  // #922: macOS asked about a folder on a Mac nobody sat at. The lines are a
  // disposable virtual Mac's own, from a program held at Documents.
  it("reads the line macOS writes once it shows its question", () => {
    const [prompting] = FOLDERS.filter((line) => line.includes("AUTHREQ_PROMPTING"));
    expect(readPrivacyLogLine(prompting!)).toEqual({ kind: "prompting", request: "154.52" });
  });

  it("passes over what is not a request line", () => {
    expect(readPrivacyLogLine('Filtering the log data using "subsystem == ..."')).toBeUndefined();
    expect(readPrivacyLogLine('{"count":28,"finished":1}')).toBeUndefined();
    expect(readPrivacyLogLine("{not json")).toBeUndefined();
  });
});

// INF-17679: "stops it at once" holds only while a reader runs, so one that
// ends is begun again for every watch that listens.
describe("one log reader for every watch", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function reader() {
    const runs: Parameters<PrivacyLogRun>[0][] = [];
    let stops = 0;
    const log = sharedPrivacyLog((heard) => {
      runs.push(heard);
      return { stop: () => (stops += 1) };
    });
    const heard: string[] = [];
    const listen = (name: string) =>
      log({
        line: (text) => heard.push(`${name} ${text}`),
        ended: () => heard.push(`${name} ended`),
      });
    return { runs, heard, listen, stops: () => stops };
  }

  it("begins again five seconds after it ends, and both watches hear the new one", () => {
    const { runs, heard, listen } = reader();
    listen("app data");
    listen("microphone");
    expect(runs).toHaveLength(1);
    runs[0]?.ended();
    vi.advanceTimersByTime(4_999);
    expect(runs).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(runs).toHaveLength(2);
    runs[1]?.line("a request");
    expect(heard).toEqual([
      "app data ended",
      "microphone ended",
      "app data a request",
      "microphone a request",
    ]);
  });

  it("waits twice as long each time where the account may not read the log, up to five minutes", () => {
    const { runs, listen } = reader();
    listen("microphone");
    for (const seconds of [5, 10, 20, 40, 80, 160, 300, 300]) {
      const before = runs.length;
      runs.at(-1)?.ended();
      vi.advanceTimersByTime(seconds * 1_000 - 1);
      expect(runs).toHaveLength(before);
      vi.advanceTimersByTime(1);
      expect(runs).toHaveLength(before + 1);
    }
  });

  it("stops with its last watch, also while it waits to begin again", () => {
    const { runs, listen, stops } = reader();
    const first = listen("app data");
    const second = listen("microphone");
    first.stop();
    expect(stops()).toBe(0);
    second.stop();
    expect(stops()).toBe(1);
    const third = listen("microphone");
    runs.at(-1)?.ended();
    third.stop();
    vi.advanceTimersByTime(600_000);
    expect(runs).toHaveLength(2);
  });
});

describe("finding the task a process belongs to", () => {
  /** The process tree of INF-1169's search: bfs under the crewmate's shell, under its Claude program. */
  const tree: Record<number, { parent?: number; cwd?: string }> = {
    900: { parent: 899, cwd: "/" },
    899: { parent: CREWMATE, cwd: "/" },
    [CREWMATE]: { parent: APP, cwd: "/work/worktrees/896f57e4" },
    [APP]: { parent: 1, cwd: "/" },
  };
  const reader: ProcessReader = {
    parent: async (pid) => tree[pid]?.parent,
    cwd: async (pid) => tree[pid]?.cwd,
  };
  const places = [
    { taskId: "896f57e4", dir: "/work/worktrees/896f57e4" },
    { taskId: "6f76ba99", dir: "/work/worktrees/6f76ba99" },
  ];

  it("finds it through a parent that works in the task's working copy", async () => {
    await expect(taskOfProcess(900, { reader, places, self: APP })).resolves.toBe("896f57e4");
  });

  it("finds none at or above the app itself", async () => {
    await expect(
      taskOfProcess(APP, { reader, places: [{ taskId: "home", dir: "/" }], self: APP }),
    ).resolves.toBeUndefined();
  });

  it("does not take a folder that only shares a name's start", async () => {
    await expect(
      taskOfProcess(CREWMATE, {
        reader,
        places: [{ taskId: "other", dir: "/work/worktrees/896f" }],
        self: APP,
      }),
    ).resolves.toBeUndefined();
  });
});
