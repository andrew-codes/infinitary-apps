import { appendFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TaskTimeSpan } from "@shared/taskTime";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { SessionFollower } from "../storage/sessionReader";
import { SessionTurnsReader } from "../storage/sessionTurns";
import type { TaskRecord } from "../storage/taskRecords";
import type { FollowedSession } from "./crewTranscript";
import { CrewTurnSpans } from "./crewTurnSpans";

/**
 * INF-17246 reads a crewmate's turns ahead, in the record process and a step
 * at a time, where the record's Timeline tab reads the same session whole on
 * the main thread, and both answer where a task's time went. The rule,
 * checked over seeded random sessions of both backends:
 *
 * However a session is read - whole, or in steps of any size while it grows,
 * is torn mid-line or is written again - its turns are the same: each runs
 * from a message the crewmate was sent to the last line of the conversation
 * before the next one (docs/task-record.md, "Where a task's time went").
 *
 * The expected turns are kept by the script that writes each session, from
 * what it wrote, and never by a reader.
 */

const SEED = 17246;
const CASES = 240;
const T0 = Date.parse("2026-11-02T17:00:00.000Z");

type Line = Record<string, unknown>;
/** What a scripted session holds after each line: its text so far and its turns. */
type Script = { lines: string[]; turnsAfter: TaskTimeSpan[][] };

/** A crewmate's session as its backend writes one, with the turns its lines make. */
function script(next: () => number): Script {
  const claude = next() < 0.6;
  const lines: string[] = [];
  const turnsAfter: TaskTimeSpan[][] = [];
  const turns: TaskTimeSpan[] = [];
  let seconds = 0;
  /** The newest time a line of the conversation gave, from the session's start on. */
  let clock = 0;
  let ids = 0;
  let message = "";
  const write = (line: Line) => {
    lines.push(`${JSON.stringify(line)}\n`);
    // A turn whose start nothing has given a time yet is no turn to answer.
    turnsAfter.push(
      turns
        .filter((turn) => turn.from > 0)
        .map((turn) => ({ ...turn }))
        .sort((a, b) => a.from - b.from),
    );
  };
  const words = () => "Reading the harbour survey – ночь 港 ".repeat(1 + Math.floor(next() * 12));
  /** The next line's time, a minute or less on; a parallel tool's line may land a little before. */
  const tick = () => {
    seconds += next() * 60 - (next() < 0.1 ? 5 : 0);
    return T0 + Math.max(1, Math.floor(seconds)) * 1000;
  };
  /** The first time a session gives is its start, which its earlier lines take. */
  const seen = (at: number) => {
    if (!clock) for (const turn of turns) Object.assign(turn, { from: at, to: at });
    clock = Math.max(clock, at);
  };
  const starts = (at: number) => {
    seen(at);
    turns.push({ from: at, to: at });
  };
  const reaches = (at: number) => {
    seen(at);
    const open = turns.at(-1);
    if (open) open.to = Math.max(open.to, at);
  };
  const stamp = (at: number) => {
    if (!clock) seen(at);
    return { timestamp: new Date(at).toISOString() };
  };
  const base = (at: number) => ({ uuid: `u${++ids}`, sessionId: "harbour", ...stamp(at) });
  const text = (value: string) => [{ type: "text", text: value }];

  const pi: Record<string, () => void> = {
    sent: () => {
      const at = tick();
      starts(at);
      write({ type: "message", ...stamp(at), message: { role: "user", content: text(words()) } });
    },
    said: () => {
      const at = tick();
      reaches(at);
      write({
        type: "message",
        ...stamp(at),
        message: { role: "assistant", content: text(words()) },
      });
    },
    answered: () => {
      const at = tick();
      reaches(at);
      write({
        type: "message",
        ...stamp(at),
        message: { role: "toolResult", content: text("ok") },
      });
    },
    compacted: () => {
      const at = tick();
      reaches(at);
      write({ type: "compaction", ...stamp(at), summary: words() });
    },
    // A line with no time of its own takes the newest time before it.
    timeless: () => {
      reaches(clock);
      write({ type: "message", message: { role: "assistant", content: text(words()) } });
    },
    timelessSent: () => {
      starts(clock);
      write({ type: "message", message: { role: "user", content: text(words()) } });
    },
    // Not the conversation, so no turn reaches it.
    set: () => {
      const at = tick();
      clock = Math.max(clock, at);
      write({ type: "model_change", ...stamp(at), modelId: "gpt-5.6" });
    },
  };
  const client: Record<string, () => void> = {
    sent: () => {
      const at = tick();
      starts(at);
      write({ type: "user", ...base(at), message: { role: "user", content: words() } });
    },
    steered: () => {
      const at = tick();
      starts(at);
      write({
        type: "attachment",
        ...base(at),
        attachment: { type: "queued_command", prompt: words(), source_uuid: `s${ids}` },
      });
    },
    said: () => {
      const at = tick();
      message = `m${++ids}`;
      reaches(at);
      write({
        type: "assistant",
        ...base(at),
        message: { id: message, role: "assistant", content: text(words()) },
      });
    },
    // The client writes a line per content block: a message counts once, at its first line.
    saidMore: () => {
      if (!message) return;
      write({
        type: "assistant",
        ...base(tick()),
        message: {
          id: message,
          role: "assistant",
          content: [{ type: "tool_use", id: `c${ids}`, name: "Bash", input: { command: words() } }],
        },
      });
    },
    timeless: () => {
      message = `m${++ids}`;
      reaches(clock);
      write({
        type: "assistant",
        uuid: `u${ids}`,
        sessionId: "harbour",
        message: { id: message, role: "assistant", content: text(words()) },
      });
    },
    timelessSent: () => {
      starts(clock);
      write({
        type: "user",
        uuid: `u${++ids}`,
        sessionId: "harbour",
        message: { role: "user", content: words() },
      });
    },
    answered: () => {
      const at = tick();
      reaches(at);
      write({
        type: "user",
        ...base(at),
        message: {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "c", content: "ok" }],
        },
      });
    },
    interrupted: () => {
      const at = tick();
      reaches(at);
      write({
        type: "user",
        ...base(at),
        message: { role: "user", content: text("[Request interrupted by user for tool use]") },
      });
    },
    compacted: () => {
      const at = tick();
      reaches(at);
      write({
        type: "user",
        ...base(at),
        isCompactSummary: true,
        message: { role: "user", content: words() },
      });
    },
    // The client's own lines are not the conversation.
    aside: () =>
      write({
        type: "user",
        ...base(tick()),
        [pickFrom(next, ["isSidechain", "isMeta"])]: true,
        message: { role: "user", content: words() },
      }),
    queued: () => write({ type: "queue-operation", ...base(tick()), operation: "enqueue" }),
  };

  const acts = claude ? client : pi;
  // Pi's header has the session's start, and the client's first line none.
  if (claude) write({ type: "session-owner", sessionId: "harbour" });
  else write({ type: "session", version: 3, id: "harbour", ...stamp(T0), cwd: "/work/harbour" });
  for (let left = Math.floor(next() * 60); left > 0; left--) pickFrom(next, Object.values(acts))();
  return { lines, turnsAfter };
}

