import type { Card } from "@shared/cards";
import { applyTaskBoardDelta, BOARD_RECENT_MS, type TaskBoard } from "@shared/tasks";
import type { WorkPosture } from "@shared/workPosture";
import { describe, expect, it } from "vitest";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { taskProtocolFixture } from "../../../tests/helpers/taskProtocol";
import type { TaskLinkType } from "../storage/taskLinkStore";
import { TaskGraphRefusal } from "./taskGraph";

/**
 * INF-15077 asks a board push to cost only what its change reached, and the
 * board keeps its rows, edges and counts between pushes for that (INF-2078).
 * Two rules, checked over seeded random records and random orders of the
 * changes a board can see:
 *
 * 1. After any order of writes, links, card changes and passing time, the
 *    board kept between changes equals one built from nothing.
 * 2. A window that applies each pushed change holds that same board.
 *
 * The expected board is a second protocol's first read of the same record,
 * cards and clock, which keeps nothing.
 */

const SEED = Number(process.env.BOARD_KEPT_SEED ?? 15077);
/** Random orders in each group; a group is one test, so a slow runner has time for each. */
const CASES = Number(process.env.BOARD_KEPT_CASES ?? 8);
const GROUPS = [0, 1, 2, 3, 4, 5];
const STEPS = 20;

const LINKS: TaskLinkType[] = ["blocks", "blocks", "blocks", "discovered-from", "related"];
const POSTURES: WorkPosture[] = [
  { state: "idle", reason: "captain" },
  { state: "active", reason: "turn" },
  { state: "idle", reason: "inactive" },
];
/** Same instant, a moment, half the board's week and just past it. */
const WAITS = [0, 0, 1, 60_000, BOARD_RECENT_MS / 2, BOARD_RECENT_MS + 1];

function card(id: string, extra: Partial<Card>): Card {
  return {
    id,
    author: "firstmate",
    priority: 1,
    title: "Which records should the export include?",
    meta: "",
    body: "",
    actions: [{ id: "open-only", label: "Open tasks only", default: true }],
    status: "ready",
    createdAt: 1,
    ...extra,
  };
}

