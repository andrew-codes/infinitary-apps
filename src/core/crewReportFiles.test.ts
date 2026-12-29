import { chmodSync, mkdirSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { CrewReportFiles, crewStatusReport } from "./crewReportFiles";
import { initOverflowDir, MESSAGE_EXCERPT_LIMIT } from "./overflow";
import { type AppPaths, appPathsFor } from "./paths";

/**
 * The ask (INF-17317): the files crew status readings wrote whose pointer no
 * kept message or session holds are removed, and reading the same report
 * again writes no second file. Earlier versions named a file by eight random
 * characters; the captain's folder held about 21,000 of them.
 */

const SESSION = "5b0c7a52-3d4e-4f60-8a71-92b3c4d5e6f7";
const REPORT = "The footer keeps its height at every width.\n".repeat(300);
const HOUR = 60 * 60 * 1000;

let paths: AppPaths;
let claude: string;
let judgedAt: number | undefined;
/**
 * What the passes and the files' dates go by. A Mac dates a file to a
 * fraction of a millisecond, so one written as a pass starts looks newer than
 * the pass's whole millisecond and is judged again.
 */
let clock: number;

beforeEach(() => {
  paths = appPathsFor(scratchDir("crew-report-files-"));
  claude = join(paths.userData, "claude-client");
  judgedAt = undefined;
  clock = Date.UTC(2026, 11, 13, 9, 39);
  mkdirSync(paths.overflowDir, { recursive: true });
  const db = new Database(join(paths.userData, "firstmate.db"));
  db.pragma("journal_mode = WAL");
  db.exec("CREATE TABLE inbox (id TEXT PRIMARY KEY, attempts INTEGER, payload_json TEXT)");
  db.close();
});

function reportFiles(chunkBytes?: number): CrewReportFiles {
  return new CrewReportFiles({
    paths,
    settings: {
      getFirstmateClaudeSession: () => SESSION,
      getCrewReportsJudgedAt: () => judgedAt,
      setCrewReportsJudgedAt: (at) => {
        judgedAt = at;
      },
    },
    claudeConfigDirs: () => [claude],
    now: () => clock,
    chunkBytes,
  });
}

/** A file as an earlier version wrote it, and the pointer its reading answered. */
function earlierFile(number: number): { name: string; pointer: string } {
  const name = `crew-status-report-${number.toString(16).padStart(8, "0")}.txt`;
  const file = join(paths.overflowDir, name);
  writeFileSync(file, REPORT);
  utimesSync(file, clock / 1000, clock / 1000);
  return { name, pointer: `[truncated 3200 more characters; full text: ${file}]` };
}

function append(file: string, line: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, line, { flag: "a" });
}

/** The line a saved conversation holds a crew status answer in. */
function answered(pointer: string): string {
  const text = JSON.stringify([{ taskId: "9450e1b8", lastReport: pointer }], null, 2);
  return `${JSON.stringify({
    type: "user",
    sessionId: SESSION,
    message: {
      role: "user",
      content: [{ type: "tool_result", content: [{ type: "text", text }] }],
    },
  })}\n`;
}

/** Every place a kept message or conversation can hold a pointer, as each is written. */
const PLACES: Record<string, (pointer: string) => void> = {
  message: (pointer) => {
    const db = new Database(join(paths.userData, "firstmate.db"));
    db.prepare("INSERT INTO inbox VALUES (?, 1, ?)").run(
      pointer,
      JSON.stringify({ text: `Read it whole: ${pointer}` }),
    );
    db.close();
  },
  "first mate's Pi session": (pointer) =>
    append(
      join(paths.firstmateSessionsDir, "2026-12-13T09-39-10-769Z_01a0cce0.jsonl"),
      answered(pointer),
    ),
  "copy of the first mate's Claude session": (pointer) =>
    append(join(paths.firstmateClaudeDir, `${SESSION}.jsonl`), answered(pointer)),
  "Claude client's own transcript": (pointer) =>
    append(join(claude, "projects", "-firstmate-home", `${SESSION}.jsonl`), answered(pointer)),
  "output the client saved beside it": (pointer) => {
    append(join(claude, "projects", "-firstmate-home", `${SESSION}.jsonl`), "");
    append(
      join(claude, "projects", "-firstmate-home", SESSION, "tool-results", "toolu_01.txt"),
      pointer,
    );
  },
  "earlier supervision session": (pointer) =>
    append(join(paths.supervisionSessionsDir, "watch.jsonl"), answered(pointer)),
  "crewmate's session": (pointer) =>
    append(
      join(paths.crewmatesDir, "t-footer", "sessions", "agents", "helper.jsonl"),
      answered(pointer),
    ),
};

