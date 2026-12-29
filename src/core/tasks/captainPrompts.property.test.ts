import { appendFileSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import type { TaskEvent } from "../storage/taskEventStore";
import type { TaskRecord } from "../storage/taskRecords";
import { CrewTranscripts, captainSentWords, heldTranscriptRecord } from "./crewTranscript";

/**
 * INF-17326: the merge question reads the captain's words from the prompts of
 * a task's sessions alone, so a conversation that grew costs its new lines.
 * The rule, checked over seeded random tasks of both backends:
 *
 * However the lines of a task's sessions arrive between reads, the captain's
 * words read from what was added equal those of the whole transcript, the
 * earliest lines it leaves out past its bound left out too.
 */

const SEED = 17326;
const CASES = 400;
const T0 = Date.parse("2026-12-01T17:00:00.000Z");

/** The transcript's bound, low enough here that generated tasks fall on both sides of it. */
const LINES_MAX = 24;

type Line = Record<string, unknown>;
type Next = () => number;

/** One session's lines as its client writes them, each prompt carrying a steer's words or the app's. */
function sessionLines(next: Next, name: string, from: number, words: string[]): Line[] {
  const claude = next() < 0.6;
  const untimed = next() < 0.3;
  const lines: Line[] = [];
  let clock = from;
  let count = 0;
  // A prompt is often stamped when it was queued, before the line ahead of it.
  const at = (back = false) => {
    clock += Math.floor(next() * 4) * 1000;
    return new Date(back ? clock - Math.floor(next() * 9) * 1000 : clock).toISOString();
  };
  const id = () => {
    count += 1;
    return `${name}-${count}`;
  };
  const line = (type: string, message: Line, extra: Line = {}, back = false): Line =>
    claude
      ? { type, sessionId: name, uuid: id(), timestamp: at(back), message, ...extra }
      : { type: "message", id: id(), timestamp: at(back), message };
  if (!claude) lines.push({ type: "session", version: 3, id: name, timestamp: at() });
  const prompt = () => {
    const text =
      next() < 0.6
        ? pickFrom(next, words)
        : pickFrom(next, ["[Request interrupted by user]", "Check 4 passed.", "Check 7 passed."]);
    if (claude && next() < 0.4)
      lines.push({
        type: "attachment",
        sessionId: name,
        uuid: id(),
        timestamp: at(true),
        attachment: {
          type: "queued_command",
          source_uuid: id(),
          prompt: text,
          ...(next() < 0.3 ? { commandMode: "task-notification" } : {}),
        },
      });
    else lines.push(line("user", { role: "user", content: text }, {}, true));
  };
  prompt();
  for (let turn = 2 + Math.floor(next() * 12); turn > 0; turn -= 1) {
    if (next() < 0.35) {
      prompt();
      continue;
    }
    if (next() < 0.1) {
      lines.push(
        claude
          ? line("user", { role: "user", content: "So far." }, { isCompactSummary: true })
          : { type: "compaction", id: id(), timestamp: at(), summary: "So far." },
      );
      continue;
    }
    const call = id();
    const thought = { type: "thinking", thinking: "The tide first." };
    const said = { type: "text", text: next() < 0.8 ? "Reading the survey." : " " };
    if (claude) {
      // One line per block of one message, its calls' results between them.
      const message = id();
      const block = (content: Line) =>
        lines.push(line("assistant", { id: message, role: "assistant", content: [content] }));
      if (next() < 0.5) block(thought);
      if (next() < 0.4) prompt();
      if (next() < 0.6) block(said);
      if (next() < 0.6) {
        block({ type: "tool_use", id: call, name: "Bash", input: { command: "ls" } });
        const content = [{ type: "tool_result", tool_use_id: call, content: "charts" }];
        lines.push(line("user", { role: "user", content }));
        if (next() < 0.4) block(said);
      }
      if (next() < 0.2)
        lines.push(line("user", { role: "user", content: "Aside." }, { isSidechain: true }));
    } else {
      const toolCall = { type: "toolCall", id: call, name: "bash", arguments: { command: "ls" } };
      const reply = line("", { role: "assistant", content: [thought, said, toolCall] });
      if (untimed && next() < 0.3) delete reply.timestamp;
      const content = [{ type: "text", text: "ok" }];
      lines.push(reply, line("", { role: "toolResult", toolCallId: call, content }));
    }
  }
  return lines;
}

const event = (id: number, at: number, fields: Partial<TaskEvent>): TaskEvent =>
  ({ id, taskId: "harbour", at, ref: null, feed: false, text: "", ...fields }) as TaskEvent;

/** Steers, some whose reads the record noted, some held for later, some never read, and stopped turns. */
function recordOf(next: Next, words: string[]): TaskEvent[] {
  const some = () => T0 + Math.floor(next() * 45) * 1000;
  return words.flatMap((text, index) => [
    event(index * 2 + 1, some(), {
      actor: next() < 0.75 ? "captain" : "firstmate",
      kind: "steered",
      text,
      data: {
        via: "crewmate-tab",
        outcome: next() < 0.3 ? "queued-next-turn" : "mid-turn",
        ...(next() < 0.5 ? { prompts: next() < 0.5 ? [] : ["*@elsewhere"] } : {}),
      },
    }),
    ...(next() < 0.3
      ? [
          event(index * 2 + 2, some(), {
            actor: "captain",
            kind: "interrupted",
            data: { effect: "aborted-turn" },
          }),
        ]
      : []),
  ]);
}

it(`reads the captain's words from new lines as from the whole transcript, over ${CASES} tasks from seed ${SEED}`, () => {
  const root = scratchDir("infinitary-captain-prompts-");
  const seen = { words: 0, fromPrompts: 0, cut: 0, rewritten: 0 };
  for (let index = 0; index < CASES; index += 1) {
    const next = seededRandom(SEED + index);
    const recordDirOf = (id: string) => join(root, `${index}`, id, "sessions");
    const dir = recordDirOf("harbour");
    mkdirSync(dir, { recursive: true });
    const task = { id: "harbour", worktreeDir: "/work/harbour" } as TaskRecord;
    const words = Array.from(
      { length: 2 + Math.floor(next() * 4) },
      (_, n) => `Sound berth ${n} again.`,
    );
    const record = recordOf(next, words);
    const files = Array.from({ length: 1 + Math.floor(next() * 3) }, (_, n) => {
      const from = T0 + n * Math.floor(next() * 30) * 1000;
      const lines = sessionLines(next, `s${n}`, from, words);
      const text = lines.map((entry) => `${JSON.stringify(entry)}\n`).join("");
      return { path: join(dir, `s${n}.jsonl`), text, written: 0 };
    });
    const followed = new CrewTranscripts({ recordDirOf, linesMax: LINES_MAX });
    const whole = vi.spyOn(followed, "of");
    let known = record;
    let closed = false;
    while (files.some((file) => file.written < file.text.length)) {
      for (const file of files) {
        // Any cut, a torn line included.
        const to = Math.min(file.text.length, file.written + Math.floor(next() * 900));
        if (to > file.written) appendFileSync(file.path, file.text.slice(file.written, to));
        file.written = to;
      }
      const again = files[0];
      if (again && again.written > 0 && next() < 0.08) {
        // Written again whole under another inode, as a scrub of outside data does.
        writeFileSync(`${again.path}.next`, again.text.slice(0, again.written));
        renameSync(`${again.path}.next`, again.path);
        seen.rewritten += 1;
      }
      // The record stands still between most reads, as while a crewmate only works.
      if (next() < 0.25) {
        known = record.slice(0, Math.floor(next() * (record.length + 1)));
        closed = next() < 0.2;
      }
      const transcript = new CrewTranscripts({ recordDirOf, linesMax: LINES_MAX }).of(
        task,
        known,
        closed,
      );
      const expected = captainSentWords(transcript.lines);
      whole.mockClear();
      expect(
        followed.captainSent(task, heldTranscriptRecord(known), closed),
        `case ${index}`,
      ).toEqual(expected);
      if (whole.mock.calls.length === 0) seen.fromPrompts += 1;
      if (transcript.earlier > 0) seen.cut += 1;
      expect(transcript.lines.length).toBeLessThanOrEqual(LINES_MAX);
      seen.words += expected.length;
    }
  }
  // The cases reach what the rule is about, on both sides of the bound.
  expect(seen.words).toBeGreaterThan(CASES);
  expect(seen.fromPrompts).toBeGreaterThan(CASES);
  expect(seen.cut).toBeGreaterThan(CASES / 4);
  expect(seen.rewritten).toBeGreaterThan(5);
});
