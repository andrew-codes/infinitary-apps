import { mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fencedAnswer } from "@shared/outsideData";
import { outsideDataDeletedNote } from "@shared/savedOutsideData";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { encodeClaudeProjectDir, locateClaudeTranscriptAsync } from "../claude/claudeTranscript";
import { ClaudeFiles, dueAmong, dueRule, rewrite } from "./outsideDataFiles";

const SESSION = "b0cd136b-1ae0-4fc3-b4e1-3c8a17807411";

// docs/task-retention.md, "Words from outside": words from outside go from
// Claude's own files too. Each Claude account keeps its sessions in a folder
// of its own, and a conversation moved between accounts leaves a copy in
// each (docs/claude-client.md), so every copy must be found.
describe("the Claude client's files of a session", () => {
  function world() {
    const home = scratchDir("fm-claude-files-");
    const cwd = join(home, "worktrees", "task-1");
    const place = (folder: string) => {
      const dir = join(home, folder, "projects", encodeClaudeProjectDir(cwd));
      mkdirSync(join(dir, SESSION, "tool-results"), { recursive: true });
      writeFileSync(join(dir, `${SESSION}.jsonl`), "{}\n");
      writeFileSync(join(dir, SESSION, "tool-results", "toolu_01.txt"), "spilled output");
      return dir;
    };
    const moved = place(".claude-infinitary-one");
    const kept = place(".claude-infinitary-two");
    const folders = [".claude", ".claude-infinitary-one", ".claude-infinitary-two"].map((name) =>
      join(home, name),
    );
    const expected = [moved, kept].flatMap((dir) => [
      join(dir, `${SESSION}.jsonl`),
      join(dir, SESSION, "tool-results", "toolu_01.txt"),
    ]);
    return { folders, expected };
  }

  it("finds the transcript and its outputs in every account's folder, for one conversation", async () => {
    const { folders, expected } = world();
    expect((await ClaudeFiles.list(folders)).filesOf(SESSION).sort()).toEqual(expected.sort());
  });

  // INF-14728: a pass lists each login folder once rather than searching it
  // for each session, and it removes saved words on time, so the listing
  // must find every copy the search for one session finds. Every layout of
  // two sessions over two login folders' two project folders (the
  // conversation's own and another task's), each copy there or not, beside a
  // login folder with no projects at all.
  it("finds every copy the search for one session finds, in every layout of two login folders", async () => {
    const sessions = [SESSION, "4f6e2a10-93c1-4d7b-a0de-5b3f0c9e1a22"];
    const root = scratchDir("fm-claude-layouts-");
    for (let layout = 0; layout < 2 ** 8; layout += 1) {
      const home = join(root, String(layout));
      const cwd = join(home, "worktrees", "task-1");
      const projectsOf = (login: number) => join(home, `.claude-infinitary-${login}`, "projects");
      const projectDirs = [
        encodeClaudeProjectDir(cwd),
        encodeClaudeProjectDir(join(home, "worktrees", "task-2")),
      ];
      const placed = new Map<string, string[]>(sessions.map((id) => [id, []]));
      for (let slot = 0; slot < 8; slot += 1) {
        if (!(layout & (1 << slot))) continue;
        const id = sessions[slot % 2] ?? "";
        const dir = join(projectsOf(slot >> 2), projectDirs[(slot >> 1) % 2] ?? "");
        mkdirSync(join(dir, id, "subagents"), { recursive: true });
        writeFileSync(join(dir, `${id}.jsonl`), "{}\n");
        writeFileSync(join(dir, id, "subagents", "agent-a1.jsonl"), "{}\n");
        placed
          .get(id)
          ?.push(join(dir, `${id}.jsonl`), join(dir, id, "subagents", "agent-a1.jsonl"));
      }
      const folders = [
        join(home, ".claude"),
        join(home, ".claude-infinitary-0"),
        join(home, ".claude-infinitary-1"),
      ];
      const listed = await ClaudeFiles.list(folders);
      for (const id of sessions) {
        const found = listed.filesOf(id);
        expect(found.sort(), `layout ${layout}, ${id}`).toEqual(placed.get(id)?.sort());
        for (const configDir of folders) {
          const searched = await locateClaudeTranscriptAsync({ configDir, cwd, sessionId: id });
          if (searched) expect(found, `layout ${layout}, ${id}`).toContain(searched);
        }
      }
    }
  });
});

