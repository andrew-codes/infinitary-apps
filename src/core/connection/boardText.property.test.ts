import { type TaskBoard, taskBoardSchema } from "@shared/tasks";
import { describe, expect, it, vi } from "vitest";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { DAY, taskProtocolFixture } from "../../../tests/helpers/taskProtocol";
import type { TaskEventActor } from "../storage/taskEventStore";
import type { TaskLinkType } from "../storage/taskLinkStore";
import { TaskGraphRefusal } from "../tasks/taskGraph";
import { atOnce } from "../turnParts";
import { boardText } from "./boardText";
import { answerPieces, resultParts } from "./heldAnswers";

/**
 * INF-17207 asks a read of the board to cost less while a burst of crewmates
 * starts, so the home keeps each row's text between reads (`boardText`). The
 * rule, checked over seeded random records of real writes:
 *
 * The frame that answers a read of the board is byte for byte the JSON of the
 * board the home holds at that read, whatever was written, added, closed or
 * removed since the last one, for a read of the whole board and for one
 * without its closed rows.
 *
 * That the board the home holds is the record's is `taskProtocol.cache.test.ts`'s.
 */

const SEED = 17207;
const CASES = Number(process.env.BOARD_TEXT_CASES ?? 40);
const WRITES_PER_CASE = 25;

const TITLES = [
  "Fix the export retry",
  'Say "ready" once the upload ends',
  "Trim the release checklist \u2014 r\u00e9sum\u00e9 first",
  "Announce the fix \u{1F30A} on the status page",
  "Measure the board's first paint\nand its second",
  "Move C:\\exports behind one queue",
];
const LINKS: TaskLinkType[] = ["blocks", "blocks", "discovered-from", "related"];
const ACTORS: TaskEventActor[] = ["crewmate", "firstmate", "captain", "host"];

function record(seed: number) {
  const next = seededRandom(seed);
  let busy = false;
  const f = taskProtocolFixture({
    workPosture: (task) =>
      task.status === "active" && busy
        ? { state: "active", reason: "turn" }
        : { state: "idle", reason: "captain" },
  });
  const { tasks, cards } = f;
  let made = 0;
  const ids = () => tasks.list().map((task) => task.id);
  const some = () => pickFrom(next, ids());
  const hasParts = (id: string) => tasks.list().some((task) => task.parentId === id);
  const create = () => {
    const parent = next() < 0.3 && made > 0 ? tasks.get(some()) : undefined;
    made += 1;
    tasks.create({
      id: `t${made}`,
      title: pickFrom(next, TITLES),
      prompt: "p",
      repoId: next() < 0.7 ? "r1" : null,
      ...(next() < 0.5 ? { status: "active" as const } : { startPolicy: "on-request" as const }),
      ...(parent && parent.status !== "dropped" ? { parentId: parent.id } : {}),
    });
  };
  /** One write, by name; a row or link the record refuses leaves it as it was. */
  const writes: Record<string, () => void> = {
    create,
    title: () =>
      void tasks.updateFields(some(), { title: pickFrom(next, TITLES) }, pickFrom(next, ACTORS)),
    progress: () => void tasks.noteProgress(some(), pickFrom(next, TITLES)),
    close: () => {
      const id = some();
      const task = tasks.get(id);
      if (task?.status !== "open" && task?.status !== "active") return;
      if (next() < 0.7) tasks.close(id, { status: "done", reason: "merged", actor: "host" });
      else tasks.close(id, { status: "dropped", reason: "cancelled", actor: "host" });
    },
    link: () => {
      try {
        tasks.graph.link(some(), some(), pickFrom(next, LINKS), "firstmate");
      } catch (refused) {
        if (!(refused instanceof TaskGraphRefusal)) throw refused;
      }
    },
    pin: () => void tasks.setPinned(some(), next() < 0.6, { actor: "captain" }),
    // The one task the app removes on its own: a start that failed before its crewmate ran.
    remove: () => {
      const failed = tasks.list().filter((task) => task.status === "active" && !hasParts(task.id));
      if (failed.length > 0) tasks.archive.discardFailedSpawn(pickFrom(next, failed).id);
    },
    card: () => {
      cards.push({
        id: `card-${cards.length}-${made}`,
        taskId: some(),
        author: "firstmate",
        priority: 1,
        title: pickFrom(next, TITLES),
        meta: "",
        body: "",
        actions: [{ id: "go", label: "Go", default: true }],
        status: "ready",
        createdAt: 1,
        ...(next() < 0.5 ? { minimized: true } : {}),
      });
      tasks.invalidatePresentation();
    },
    answered: () => {
      cards.splice(0, cards.length);
      tasks.invalidatePresentation();
    },
    posture: () => {
      busy = !busy;
      tasks.invalidatePresentation();
    },
    week: () => void f.tick(4 * DAY),
  };
  for (let n = 0; n < 6; n += 1) create();
  return { f, next, writes, ids };
}

