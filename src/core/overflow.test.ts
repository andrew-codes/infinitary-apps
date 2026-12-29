import { chmodSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { removeLater, scratchDir } from "../../tests/helpers/scratchDirs";
import {
  appendOverflow,
  CUT_FILE_FIRSTMATE_HINT,
  capWithOverflow,
  initOverflowDir,
  type MessageFile,
  overflowFilePath,
  removeOverflowFiles,
  withPastedFiles,
} from "./overflow";

// INF-1767: a shared worker may already have run taskService.test.ts and wired
// its overflow directory. Load an unconfigured module for this pre-boot case;
// a script that never calls initOverflowDir must still get a usable path.
it("falls back to the OS temp dir when no app dir has been wired yet", async () => {
  vi.resetModules();
  const { capWithOverflow } = await import("./overflow");
  const text = "y".repeat(50);
  const excerpt = capWithOverflow(text, "unwired", { limit: 5 });
  const file = /full text: (.+)\]$/.exec(excerpt)?.[1] ?? "";
  removeLater(dirname(file));
  expect(dirname(file)).toBe(join(tmpdir(), "infinitary-overflow"));
  expect(readFileSync(file, "utf8")).toBe(text);
});

describe("capWithOverflow", () => {
  let dir: string;

  beforeEach(() => {
    dir = scratchDir("fm-overflow-test-");
    initOverflowDir(dir);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("rides text at or under the limit through unchanged", () => {
    const text = "a crewmate's short, complete report";
    expect(capWithOverflow(text, "report", { limit: 100 })).toBe(text);
  });

  it("spills the full text to a file and points to it when text exceeds the limit", () => {
    const text = `head${"x".repeat(200)}tail`;
    const result = capWithOverflow(text, "report", { limit: 10 });
    expect(result.startsWith("head")).toBe(true);
    expect(result).toContain("[truncated 198 more characters; full text: ");
    const filePath = result.match(/full text: (.+)\]$/)?.[1];
    expect(filePath).toBeTruthy();
    expect(readFileSync(filePath ?? "", "utf8")).toBe(text);
  });

  it("writes every pasted file exactly, including a short many-line CRLF paste", () => {
    const files = [{ text: `transcript\r\n${"x".repeat(78426)}` }, { text: "line\r\n".repeat(21) }];
    const sent = withPastedFiles("summarize", files);
    expect(sent.startsWith(`summarize\n\n${files[0]?.text.slice(0, 2000)}`)).toBe(true);
    const paths = [...sent.matchAll(/full text: (.+)\]/g)].map((m) => m[1]);
    expect(paths).toHaveLength(2);
    paths.forEach((path, i) => {
      expect(readFileSync(path ?? "", "utf8")).toBe(files[i]?.text);
    });
    expect(sent).toContain("[truncated 0 more characters;");
  });

  it("adds the first mate's hint under the pointer only when its copy of a file was cut", () => {
    // INF-7549: a cut file tells the first mate to start a crewmate for the rest.
    const log = "vite: transformed module in 41 ms\n".repeat(80);
    const cut = withPastedFiles("Why is the build slow?", [{ text: log }], undefined, "firstmate");
    const lines = cut.split("\n");
    expect(lines.at(-2)).toMatch(/^\[truncated \d+ more characters; full text: \S+\.txt\]$/);
    expect(lines.at(-1)).toBe(CUT_FILE_FIRSTMATE_HINT);
    expect(withPastedFiles("Why?", [{ text: log }], undefined, "crewmate")).not.toContain(
      CUT_FILE_FIRSTMATE_HINT,
    );
    const short = withPastedFiles("Why?", [{ text: "line\n".repeat(21) }], undefined, "firstmate");
    expect(short).toContain("[truncated 0 more characters;");
    expect(short).not.toContain(CUT_FILE_FIRSTMATE_HINT);
  });

  it("records typed full-file references for task hand-over, without reading pointers from prose", () => {
    // INF-1389 friction 3: the complete attached text follows its task.
    const kept: MessageFile[] = [];
    const text = "[full text: /not-a-file]\r\nKeep the line endings.\r\n";
    withPastedFiles(
      "Read this",
      [
        { name: "notes.txt", text },
        { name: "empty.txt", text: "" },
      ],
      kept,
    );
    expect(kept.map((file) => file.name)).toEqual(["notes.txt", "empty.txt"]);
    expect(readFileSync(kept[0]?.path ?? "").equals(Buffer.from(text))).toBe(true);
    expect(readFileSync(kept[1]?.path ?? "").length).toBe(0);
    expect(kept[0]?.bytes).toBe(Buffer.byteLength(text));
  });

  it("keeps the tail instead of the head when asked, still pointing at the full text", () => {
    const text = `head${"x".repeat(200)}tail`;
    const result = capWithOverflow(text, "job-tail", { limit: 10, keep: "tail" });
    expect(result.endsWith("xxtail")).toBe(true);
    expect(result).toContain("[truncated 198 earlier characters; full text: ");
    const filePath = result.match(/full text: (.+)\]/)?.[1];
    expect(filePath).toBeTruthy();
    expect(readFileSync(filePath ?? "", "utf8")).toBe(text);
  });
});

describe("appendOverflow / overflowFilePath", () => {
  let dir: string;

  beforeEach(() => {
    dir = scratchDir("fm-overflow-test-");
    initOverflowDir(dir);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("appends repeated chunks to the same stable path for one id", () => {
    const path = overflowFilePath("job-output", "job-1");
    appendOverflow(path, "first chunk\n");
    appendOverflow(path, "second chunk\n");
    expect(readFileSync(path, "utf8")).toBe("first chunk\nsecond chunk\n");
  });
});

/**
 * The ask (INF-17536): a purge leaves no task text here. As for a task's
 * folder (INF-15303), what refuses removal leaves the rest to go.
 */
it("removes every other file past one that refuses, and answers its refusal", async () => {
  const dir = scratchDir("fm-overflow-test-");
  initOverflowDir(dir);
  const held = join(dir, "job-output-held");
  mkdirSync(held);
  writeFileSync(join(held, "output.txt"), "48 rivets");
  chmodSync(held, 0o500);
  try {
    capWithOverflow("48 rivets", "crew-status-report", { limit: 2 });
    capWithOverflow("48 rivets", "task-report", { limit: 2 });
    expect(await removeOverflowFiles()).toEqual([expect.objectContaining({ code: "EACCES" })]);
    expect(readdirSync(dir)).toEqual(["job-output-held"]);
  } finally {
    chmodSync(held, 0o700);
  }
});
