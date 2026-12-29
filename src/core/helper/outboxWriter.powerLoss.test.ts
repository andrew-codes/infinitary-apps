import * as fs from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { steppedOutbox } from "../../../tests/helpers/steppedOutbox";
import { type OutboxNews, type OutboxOrder, outboxWriterCore } from "./outboxWriter";
import { PlacedTasks } from "./placedTasks";

// Intent: INF-17462: after a power loss on a computer that runs work, the
// next run still finds every event the home may hold in the task's outbox or
// counted by its `state.json`, even once a trim took that event out, so it
// ends each turn once and never reuses a turn number.

/**
 * The disk as a power loss leaves it. A file's bytes last only once its own
 * sync ran; a name made, moved or replaced in the folder lasts only once the
 * folder's sync ran, and until then either the old name or the new one may
 * come back.
 */
function powerLossDisk(dir: string) {
  type Inode = { data: string; synced: string };
  const names = new Map<string, Inode>();
  let lasting = new Map<string, Inode>();
  const fds = new Map<number, Inode | "folder">();
  const make = (name: string, data: string): Inode => {
    const inode = { data, synced: "" };
    names.set(name, inode);
    return inode;
  };
  const fileAt = (fd: number): Inode => {
    const at = fds.get(fd);
    if (!at || at === "folder") throw new Error(`fd ${fd} is no file here`);
    return at;
  };
  /** A file on disk before the run starts: synced, and its name too. */
  const seed = (name: string, data: string) => {
    fs.writeFileSync(join(dir, name), data);
    make(name, data).synced = data;
    lasting = new Map(names);
  };
  const io = {
    ...fs,
    openSync: (path: fs.PathLike, flags: string, mode?: fs.Mode) => {
      const fd = fs.openSync(path, flags, mode);
      const name = basename(String(path));
      const found = names.get(name);
      if (String(path) === dir) fds.set(fd, "folder");
      else fds.set(fd, flags === "w" || !found ? make(name, "") : found);
      return fd;
    },
    writeFileSync: (
      target: fs.PathOrFileDescriptor,
      text: string,
      options?: fs.WriteFileOptions,
    ) => {
      fs.writeFileSync(target, text, options);
      if (typeof target === "number") fileAt(target).data += text;
      else make(basename(String(target)), text);
    },
    ftruncateSync: (fd: number, size?: number) => {
      fs.ftruncateSync(fd, size);
      const inode = fileAt(fd);
      inode.data = inode.data.slice(0, size);
    },
    fsyncSync: (fd: number) => {
      fs.fsyncSync(fd);
      const at = fds.get(fd);
      if (at === "folder") lasting = new Map(names);
      else if (at) at.synced = at.data;
    },
    renameSync: (from: fs.PathLike, to: fs.PathLike) => {
      fs.renameSync(from, to);
      const moved = names.get(basename(String(from)));
      if (moved) names.set(basename(String(to)), moved);
      names.delete(basename(String(from)));
    },
  } as unknown as typeof fs;
  /** Every way `name` may come back: missing, or a file it named with its synced or its newest bytes. */
  const after = (name: string): (string | null)[] => {
    const found = new Set<string | null>();
    for (const at of new Set([names.get(name), lasting.get(name)])) {
      if (at === undefined) found.add(null);
      else found.add(at.synced).add(at.data);
    }
    return [...found];
  };
  return { io, seed, after };
}

const line = (seq: number) =>
  `${JSON.stringify({ seq, at: 1_796_000_000_000 + seq, event: { type: "turn_ended", turn: seq } })}\n`;
const stateText = (seq: number) =>
  `${JSON.stringify({ turn: seq, seq, kept: seq, closed: false })}\n`;

const lines = (text: string | null) =>
  (text ?? "")
    .split("\n")
    .filter(Boolean)
    .map((each) => JSON.parse(each) as { seq?: number; state?: { seq: number } });
/**
 * The newest event number a run starts from, as `PlacedTasks.recovered`
 * reads it: the newer of `state.json`, none when unreadable, and the state
 * the outbox's rewrite carries.
 */
const counted = (state: string | null, outbox: string | null) => {
  let seq = 0;
  try {
    seq = (JSON.parse(state ?? "") as { seq: number }).seq;
  } catch {}
  for (const line of lines(outbox)) if (line.state) seq = Math.max(seq, line.state.seq);
  return seq;
};
const held = (text: string | null) => lines(text).flatMap((line) => (line.seq ? [line.seq] : []));

/**
 * Runs the orders on the writer, a power loss possible after any file
 * operation, and answers each event that was said synced but that some disk
 * a power loss leaves neither holds in the outbox nor counts in the state.
 */