// Each login folder a conversation left keeps a frozen copy of its
// transcript, and the live copy is the one written last (docs/claude-client.md,
// "Moving work between Claude accounts"), so a scrub must not date a frozen
// copy newer than the live one.
describe("replacing due words in a Claude transcript", () => {
  it("keeps the file's times, so a frozen copy stays older than the live one", async () => {
    const day = 24 * 60 * 60 * 1000;
    const read = Date.UTC(2026, 8, 20, 16, 5);
    const now = read + 31 * day;
    const note = outsideDataDeletedNote("Gmail and Calendar content");
    const answer = fencedAnswer("Invoice 2214 for the October shoot, from Lena", {
      label: "google-data",
      value: "6b1f0c9e2a4d7385",
      at: read,
    });
    const line = JSON.stringify({
      type: "user",
      message: {
        role: "user",
        content: [
          { tool_use_id: "toolu_01", type: "tool_result", content: answer, is_error: false },
        ],
      },
      uuid: "20a0d61d-9631-49d0-aff2-69f6f2579bd7",
      timestamp: new Date(read).toISOString(),
      sessionId: SESSION,
    });
    const frozen = join(scratchDir("fm-claude-frozen-"), `${SESSION}.jsonl`);
    writeFileSync(frozen, `${line}\n`);
    const writtenAt = new Date(read + day);
    utimesSync(frozen, writtenAt, writtenAt);

    const replaced = await rewrite(
      frozen,
      { due: (label, at) => label === "google-data" && at <= now - 30 * day, note: () => note },
      [],
    );

    expect(replaced).toBe(1);
    expect(readFileSync(frozen, "utf8")).not.toContain("Lena");
    expect(statSync(frozen).mtimeMs).toBe(writtenAt.getTime());
  });
});

// INF-17642: "a pass no longer lifts the app's memory by gigabytes". A file
// read whole is held outside the JavaScript heap until a full collection, so
// a pass over a first mate's conversations took all of their size at once.
describe("the memory a pass takes", () => {
  it("stays within a few megabytes over a conversation of 64 MB, read and written again", async () => {
    const read = Date.UTC(2026, 8, 20, 16, 5);
    const result = (id: string, text: string) =>
      JSON.stringify({
        type: "message",
        timestamp: new Date(read).toISOString(),
        message: { role: "toolResult", toolCallId: id, content: [{ type: "text", text }] },
      });
    const log = "a1b2c3d fix(board): keep the card order when a task closes; ".repeat(1_000);
    const turns = Array.from({ length: 1_100 }, (_, turn) => result(`call-${turn}`, log));
    const answer = fencedAnswer("Invoice 2214 for the October shoot, from Lena", {
      label: "google-data",
      value: "6b1f0c9e2a4d7385",
      at: read,
    });
    turns.splice(550, 0, result("call-mail", answer));
    const file = join(scratchDir("fm-long-record-"), "2026-09-20T16-05-00-000Z_01a09ddd.jsonl");
    writeFileSync(file, `${turns.join("\n")}\n`);
    expect(statSync(file).size).toBeGreaterThan(64_000_000);

    const outside = () => process.memoryUsage().external;
    const before = outside();
    let most = before;
    const sample = () => {
      most = Math.max(most, outside());
      next = setImmediate(sample);
    };
    let next = setImmediate(sample);
    const rule = {
      due: () => true,
      note: () => "[Google content deleted]",
      labels: ["google-data"],
    };
    const replaced = await rewrite(file, rule, []);
    clearImmediate(next);

    expect(replaced).toBe(1);
    expect(most - before).toBeLessThan(16_000_000);
  });
});

// docs/task-retention.md: a saved answer that names a file saved from outside
// takes the file with it. Anyone can write the words a pass looks for that
// name in, on the thread the whole app uses, so a run of slashes that a look
// back from each one takes tens of seconds over comes back within this
// cohort's time.
describe("the saved files that words from outside name", () => {
  it("are found in one pass, however long a run of slashes their sender wrote", async () => {
    const read = Date.UTC(2026, 8, 20, 16, 5);
    const plain = "0f3c9a51d27be846-invoice-2214.pdf";
    const windows = "7be8460f3c9a51d2-offers.csv";
    const answer = fencedAnswer(
      [
        "/".repeat(200_000),
        `/crewmates/task-1/temp/handover/${plain}`,
        `C:\\crewmates\\task-1\\temp\\handover\\${windows}`,
      ].join("\n"),
      { label: "google-data", value: "6b1f0c9e2a4d7385", at: read },
    );
    const file = join(scratchDir("fm-named-files-"), "2026-09-20T16-05-00-000Z_01a09ddd.jsonl");
    const message = { role: "toolResult", toolCallId: "call-1", content: answer };
    writeFileSync(file, `${JSON.stringify({ type: "message", message })}\n`);
    const rule = dueRule([
      { label: "google-data", until: read, note: outsideDataDeletedNote("Google content") },
    ]);

    const { due, named } = await dueAmong([file], rule, []);

    expect(due).toHaveLength(1);
    expect(named).toEqual([plain, windows]);
  });
});