function world(seed: number) {
  const next = seededRandom(seed);
  const postures = new Map<string, WorkPosture>();
  const f = taskProtocolFixture({
    workPosture: (record) =>
      record.status === "active"
        ? (postures.get(record.id) ?? { state: "idle", reason: "captain" })
        : { state: "idle", reason: "inactive" },
    boardPage: 3,
  });
  const { tasks, cards } = f;
  const scratch = tasks.projects.scratch().id;
  const home = tasks.projects.forRepo("r1")?.id as string;
  let made = 0;
  const ids: string[] = [];
  const existing = () => ids.filter((id) => tasks.get(id));
  const some = (which: (status: string) => boolean = () => true) => {
    const rows = existing().filter((id) => which(tasks.get(id)?.status ?? ""));
    return rows.length > 0 ? pickFrom(next, rows) : undefined;
  };
  const live = (status: string) => status === "open" || status === "active";
  // Half the time the newest task, so parts of parts and waits behind waits
  // come up: a change there reaches a row several steps away.
  const inLine = (which?: (status: string) => boolean) => {
    const newest = existing().at(-1);
    const fits = newest && (which?.(tasks.get(newest)?.status ?? "") ?? true);
    return fits && next() < 0.5 ? newest : some(which);
  };
  const name = () => {
    made += 1;
    ids.push(`t${made}`);
    return `t${made}`;
  };

  const moves: Record<string, () => void> = {
    create: () => {
      const parentId = next() < 0.4 ? inLine(live) : undefined;
      const blocker = next() < 0.3 ? inLine() : undefined;
      tasks.create({
        id: name(),
        title: `Export part ${made}`,
        prompt: "p",
        repoId: next() < 0.8 ? "r1" : null,
        ...(parentId ? { parentId } : {}),
        ...(blocker ? { blockedBy: [blocker] } : {}),
        ...(next() < 0.4 ? { status: "active" as const } : {}),
        ...(next() < 0.5 ? { startPolicy: "on-request" as const } : {}),
      });
    },
    // Work planned in parts of parts, none started: each parent reads the deepest part's word.
    plan: () => {
      let parentId = next() < 0.3 ? some(live) : undefined;
      for (let depth = 0; depth < 3; depth += 1) {
        const id = name();
        tasks.create({
          id,
          title: `Planned part ${made}`,
          prompt: "p",
          repoId: "r1",
          startPolicy: "on-request",
          ...(parentId ? { parentId } : {}),
        });
        parentId = id;
      }
    },
    file: () => {
      const originId = some();
      if (originId)
        tasks.fileFollowup({
          id: name(),
          originId,
          title: `Follow-up ${made}`,
          goal: "The export keeps its order",
          why: "found while working",
          prompt: "p",
        });
    },
    title: () => {
      const id = some(live);
      if (id) tasks.updateFields(id, { title: `Renamed ${Math.floor(next() * 1e6)}` }, "firstmate");
    },
    note: () => {
      const id = some(live);
      if (id) tasks.noteProgress(id, "Checked a part.");
    },
    close: () => {
      const id = some(live);
      if (!id) return;
      if (next() < 0.75) tasks.close(id, { status: "done", reason: "merged", actor: "host" });
      else tasks.close(id, { status: "dropped", reason: "cancelled", actor: "host" });
    },
    replace: () => {
      const id = some(live);
      const by = some(live);
      if (id && by && id !== by)
        tasks.dropWithChildren(id, {
          reason: "moved to its carrier",
          actor: "firstmate",
          replacedBy: by,
        });
    },
    link: () => {
      const from = some();
      const to = some();
      if (from && to) tasks.graph.link(from, to, pickFrom(next, LINKS), "firstmate");
    },
    unlink: () => {
      const id = some();
      const links = id ? tasks.graph.linksTouching([id]) : [];
      if (links.length === 0) return;
      const link = pickFrom(next, links);
      tasks.graph.unlink(link.fromId, link.toId, link.type, "firstmate");
    },
    parent: () => {
      const id = some(live);
      const under = next() < 0.3 ? null : some(live);
      if (id && under !== undefined) tasks.setParent(id, under, "firstmate");
    },
    project: () => {
      const id = some(live);
      if (id)
        tasks.moveToProject(id, tasks.get(id)?.projectId === scratch ? home : scratch, "firstmate");
    },
    baseline: () => {
      const id = some((status) => status === "active");
      const owner = some();
      if (id && owner && id !== owner)
        seedDelivery(tasks, id, {
          headSha: "head-1",
          ci: "red",
          ciRepair: {
            failures: [{ headSha: "head-1", checks: ["linux-checks"] }],
            diagnoses: [
              {
                headSha: "head-1",
                check: "linux-checks",
                classification: "baseline-blocked",
                evidence: "fails on untouched main",
                dependencyTask: owner,
                at: 1,
              },
            ],
            repairs: [],
          },
        });
    },
    pin: () => {
      const id = some();
      if (id) tasks.setPinned(id, tasks.get(id)?.pinnedAt == null, { actor: "captain" });
    },
    gate: () => {
      const id = some(live);
      if (!id) return;
      const ref = `gate-${id}`;
      tasks.placement.setGate(id, next() < 0.7 ? { kind: "captain", ref } : null);
      if (next() < 0.7 && !cards.some((each) => each.id === ref)) cards.push(card(ref, {}));
      tasks.invalidatePresentation("cards");
    },
    hold: () => {
      const id = some((status) => status === "active");
      const until = f.clock() + BOARD_RECENT_MS / 2;
      if (id) tasks.turns.hold(id, next() < 0.7 ? { until, reason: "an outside review" } : null);
    },
    "card up": () => {
      const taskId = inLine();
      if (taskId) cards.push(card(`card-${cards.length}-${taskId}`, { taskId }));
      tasks.invalidatePresentation("cards");
    },
    "card minimized": () => {
      const taskId = some();
      if (taskId)
        cards.push(card(`min-${cards.length}-${taskId}`, { taskId, actions: [], minimized: true }));
      tasks.invalidatePresentation("cards");
    },
    "card down": () => {
      if (cards.length > 0) cards.splice(Math.floor(next() * cards.length), 1);
      tasks.invalidatePresentation("cards");
    },
    posture: () => {
      const id = some((status) => status === "active");
      if (id) postures.set(id, pickFrom(next, POSTURES));
      tasks.invalidatePresentation();
    },
    "posture by the pass": () => {
      const id = some((status) => status === "active");
      if (id) postures.set(id, pickFrom(next, POSTURES));
      tasks.invalidatePresentation("cards");
      f.protocol.refreshPresentation();
    },
    discard: () => {
      // The app erases one row only as a spawn fails, while the row is live.
      const id = next() < 0.4 ? some(live) : undefined;
      if (id) tasks.archive.discardFailedSpawn(id);
    },
    purge: () => {
      if (next() < 0.1) tasks.archive.purge();
    },
  };
  /** One change, or nothing where the app refuses it (a loop, a part under closed work). */
  const change = (what = pickFrom(next, Object.keys(moves))): string => {
    try {
      moves[what]?.();
    } catch (refused) {
      if (!(refused instanceof TaskGraphRefusal)) throw refused;
      return `${what} (refused)`;
    }
    return what;
  };
  return { f, next, change };
}

