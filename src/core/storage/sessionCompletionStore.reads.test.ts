/**
 * The completion journal reads a crewmate's transcript on its database
 * thread, in reads of at most a set size, and splits the lines on the main
 * thread (docs/tool-repetition.md). The rule: the journal hands on the same
 * facts, once each and in order, and keeps each scan's checkpoint at the end
 * of the last whole line it read, wherever the transcript's appends and the
 * thread's reads split its bytes, and whichever of those reads fails.
 *
 * A bounded check on the real journal and its real database: a five-line
 * transcript lands in two appends cut at every byte, read in pieces of 1,
 * 2, 3, 64 bytes and whole; and its first three lines, cut at every byte
 * and read in pieces of 128 bytes, with each of their reads failing in turn. The transcript lives only in the stand-in thread's memory, so a
 * look at the disk anywhere but through the thread finds no transcript.
 */
import { join } from "node:path";
import type { ToolObservation } from "@shared/toolCompletion";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { SessionCompletionStore } from "./sessionCompletionStore";
import { type SqliteThread, sqliteThread } from "./sqliteThread";

const toolUse = (uuid: string, id: string, name: string, input: object) => ({
  type: "assistant",
  uuid,
  message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] },
});
const toolResult = (uuid: string, id: string, text: string, isError = false) => ({
  type: "user",
  uuid,
  message: {
    role: "user",
    content: [{ type: "tool_result", tool_use_id: id, content: text, is_error: isError }],
  },
});

/** Short lines, with characters of two and three bytes for a cut to fall inside. */
const LINES = [
  toolUse("a1", "t1", "Read", { file_path: "café.md" }),
  toolResult("r1", "t1", "日本 ok"),
  { type: "user", uuid: "g1", message: { role: "user", content: "Go on." } },
  toolUse("a2", "t2", "Bash", { command: "ls" }),
  toolResult("r2", "t2", "no such file", true),
].map((entry) => `${JSON.stringify(entry)}\n`);

/** The facts the lines hold, in order, worked out from them. */
const FACTS = [
  { sequence: 1, source: "r1", kind: "completed", callId: "t1", toolName: "Read", failed: false },
  { sequence: 2, source: "g1", kind: "guidance" },
  { sequence: 3, source: "r2", kind: "completed", callId: "t2", toolName: "Bash", failed: true },
];

type Transcript = { bytes: Buffer; facts: typeof FACTS; checkpointAt: (bytes: number) => number };

/** The first `count` lines, the facts they hold, and where a checkpoint may stand in them. */
function transcript(count: number, facts: number): Transcript {
  const lines = LINES.slice(0, count);
  // Where each whole line ends: a checkpoint is one of these, or 0.
  const ends = lines.map((_, index) => Buffer.byteLength(lines.slice(0, index + 1).join("")));
  return {
    bytes: Buffer.from(lines.join("")),
    facts: FACTS.slice(0, facts),
    checkpointAt: (bytes) => Math.max(0, ...ends.filter((end) => end <= bytes)),
  };
}

const ALL_LINES = transcript(5, 3);
/** A completion and a person's words: the failing reads run over these. */
const THREE_LINES = transcript(3, 2);

const WHOLE = Number.MAX_SAFE_INTEGER;

/**
 * The real database thread for the journal's own database, and a read of
 * transcripts held in memory, handing back at most `piece` bytes a read and
 * failing the reads `failing` names, counted from 0 per transcript.
 */
function standIn(piece: number, failing: (path: string, read: number) => boolean) {
  const real = sqliteThread();
  const files = new Map<string, { ino: number; bytes: Buffer }>();
  const reads = new Map<string, number>();
  const thread: SqliteThread = {
    open: (path, setup) => real.open(path, setup),
    all: (handle, sql, params) => real.all(handle, sql, params),
    through: (handle, sql, params) => real.through(handle, sql, params),
    write: (handle, statements) => real.write(handle, statements),
    close: (handle) => real.close(handle),
    read: async (path, from, max) => {
      const read = reads.get(path) ?? 0;
      reads.set(path, read + 1);
      if (failing(path, read)) throw new Error("the read failed");
      const file = files.get(path);
      if (!file) return undefined;
      const end = Math.min(file.bytes.length, from + Math.min(max, piece));
      return {
        ino: file.ino,
        size: file.bytes.length,
        bytes: new Uint8Array(file.bytes.subarray(Math.min(from, end), end)),
      };
    },
  };
  const append = (path: string, bytes: Buffer) => {
    const file = files.get(path) ?? { ino: files.size + 1, bytes: Buffer.alloc(0) };
    files.set(path, { ino: file.ino, bytes: Buffer.concat([file.bytes, bytes]) });
  };
  return { thread, append };
}

