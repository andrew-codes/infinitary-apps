/**
 * Issue #1141: one cut line in a conversation's record stopped the watch for
 * repeated calls in that conversation and, after a restart, in the task's
 * others, and logged the same error on every scan. The rules
 * (docs/tool-repetition.md, "A stuck conversation"): every conversation that
 * can be read has its completions handed on, once each and in order,
 * whichever of the task's others are stuck; one that can be read again is
 * caught up without a restart; and each stuck place is logged once while it
 * lasts, without the conversation's words.
 *
 * A bounded check on the real follower, journal and database thread: every
 * mix of up to `BOUND` conversations, each healthy or stuck in one of the
 * ways `STATES` names, met by one follower as the task moves from
 * conversation to conversation, and by a new follower after a restart.
 */
import { appendFileSync } from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fakeSession } from "../../../tests/helpers/fakeSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { sqliteThread } from "../storage/sqliteThread";
import { followCompletions } from "./followCompletions";

const BOUND = 3;
const STATES = ["healthy", "cut line", "read refused", "write refused", "hand-on refused"] as const;
type State = (typeof STATES)[number];

function* mixes(prefix: State[] = []): Generator<State[]> {
  if (prefix.length) yield prefix;
  if (prefix.length === BOUND) return;
  for (const state of STATES) yield* mixes([...prefix, state]);
}

const SAID = "The harbor invoice is 4,210 crowns";

/** A failed Read the Claude client wrote, its call and its result. */
const read = (callId: string) =>
  [
    {
      type: "assistant",
      uuid: `a-${callId}`,
      timestamp: "2026-11-02T17:14:00.000Z",
      message: {
        role: "assistant",
        content: [
          { type: "tool_use", id: callId, name: "Read", input: { file_path: "src/hatch.tsx" } },
        ],
      },
    },
    {
      type: "user",
      uuid: `r-${callId}`,
      timestamp: "2026-11-02T17:14:00.500Z",
      message: {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: callId, content: "No such file", is_error: true },
        ],
      },
    },
  ]
    .map((entry) => `${JSON.stringify(entry)}\n`)
    .join("");

/** A line a full disk cut short, with the next line written onto its end. */
const CUT = `{"type":"user","uuid":"cut","message":{"role":"user","content":${SAID}{"type":"user"}\n`;

const toolEnd = {
  type: "tool_end",
  taskId: "task",
  callId: "toolu_live",
  toolName: "Read",
  isError: false,
} as const;

describe("a task's conversations beside a stuck one", () => {
  it("reads every one that can be read, catches up one freed later, and logs each stuck place once", async () => {
    const thread = sqliteThread();
    const realRead = thread.read.bind(thread);
    const realWrite = thread.write.bind(thread);
    let refused = new Map<string, State>();
    const reads = vi.spyOn(thread, "read").mockImplementation(async (path, from, max) => {
      if (refused.get(basename(path)) === "read refused") throw new Error("EIO: i/o error, read");
      return realRead(path, from, max);
    });
    const writes = vi.spyOn(thread, "write").mockImplementation(async (handle, statements) => {
      // Another conversation's write also deletes what this one handed on
      // earlier; only a write of this one's own rows is refused.
      const full = statements.some(
        ([sql, ...values]) =>
          !sql.startsWith("DELETE FROM outbox") &&
          values.some((value) => refused.get(String(value)) === "write refused"),
      );
      if (full) throw new Error("database or disk is full");
      return realWrite(handle, statements);
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    let checked = 0;
    try {
      for (const restart of [false, true])
        for (const mix of mixes()) {
          const named = `${mix.join(", ")}${restart ? ", after a restart" : ""}`;
          const dir = scratchDir("infinitary-follow-stuck-");
          const streams = mix.map((_, index) => `conversation-${index}.jsonl`);
          let current = streams[0] as string;
          const handed: string[] = [];
          const follow = async () => {
            const session = fakeSession();
            session.recordPath = () => join(dir, current);
            const following = await followCompletions(
              session,
              (event) => {
                if (event.type !== "tool_observation" || event.fact.kind !== "completed") return;
                if (refused.get(event.stream) === "hand-on refused")
                  throw new Error("the owner's record is closed");
                handed.push(event.fact.callId);
              },
              Date.now,
              true,
              join(dir, "completions.sqlite"),
            );
            return {
              pass: async () => {
                session.emit(toolEnd);
                await following.caughtUp();
              },
              stop: following,
            };
          };
          refused = new Map();
          logged.mockClear();
          appendFileSync(join(dir, current), "");
          let follower = await follow();
          await follower.pass();
          for (const [index, stream] of streams.entries()) {
            current = stream;
            appendFileSync(join(dir, stream), read(`before-${index}`));
            await follower.pass();
          }
          expect(handed, named).toEqual(mix.map((_, index) => `before-${index}`));
          expect(logged, named).not.toHaveBeenCalled();
          if (restart) await follower.stop();

          handed.length = 0;
          for (const [index, state] of mix.entries()) {
            const stream = streams[index] as string;
            refused.set(stream, state);
            if (state === "cut line") appendFileSync(join(dir, stream), CUT);
            appendFileSync(join(dir, stream), read(`during-${index}`));
          }
          if (restart) follower = await follow();
          // Without a restart, the task comes back to each conversation in turn.
          for (const stream of restart ? [current] : streams) {
            current = stream;
            for (let scan = 0; scan < 3; scan++) await follower.pass();
          }
          // One stuck stays stuck while its record grows.
          for (const [index, stream] of streams.entries())
            appendFileSync(join(dir, stream), read(`later-${index}`));
          for (const stream of restart ? [current] : streams) {
            current = stream;
            for (let scan = 0; scan < 3; scan++) await follower.pass();
          }
          const from = (index: number) => handed.filter((call) => call.endsWith(`-${index}`));
          const last = mix.length - 1;
          for (const [index, state] of mix.entries()) {
            // Only the conversation a restarted task is in grows; an earlier
            // one's later lines are what its next restart recovers.
            const grows = !restart || index === last;
            expect(from(index), `conversation ${index} of ${named}`).toEqual(
              state !== "healthy"
                ? []
                : grows
                  ? [`during-${index}`, `later-${index}`]
                  : [`during-${index}`],
            );
          }
          const lines = logged.mock.calls.map((call) => call.join(" "));
          for (const [index, state] of mix.entries())
            expect(
              lines.filter((line) => line.includes(streams[index] as string)),
              `log lines for conversation ${index} of ${named}`,
            ).toHaveLength(state === "healthy" ? 0 : 1);
          expect(lines, named).toHaveLength(mix.filter((state) => state !== "healthy").length);
          expect(lines.join("\n"), named).not.toMatch(/harbor|invoice|crowns/);

          // The disk has room again, and the owner takes facts again.
          refused = new Map();
          await follower.pass();
          for (const [index, state] of mix.entries())
            if (state !== "healthy")
              expect(from(index), `conversation ${index} of ${named}, freed`).toEqual(
                state === "cut line" ? [] : [`during-${index}`, `later-${index}`],
              );
          await follower.stop();
          checked += 1;
        }
    } finally {
      reads.mockRestore();
      writes.mockRestore();
      logged.mockRestore();
    }
    expect(checked).toBe(2 * (5 + 5 ** 2 + 5 ** 3));
  }, 60_000);
});