describe("the board kept between changes (INF-15077)", () => {
  // Found by the random orders: a part closed before the board's week stayed
  // in hand only as the other end of a shown task's link, and its parent
  // kept dating its wait from it once that task had left the board too.
  it("dates a parent's wait from the parts in hand once a link no longer holds an old one", () => {
    const f = taskProtocolFixture();
    try {
      const create = (id: string, extra: { parentId?: string } = {}) =>
        f.tasks.create({
          id,
          title: `Export ${id}`,
          prompt: "p",
          repoId: "r1",
          startPolicy: "on-request",
          ...extra,
        });
      const close = (id: string) =>
        f.tasks.close(id, { status: "done", reason: "merged", actor: "host" });
      const since = () => {
        const board = f.protocol.board();
        expect(board).toEqual(f.fresh());
        return board.tasks.find((task) => task.id === "parent")?.queueWait?.since;
      };
      const made = f.clock();
      create("parent");
      create("part", { parentId: "parent" });
      create("linked");
      f.tasks.graph.link("part", "linked", "related", "firstmate");
      const partClosed = f.tick();
      close("part");
      f.tick(BOARD_RECENT_MS / 2);
      close("linked");
      expect(since()).toBe(partClosed);
      f.tick(BOARD_RECENT_MS / 2 + 1);
      expect(since()).toBe(partClosed);
      f.tick(BOARD_RECENT_MS / 2);
      expect(since()).toBe(made);
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });

  it.each(GROUPS)(
    "equals a board built from nothing after each change, and so does a window's (random orders, group %i)",
    async (group) => {
      const tried = new Map<string, number>();
      const first = SEED + group * CASES;
      let pushes = 0;
      for (let seed = first; seed < first + CASES; seed += 1) {
        const { f, next, change } = world(seed);
        try {
          for (let row = Math.floor(next() * 12); row > 0; row -= 1) change("create");
          let held: TaskBoard | null = null;
          let applied = 0;
          const trail: string[] = [];
          for (let step = 0; step < STEPS; step += 1) {
            f.tick(pickFrom(next, WAITS));
            const changes = Array.from({ length: 1 + Math.floor(next() * 3) }, () => change());
            for (const what of changes) tried.set(what, (tried.get(what) ?? 0) + 1);
            trail.push(changes.join("+"));
            const at = `seed ${seed}, step ${step}: ${trail.join(", ")}`;
            if (next() < 0.5) expect(f.protocol.board(), at).toEqual(f.fresh());
            else {
              await f.settle();
              const sent = f.carried().slice(applied);
              applied += sent.length;
              for (const { channel, payload } of sent) {
                const base: TaskBoard | null = held;
                held =
                  channel === "inf:tasks"
                    ? (payload as TaskBoard)
                    : base && applyTaskBoardDelta(base, payload as never);
                expect(held, at).not.toBeNull();
              }
              pushes += sent.length;
              if (sent.length > 0) expect(held, at).toEqual(f.fresh());
            }
          }
        } finally {
          f.protocol.dispose();
          f.db.close();
        }
      }
      console.info(JSON.stringify({ cases: CASES, pushes, tried: Object.fromEntries(tried) }));
    },
  );
});