function lostEvents(writes: readonly (readonly OutboxOrder[])[]): string[] {
  const dir = scratchDir("infinitary-outbox-power-");
  const file = join(dir, "outbox.jsonl");
  const to = join(dir, "state.json");
  const disk = powerLossDisk(dir);
  disk.seed("outbox.jsonl", "");
  disk.seed("state.json", stateText(0));
  let synced = 0;
  const lost = new Set<string>();
  const check = (when: string) => {
    for (const state of disk.after("state.json"))
      for (const outbox of disk.after("outbox.jsonl")) {
        const seqs = held(outbox);
        for (let seq = counted(state, outbox) + 1; seq <= synced; seq++)
          if (!seqs.includes(seq)) lost.add(`event ${seq} ${when}`);
      }
  };
  const io = new Proxy(disk.io, {
    get: (target, key: keyof typeof fs) => {
      const real = target[key];
      if (typeof real !== "function") return real;
      return (...args: unknown[]) => {
        const result = (real as (...each: unknown[]) => unknown)(...args);
        check(`after ${String(key)}`);
        return result;
      };
    },
  });
  const core = outboxWriterCore(io, (news: OutboxNews) => {
    if (news.kind === "synced") synced = Math.max(synced, news.through);
    if (news.kind === "failed") throw new Error(news.message);
  });
  for (const orders of writes) {
    for (const order of orders)
      core.receive(order.kind === "state" ? { ...order, file, to } : { ...order, file });
    while (core.next());
  }
  return [...lost];
}

const append = (id: number, from: number, through: number): OutboxOrder => ({
  kind: "append",
  id,
  file: "",
  lines: Array.from({ length: through - from + 1 }, (_, i) => line(from + i)).join(""),
  through,
});
const state = (id: number, seq: number): OutboxOrder => ({
  kind: "state",
  id,
  file: "",
  to: "",
  text: stateText(seq),
});
const trim = (id: number, kept: number, keepNewest: boolean): OutboxOrder => ({
  kind: "trim",
  id,
  file: "",
  kept,
  keepNewest,
});

describe("the outbox's writer across a power loss", () => {
  it("keeps every synced event in the outbox or a state when the state and the trim are written together", () => {
    expect(
      lostEvents([[append(1, 1, 3)], [state(2, 3), trim(3, 3, false)], [append(4, 4, 5)]]),
    ).toEqual([]);
  });

  it("keeps a trim's counted events when an earlier write's state and a later one's are not on disk", () => {
    expect(
      lostEvents([
        [append(1, 1, 3), state(2, 3)],
        [trim(3, 3, false)],
        [append(4, 4, 5), state(5, 5)],
      ]),
    ).toEqual([]);
  });

  it("keeps the newest line through a trim whatever state comes back", () => {
    expect(
      lostEvents([
        [append(1, 1, 3)],
        [state(2, 2), trim(3, 2, true)],
        [state(4, 3), trim(5, 3, true)],
      ]),
    ).toEqual([]);
  });

  it("starts the next run from the state a trim carried when state.json came back older or empty", () => {
    const dir = scratchDir("infinitary-outbox-power-read-");
    const folder = join(dir, "tasks", "task-power");
    fs.mkdirSync(folder, { recursive: true });
    const checkpoint = {
      turn: 2,
      seq: 5,
      kept: 5,
      closed: false,
      running: { turn: 2, orderId: "order:2" },
    };
    const ended = {
      seq: 6,
      at: 6,
      event: { type: "turn_ended", turn: 2, outcome: "done", undelivered: [] },
    };
    const started = { seq: 7, at: 7, event: { type: "turn_started", turn: 3, orderId: "order:3" } };
    fs.writeFileSync(
      join(folder, "outbox.jsonl"),
      [{ state: checkpoint }, ended, started].map((line) => `${JSON.stringify(line)}\n`).join(""),
    );
    const tasks = new PlacedTasks(dir, undefined, steppedOutbox().factory);
    for (const back of ["", `${JSON.stringify({ turn: 1, seq: 2, kept: 2, closed: false })}\n`]) {
      fs.writeFileSync(join(folder, "state.json"), back);
      const { state, outbox } = tasks.recovered("task-power");
      expect(state).toMatchObject({
        turn: 3,
        seq: 7,
        kept: 5,
        running: { turn: 3, orderId: "order:3" },
      });
      expect(outbox.map((record) => record.seq)).toEqual([6, 7]);
    }
    // A newer state.json is read over what the trim carried.
    const newer = { turn: 3, seq: 7, kept: 7, closed: false };
    fs.writeFileSync(join(folder, "state.json"), `${JSON.stringify(newer)}\n`);
    expect(tasks.recovered("task-power").state).toEqual(newer);
    // So is a later stay's, which numbers its events from the start again.
    fs.writeFileSync(
      join(folder, "outbox.jsonl"),
      `${JSON.stringify({ state: { ...checkpoint, stay: 1 } })}\n`,
    );
    const stay = { turn: 0, seq: 0, kept: 0, closed: false, stay: 2 };
    fs.writeFileSync(join(folder, "state.json"), `${JSON.stringify(stay)}\n`);
    expect(tasks.recovered("task-power").state).toEqual(stay);
  });
});
