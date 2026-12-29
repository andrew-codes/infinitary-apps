import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { TaskRecord } from "../storage/taskRecords";
import { CrewTranscripts, heldTranscriptRecord } from "./crewTranscript";

vi.mock("node:fs", { spy: true });
vi.mock("node:fs/promises", { spy: true });

// INF-17161: after a restart of the computer the merge question's first read of a task's kept
// words waited on the disk for each of its files, on the main thread.

const root = scratchDir("infinitary-read-ahead-");
const recordDirOf = (taskId: string) => join(root, taskId, "sessions");
const keptWordsOf = (taskId: string) => join(root, taskId, "captain-words.json");
const reader = () => new CrewTranscripts({ recordDirOf, keptWordsOf });
const TASK = { id: "theme", worktreeDir: "/work/theme-toggle" } as TaskRecord;

/** The task files the given calls opened, by path. */
const opened = (...calls: { mock: { calls: unknown[][] } }[]) =>
  new Set(
    calls
      .flatMap(({ mock }) => mock.calls.map(([path]) => `${path}`))
      .filter((path) => path.startsWith(root)),
  );
const onMain = () => opened(vi.mocked(statSync), vi.mocked(readFileSync));

it("reads ahead, off the main thread, every file the first read after a start opens", async () => {
  mkdirSync(recordDirOf(TASK.id), { recursive: true });
  const sessions = ["first", "second"].map((session) => {
    const path = join(recordDirOf(TASK.id), `${session}.jsonl`);
    const line = {
      type: "user",
      sessionId: session,
      uuid: `u-${session}`,
      timestamp: "2026-10-09T10:00:01.000Z",
      message: { role: "user", content: "Goal: add a Theme toggle to Settings." },
    };
    writeFileSync(path, `${JSON.stringify(line)}\n`);
    return path;
  });
  const before = reader();
  before.captainSent(TASK, heldTranscriptRecord([]), false);
  await before.kept();
  expect(existsSync(keptWordsOf(TASK.id))).toBe(true);

  const started = reader();
  vi.clearAllMocks();
  await started.readAhead(TASK.id);
  const ahead = opened(vi.mocked(stat), vi.mocked(readFile));
  expect(onMain()).toEqual(new Set());

  started.captainSent(TASK, heldTranscriptRecord([]), false);
  expect(onMain()).toEqual(new Set([...sessions, keptWordsOf(TASK.id)]));
  expect(ahead).toEqual(onMain());
});

it("has nothing to read ahead for a task with no folder yet, and makes none", async () => {
  await expect(reader().readAhead("no-folder-yet")).resolves.toBeUndefined();
  expect(existsSync(join(root, "no-folder-yet"))).toBe(false);
});