describe("the files earlier crew status readings wrote", () => {
  it("removes exactly those named in no kept message or conversation, for every set of places that can name one", async () => {
    const places = Object.values(PLACES);
    const kept: string[] = [];
    for (let set = 1; set < 2 ** places.length; set++) {
      const { name, pointer } = earlierFile(set);
      places.forEach((hold, place) => {
        if (set & (1 << place)) hold(pointer);
      });
      kept.push(name);
    }
    for (const number of [0, 0xffffffff]) earlierFile(number);
    const others = ["pasted-text-00000000.txt", "task-report-ffffffff.txt"];
    for (const other of others) writeFileSync(join(paths.overflowDir, other), REPORT);

    expect(await reportFiles().sweep()).toEqual({
      removed: 2,
      bytes: 2 * REPORT.length,
      kept: 127,
      refused: 0,
    });
    expect(readdirSync(paths.overflowDir).sort()).toEqual([...kept, ...others].sort());
  });

  it("finds a name wherever two reads of a conversation part it", async () => {
    const chunk = 64;
    const kept = Array.from({ length: 2 * chunk }, (_, offset) => {
      const { name } = earlierFile(offset);
      append(
        join(paths.crewmatesDir, `t-${offset}`, "sessions", "s.jsonl"),
        `${" ".repeat(offset)}${name}${" ".repeat(chunk)}`,
      );
      return name;
    });
    expect(await reportFiles(chunk).sweep()).toMatchObject({ removed: 0, kept: kept.length });
    expect(readdirSync(paths.overflowDir).sort()).toEqual(kept);
  });

  it("removes nothing while a conversation cannot be read, and judges the files once it can", async () => {
    const { name } = earlierFile(1);
    const session = join(paths.crewmatesDir, "t-footer", "sessions", "s.jsonl");
    append(session, "{}\n");
    chmodSync(session, 0o000);
    await expect(reportFiles().sweep()).rejects.toMatchObject({ code: "EACCES" });
    expect(readdirSync(paths.overflowDir)).toEqual([name]);
    chmodSync(session, 0o600);
    expect(await reportFiles().sweep()).toMatchObject({ removed: 1 });
    expect(readdirSync(paths.overflowDir)).toEqual([]);
  });

  it("reads no conversation again for a file it kept, and judges one an older version writes later", async () => {
    const { name, pointer } = earlierFile(1);
    const session = join(paths.firstmateSessionsDir, "s.jsonl");
    append(session, answered(pointer));
    clock += HOUR;
    expect(await reportFiles().sweep()).toMatchObject({ kept: 1 });
    clock += HOUR;
    chmodSync(session, 0o000);
    try {
      expect(await reportFiles().sweep()).toMatchObject({ removed: 0, kept: 0 });
    } finally {
      chmodSync(session, 0o600);
    }
    clock += HOUR;
    earlierFile(2);
    clock += HOUR;
    expect(await reportFiles().sweep()).toMatchObject({ removed: 1, kept: 0 });
    expect(readdirSync(paths.overflowDir)).toEqual([name]);
  });
});

describe("a crew status reading of a long report", () => {
  it("writes one file however often the report is read, which the removal leaves alone", async () => {
    initOverflowDir(paths.overflowDir);
    const first = crewStatusReport(REPORT);
    expect(REPORT.length).toBeGreaterThan(MESSAGE_EXCERPT_LIMIT);
    expect(crewStatusReport(REPORT)).toBe(first);
    const another = crewStatusReport(`${REPORT}The header too.`);
    const files = readdirSync(paths.overflowDir).map((name) => join(paths.overflowDir, name));
    expect(files).toHaveLength(2);
    for (const answer of [first, another])
      expect(files.filter((file) => answer.endsWith(`full text: ${file}]`))).toHaveLength(1);
    expect(await reportFiles().sweep()).toBeUndefined();
    rmSync(paths.overflowDir, { recursive: true });
  });
});
