/**
 * INF-14726: the completion journal's database moved to a thread of its
 * own, and a scan now keeps every line it read in one write there. The
 * rule, from docs/tool-repetition.md: a fact is handed on only once the
 * write that keeps it is done, in sequence order with no gap, and its row
 * is deleted only after it was handed on; after a crash or a failed write
 * at any point, the journal hands on again every kept fact not yet deleted,
 * unchanged, and every fact of the conversation is handed on.
 *
 * A bounded check on the real journal and its real database thread: a
 * crash or a failure at every one of a conversation's writes and hand-ons,
 * and every ordered pair of them.
 */
import { appendFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { ToolObservation } from "@shared/toolCompletion";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { SessionCompletionStore } from "./sessionCompletionStore";
import { type SqliteThread, sqliteThread } from "./sqliteThread";

const at = (second: number) => `2026-11-02T17:14:${String(second).padStart(2, "0")}.000Z`;
const toolUse = (
  uuid: string,
  second: number,
  calls: [id: string, name: string, input: object][],
) => ({
  type: "assistant",
  uuid,
  timestamp: at(second),
  message: {
    role: "assistant",
    content: calls.map(([id, name, input]) => ({ type: "tool_use", id, name, input })),
  },
});
const toolResults = (
  uuid: string,
  second: number,
  results: [id: string, text: string, isError?: boolean][],
) => ({
  type: "user",
  uuid,
  timestamp: at(second),
  message: {
    role: "user",
    content: results.map(([id, text, isError]) => ({
      type: "tool_result",
      tool_use_id: id,
      content: text,
      is_error: isError === true,
    })),
  },
});

/** A crewmate's conversation as the Claude client writes it, in the four pieces a turn lands in. */
const PIECES = [
  [
    toolUse("a1", 0, [["toolu_c1", "Read", { file_path: "src/footer.tsx" }]]),
    toolResults("r1", 1, [
      ["toolu_c1", "export function Footer() { return <footer>12 rivets</footer>; }"],
    ]),
  ],
  [
    {
      type: "user",
      uuid: "g1",
      timestamp: at(2),
      message: { role: "user", content: "Count the hatch rivets too." },
    },
    toolUse("a2", 3, [
      ["toolu_c2", "Bash", { command: "rg -c rivet src/hatch" }],
      ["toolu_c3", "Read", { file_path: "src/hatch.tsx" }],
    ]),
  ],
  [
    toolResults("r2", 4, [
      ["toolu_c2", "rg: src/hatch: No such file or directory", true],
      ["toolu_c3", "export function Hatch() { return <div>8 rivets</div>; }"],
    ]),
  ],
  [
    toolUse("a3", 5, [["toolu_c4", "Read", { file_path: "src/footer.tsx" }]]),
    toolResults("r3", 6, [
      ["toolu_c4", "export function Footer() { return <footer>12 rivets</footer>; }"],
    ]),
  ],
];

/** The facts the conversation holds, in order, worked out from its lines. */
const EXPECTED = [
  {
    sequence: 1,
    source: "r1",
    kind: "completed",
    callId: "toolu_c1",
    toolName: "Read",
    failed: false,
  },
  { sequence: 2, source: "g1", kind: "guidance" },
  {
    sequence: 3,
    source: "r2",
    kind: "completed",
    callId: "toolu_c2",
    toolName: "Bash",
    failed: true,
  },
  {
    sequence: 4,
    source: "r2",
    kind: "completed",
    callId: "toolu_c3",
    toolName: "Read",
    failed: false,
  },
  {
    sequence: 5,
    source: "r3",
    kind: "completed",
    callId: "toolu_c4",
    toolName: "Read",
    failed: false,
  },
];

type Fault =
  | { at: "write"; index: number; kept: boolean; crash: boolean }
  | { at: "hand-on"; index: number; crash: boolean };

class Faulted extends Error {
  constructor(readonly crash: boolean) {
    super(crash ? "the app stopped" : "the write or the hand-on failed");
  }
}

const named = (faults: readonly Fault[]) =>
  faults
    .map((fault) =>
      fault.at === "write"
        ? `write ${fault.index} ${fault.kept ? "kept" : "lost"}, ${fault.crash ? "crash" : "carry on"}`
        : `hand-on ${fault.index}, ${fault.crash ? "crash" : "carry on"}`,
    )
    .join(" then ") || "(none)";

/**
 * The conversation landing piece by piece, each piece followed by a scan as
 * the follower runs one; a crash reopens the journal as a restart does
 * (`followCompletions`). Answers every hand-on, and how many writes and
 * hand-ons the run made.
 */
async function run(faults: readonly Fault[]) {
  const dir = scratchDir("infinitary-journal-faults-");
  const path = join(dir, "5b0c7a52-3d4e-4f60-8a71-92b3c4d5e6f7.jsonl");
  const journal = join(dir, "completions.sqlite");
  writeFileSync(path, "");
  const real = sqliteThread();
  const opened = new Set<number>();
  let writes = 0;
  let handOns = 0;
  const thread: SqliteThread = {
    open: async (file, setup) => {
      const handle = await real.open(file, setup);
      opened.add(handle);
      return handle;
    },
    all: (handle, sql, params) => real.all(handle, sql, params),
    through: (handle, sql, params) => real.through(handle, sql, params),
    write: async (handle, statements) => {
      const index = writes++;
      const fault = faults.find((one) => one.at === "write" && one.index === index);
      if (fault?.at !== "write") return real.write(handle, statements);
      if (fault.kept) await real.write(handle, statements);
      throw new Faulted(fault.crash);
    },
    close: async (handle) => {
      opened.delete(handle);
      await real.close(handle);
    },
    read: (file, from, max) => real.read(file, from, max),
  };
  let opening: Database.Database | undefined;
  // Opened once the journal's own first open made the file.
  const reader = () => {
    opening ??= new Database(journal);
    return opening;
  };
  const handedOn: ToolObservation[] = [];
  const problems: string[] = [];
  const deliver = (fact: ToolObservation) => {
    // Kept before it is handed on: its row is in the database now.
    const row = reader()
      .prepare("SELECT fact FROM outbox WHERE stream = ? AND sequence = ?")
      .get(fact.stream, fact.sequence) as { fact: string } | undefined;
    if (row?.fact !== JSON.stringify(fact))
      problems.push(`fact ${fact.sequence} handed on before it was kept`);
    const index = handOns++;
    const fault = faults.find((one) => one.at === "hand-on" && one.index === index);
    if (fault) throw new Faulted(fault.crash);
    handedOn.push(fact);
  };
  const deletedOnlyAfterHandedOn = () => {
    const cursor = reader().prepare("SELECT sequence FROM cursors").get() as
      | { sequence: number }
      | undefined;
    const kept = new Set(
      (reader().prepare("SELECT sequence FROM outbox").all() as { sequence: number }[]).map(
        (row) => row.sequence,
      ),
    );
    for (let sequence = 1; sequence <= (cursor?.sequence ?? 0); sequence++)
      if (!kept.has(sequence) && !handedOn.some((fact) => fact.sequence === sequence))
        problems.push(`fact ${sequence} deleted before it was handed on`);
  };
  let store: SessionCompletionStore | undefined;
  const reopen = async () => {
    for (const handle of [...opened]) await thread.close(handle);
    store = await SessionCompletionStore.open(journal, () => 0, thread);
    await store.activate(path, 0);
    await store.recover(deliver, dir);
  };
  /** Runs a step; a crash restarts the journal, which may itself meet the next fault. */
  const step = async (work: () => Promise<void>) => {
    for (let tries = 0; tries <= faults.length; tries++) {
      try {
        await work();
        return;
      } catch (error) {
        if (!(error instanceof Faulted)) throw error;
        if (!error.crash) return;
        work = reopen;
      }
    }
    throw new Error("more crashes than faults");
  };
  await step(async () => {
    store = await SessionCompletionStore.open(journal, () => 0, thread);
    await store.activate(path, 0);
  });
  for (const piece of PIECES) {
    appendFileSync(path, piece.map((entry) => `${JSON.stringify(entry)}\n`).join(""));
    await step(async () => store?.scan(path, deliver));
    deletedOnlyAfterHandedOn();
  }
  // The follower's next scan, then a restart with nothing failing, finish what a fault left.
  await step(async () => store?.scan(path, deliver));
  await step(async () => store?.close());
  faults = [];
  await reopen();
  await store?.scan(path, deliver);
  await store?.close();
  deletedOnlyAfterHandedOn();
  const left = (reader().prepare("SELECT COUNT(*) AS n FROM outbox").get() as { n: number }).n;
  reader().close();
  return { stream: basename(path), handedOn, problems, left, writes, handOns };
}

function judged(outcome: Awaited<ReturnType<typeof run>>, faults: readonly Fault[]) {
  const name = named(faults);
  expect(outcome.problems, name).toEqual([]);
  const first = new Map<number, ToolObservation>();
  for (const fact of outcome.handedOn) {
    expect(fact.stream, name).toBe(outcome.stream);
    const earlier = first.get(fact.sequence);
    if (earlier) {
      // A fact handed on again is the same fact.
      expect(fact, name).toEqual(earlier);
      continue;
    }
    // In order, with no gap.
    expect(fact.sequence, name).toBe(first.size + 1);
    first.set(fact.sequence, fact);
  }
  expect(
    [...first.values()].map((fact) => ({
      sequence: fact.sequence,
      source: fact.source.slice(outcome.stream.length + 1),
      kind: fact.fact.kind,
      ...(fact.fact.kind === "completed"
        ? { callId: fact.fact.callId, toolName: fact.fact.toolName, failed: fact.fact.failed }
        : {}),
    })),
    name,
  ).toEqual(EXPECTED);
  expect(outcome.left, `rows left after ${name}`).toBe(0);
}

describe("the completion journal, whatever fails and wherever the app stops", () => {
  it("hands on every fact once kept, in order, and deletes it only after", async () => {
    const quiet = await run([]);
    judged(quiet, []);
    expect(quiet.handedOn).toHaveLength(EXPECTED.length);
    const points: Fault[] = [];
    for (let index = 0; index < quiet.writes; index++)
      for (const kept of [false, true])
        for (const crash of [false, true]) points.push({ at: "write", index, kept, crash });
    for (let index = 0; index < quiet.handOns; index++)
      for (const crash of [false, true]) points.push({ at: "hand-on", index, crash });
    let checked = 0;
    for (const fault of points) {
      judged(await run([fault]), [fault]);
      checked += 1;
    }
    for (const one of points)
      for (const other of points) {
        if (one.at === other.at && one.index >= other.index) continue;
        judged(await run([one, other]), [one, other]);
        checked += 1;
      }
    expect(checked).toBeGreaterThan(points.length);
    // About a thousand runs take a minute on an Apple silicon Mac; GitHub's
    // hosted Macs run the same work up to 2.4 times slower (docs/testing.md).
  }, 300_000);
});