const task = { id: "harbour" } as TaskRecord;

describe("a crewmate's turns however its session is read", () => {
  it(`answers the turns a session holds, whole or in steps as it grows, over ${CASES} sessions from seed ${SEED}`, async () => {
    const next = seededRandom(SEED);
    const dir = scratchDir("infinitary-crew-turns-steps-");
    let steps = 0;
    let compared = 0;
    for (let index = 0; index < CASES; index++) {
      const path = join(dir, `harbour-${index}.jsonl`);
      let session = script(next);
      const stepBytes = pickFrom(next, [100, 1_000, 5_000, 1_000_000]);
      const reader = new SessionTurnsReader(stepBytes);
      const follower = new SessionFollower(path);
      const followed: FollowedSession = {
        path,
        read: () => follower.read(),
        readAhead: async () => {
          await follower.readAhead();
          return follower.read();
        },
      };
      const turns = new CrewTurnSpans(
        () => [followed],
        async (at) => {
          steps += 1;
          return reader.read(at);
        },
      );
      const here = new CrewTurnSpans(() => [followed]);
      let written = 0;
      writeFileSync(path, "");
      while (written < session.lines.length) {
        // Some whole lines, then part of the next one, as a write in progress leaves it.
        const upTo = Math.min(session.lines.length, written + 1 + Math.floor(next() * 25));
        const whole = Buffer.from(session.lines.slice(written, upTo).join(""));
        const torn = Buffer.from(session.lines[upTo] ?? "");
        const cut = Math.floor(next() * torn.length);
        appendFileSync(path, whole);
        if (cut > 0) appendFileSync(path, torn.subarray(0, cut));
        const expected = session.turnsAfter[upTo - 1];
        const about = `case ${index}, ${stepBytes} byte steps, ${upTo} of ${session.lines.length} lines`;
        expect(await turns.ahead(task), `${about}, ahead`).toEqual(expected);
        expect(here.of(task), `${about}, whole`).toEqual(expected);
        expect(await here.ahead(task), `${about}, ahead with no record process`).toEqual(expected);
        compared += 1;
        if (cut > 0) appendFileSync(path, torn.subarray(cut));
        written = cut > 0 ? upTo + 1 : upTo;
        if (next() < 0.05) {
          // The file is written again whole, as another session of the same name.
          session = script(next);
          written = 0;
          writeFileSync(`${path}.new`, "");
          renameSync(`${path}.new`, path);
        }
      }
    }
    // The cases reach what the rule is about: many looks, most of them in several steps.
    expect(compared).toBeGreaterThan(CASES);
    expect(steps).toBeGreaterThan(compared * 3);
  });
});