/** The frame as JSON writes it whole. */
const wholeFrame = (id: number, value: TaskBoard) =>
  JSON.stringify({ t: "result", id, ok: true, value });

describe("formal verification: a read of the board carries the board the home holds", () => {
  it("answers byte for byte the board's own JSON, after every write", () => {
    const reached = new Map<string, number>();
    let reads = 0;
    for (let n = 0; n < CASES; n += 1) {
      const { f, next, writes, ids } = record(SEED + n);
      for (let step = 0; step < WRITES_PER_CASE; step += 1) {
        const name = ids().length === 0 ? "create" : pickFrom(next, Object.keys(writes));
        f.tick();
        writes[name]?.();
        // Some reads come after several writes, others after one.
        if (next() < 0.3) continue;
        const light = next() < 0.3;
        const read = light ? { closed: false } : undefined;
        const board = f.protocol.board(read);
        const where = `case ${SEED + n}, write ${step} (${name}), ${light ? "light" : "whole"}`;
        const pieces = atOnce(answerPieces("inf:tasks:board", board));
        const { text, wholeBytes } = atOnce(resultParts(reads, pieces, undefined));
        const whole = wholeFrame(reads, board);
        // Read first, so a difference names its row and field; then byte for byte.
        expect(JSON.parse(text), where).toEqual(JSON.parse(whole));
        expect(text, where).toBe(whole);
        expect(wholeBytes, where).toBe(Buffer.byteLength(text));
        reads += 1;
        reached.set(name, (reached.get(name) ?? 0) + 1);
      }
      f.protocol.dispose();
      f.db.close();
    }
    for (const name of Object.keys(record(SEED).writes))
      expect(reached.get(name) ?? 0, name).toBeGreaterThan(0);
    console.info(
      JSON.stringify({ seed: SEED, cases: CASES, reads, after: Object.fromEntries(reached) }),
    );
  }, 60_000);
});

// INF-17207: a board the captain's size was written whole at every read of it.
describe("a board read again", () => {
  it("writes again only the row a change reached", () => {
    const f = taskProtocolFixture();
    for (let n = 0; n < 200; n += 1)
      f.tasks.create({
        id: `t${n}`,
        title: `${pickFrom(seededRandom(n), TITLES)}, part ${n}`,
        prompt: "p",
        repoId: "r1",
      });
    const first = boardText(f.protocol.board()) ?? "";
    f.tick();
    f.tasks.updateFields("t7", { title: "Fix the export's second retry" }, "firstmate");
    const board = f.protocol.board();

    const write = vi.spyOn(JSON, "stringify");
    const again = boardText(board) ?? "";
    const written = write.mock.results.reduce(
      (sum, result) => sum + String(result.value ?? "").length,
      0,
    );
    write.mockRestore();

    expect(taskBoardSchema.parse(JSON.parse(again)).tasks).toHaveLength(200);
    expect(again).toContain("Fix the export's second retry");
    // One row of 200, with the board's own few fields.
    expect(written).toBeLessThan(first.length / 50);
    f.protocol.dispose();
    f.db.close();
  });
});