/**
 * One journal, and a transcript of its own for each cut: the first part
 * lands, a scan, the rest lands, a scan. A scan that fails is made again,
 * as the follower's next pass makes it. Answers each cut's problems.
 */
async function run(
  { bytes, facts: expected, checkpointAt }: Transcript,
  piece: number,
  cuts: readonly { cut: number; failing?: number }[],
) {
  const dir = scratchDir("infinitary-journal-reads-");
  const journal = join(dir, "completions.sqlite");
  const name = (index: number) => join(dir, `transcript-${index}.jsonl`);
  const failingAt = new Map(cuts.map(({ failing }, index) => [name(index), failing]));
  const { thread, append } = standIn(piece, (path, read) => failingAt.get(path) === read);
  const store = await SessionCompletionStore.open(journal, () => 0, thread);
  const database = new Database(journal, { readonly: true });
  const problems: string[] = [];
  try {
    for (const [index, { cut, failing }] of cuts.entries()) {
      const path = name(index);
      const named = `cut at byte ${cut}, read in pieces of ${piece === WHOLE ? "any size" : piece}${failing === undefined ? "" : `, read ${failing} failing`}`;
      const handedOn: ToolObservation[] = [];
      const deliver = (fact: ToolObservation) => {
        handedOn.push(fact);
      };
      let failed = 0;
      const again = async (work: () => Promise<void>) => {
        try {
          await work();
        } catch (error) {
          if (String(error) !== "Error: the read failed") throw error;
          failed += 1;
          await work();
        }
      };
      const scan = () => again(() => store.scan(path, deliver));
      // The first transcript is the follower's own, activated where it stood.
      if (index === 0) await again(() => store.activate(path, 0));
      const checkpoint = () =>
        (
          database
            .prepare("SELECT offset FROM cursors WHERE stream = ?")
            .get(`transcript-${index}.jsonl`) as { offset: number } | undefined
        )?.offset;
      append(path, bytes.subarray(0, cut));
      await scan();
      if (checkpoint() !== checkpointAt(cut))
        problems.push(
          `${named}: checkpoint ${checkpoint()} after the first part, not ${checkpointAt(cut)}`,
        );
      append(path, bytes.subarray(cut));
      await scan();
      if (checkpoint() !== bytes.length)
        problems.push(`${named}: checkpoint ${checkpoint()} at the end, not ${bytes.length}`);
      if (failing !== undefined && failed !== 1)
        problems.push(`${named}: read ${failing} never ran`);
      const facts = handedOn.map((fact) => ({
        sequence: fact.sequence,
        source: fact.source.slice(fact.stream.length + 1),
        kind: fact.fact.kind,
        ...(fact.fact.kind === "completed"
          ? { callId: fact.fact.callId, toolName: fact.fact.toolName, failed: fact.fact.failed }
          : {}),
      }));
      if (JSON.stringify(facts) !== JSON.stringify(expected))
        problems.push(`${named}: handed on ${JSON.stringify(facts)}`);
    }
  } finally {
    database.close();
    await store.close();
  }
  return problems;
}

/** Reads of this size: most parts of the three lines take two or three. */
const FAILING_PIECE = 128;

const everyCut = ({ bytes }: Transcript) =>
  Array.from({ length: bytes.length + 1 }, (_, cut) => ({ cut }));

describe("the completion journal's reads of a transcript", () => {
  it("hand on the same facts and checkpoints wherever appends and reads split its bytes", async () => {
    for (const piece of [1, 2, 3, 64, WHOLE])
      expect(await run(ALL_LINES, piece, everyCut(ALL_LINES))).toEqual([]);
  }, 120_000);

  it("hand on the same facts and checkpoints whichever read fails, and the next scan reads again", async () => {
    // A failure can fall after a scan read lines and before it kept them.
    const reads = (cut: number) =>
      // The look that activates the transcript, then each scan's reads.
      1 +
      Math.max(1, Math.ceil(cut / FAILING_PIECE)) +
      Math.max(1, Math.ceil((THREE_LINES.bytes.length - cut) / FAILING_PIECE));
    const cases = everyCut(THREE_LINES).flatMap(({ cut }) =>
      Array.from({ length: reads(cut) }, (_, failing) => ({ cut, failing })),
    );
    // Journals of a few dozen transcripts: a failed read makes the journal
    // read its database again, which grows with every transcript it follows.
    const problems: string[] = [];
    for (let at = 0; at < cases.length; at += 40)
      problems.push(...(await run(THREE_LINES, FAILING_PIECE, cases.slice(at, at + 40))));
    expect(problems).toEqual([]);
  }, 120_000);
});
