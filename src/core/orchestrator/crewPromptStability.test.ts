/**
 * The captain's ask (INF-16544's part stable-crew-prompt): "Keep only facts that stay in a
 * crewmate's saved prompt". A Claude conversation starts over when the prompt it was stamped
 * with changes (`ClaudeSessionRecord.changedSinceStart`), so a fact that changes while a task
 * runs - a computer joining, a daylight saving shift - must ride a turn (`SERVED_FACTS`) and
 * leave the stamp alone. This composes the stamp under worlds that differ in the facts the
 * composer can be handed (the computer list, the zone's offset and the task's folders) and requires the same
 * hashes; the other served facts are composed on their turn and named with where.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { crewmateToolDelegate } from "../../../tests/helpers/crewmateToolDelegate";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor } from "../paths";
import type { CrewmateComputers } from "../pi/piResources";
import { LOCAL_MACHINE_ID } from "../session/session";
import { SERVED_FACTS, type ServedFact } from "./crewServedFacts";
import { type CrewmateSpec, crewmateSessionSpec } from "./crewSession";

/** The world a stamp is composed in: what the spec is handed, and the clock and zone around it. */
type World = {
  spec: Partial<CrewmateSpec>;
  /** The instant the session opens, in the captain's time zone. */
  at: string;
};

/**
 * How world B moves each fact the table serves that the stamp's composer can be handed: the
 * computer list, the clock's zone offset, and another task's folders and working copy.
 */
const MOVES = {
  computers: {
    spec: {
      computers: {
        here: "Work Mac",
        workers: [{ name: "Work Mac" }, { name: "Studio PC", sameComputer: false, ssh: true }],
        files: true,
      } satisfies CrewmateComputers,
    },
  },
  timeZone: { at: "2026-11-01T09:30:00Z" },
  // INF-16001's approved plan: "Start-up text is the same bytes for every task: task folders are
  // named in the first message", so the next task reads it from the provider's cache.
  folders: {
    spec: {
      taskId: "task-2",
      cwd: "/work/worktrees/task-2",
      evidenceDir: "/work/tasks/task-2/evidence",
      tempDir: "/work/tasks/task-2/temp",
      cardBodiesDir: "/work/tasks/task-2/card-bodies",
    },
  },
} satisfies Partial<Record<ServedFact, { spec?: Partial<CrewmateSpec>; at?: string }>>;

/**
 * A served fact the composer takes no input for: it is composed on the turn that serves it,
 * so no world of the stamp can differ in it. The reason names where it is composed.
 */
const SERVED_OUTSIDE_THE_STAMP: Partial<Record<ServedFact, string>> = {
  directions: "composed per turn from the project's records (`directionsFor`)",
  assignment: "read per turn from the review (`refreshReview`)",
  pending: "read per turn from the task's open requests (`pendingRequestsBeside`)",
};

const WORLD_A: World = {
  spec: {
    computers: { here: "Work Mac", workers: [{ name: "Work Mac" }] },
    evidenceDir: "/work/tasks/task-1/evidence",
    cardBodiesDir: "/work/tasks/task-1/card-bodies",
  },
  at: "2026-11-01T08:30:00Z",
};

function stampIn(world: World, taskDir: string) {
  vi.setSystemTime(Date.parse(world.at));
  const spec = crewmateSessionSpec(
    appPathsFor(taskDir),
    {
      ...crewmateToolDelegate(),
      machineId: LOCAL_MACHINE_ID,
      taskId: "task-1",
      cwd: taskDir,
      tempDir: taskDir,
      ...world.spec,
    },
    { backend: "claude", accountId: "acct_claude" },
  );
  if (spec.shape.turns !== "rolling") throw new Error("A crewmate's session is rolling.");
  const { stamp } = spec.shape.record;
  if (!stamp) throw new Error("A crewmate's record carries a stamp.");
  return stamp;
}

describe("a crewmate's stamped prompt", () => {
  const zone = process.env.TZ;
  afterEach(() => {
    vi.useRealTimers();
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  it("names each fact the table serves as one that moves a world below or is composed outside the stamp", () => {
    expect(Object.keys(MOVES)).not.toEqual([]);
    expect([...Object.keys(MOVES), ...Object.keys(SERVED_OUTSIDE_THE_STAMP)].sort()).toEqual(
      Object.keys(SERVED_FACTS).sort(),
    );
  });

  it.each(Object.entries(MOVES) as [string, { spec?: Partial<CrewmateSpec>; at?: string }][])(
    "keeps the same hashes when only %s changes",
    (_fact, move) => {
      process.env.TZ = "America/Los_Angeles";
      vi.useFakeTimers({ toFake: ["Date"] });
      const root = scratchDir("crew-stable-prompt-");
      const world: World = { spec: { ...WORLD_A.spec, ...move.spec }, at: move.at ?? WORLD_A.at };
      const before = stampIn(WORLD_A, root);
      const after = stampIn(world, root);
      expect(after.promptSha).toBe(before.promptSha);
      expect(after.toolsSha).toBe(before.toolsSha);
      expect(after.tools).toEqual(before.tools);
    },
  );

  it("keeps the same hashes when every fact moves at once", () => {
    process.env.TZ = "America/Los_Angeles";
    vi.useFakeTimers({ toFake: ["Date"] });
    const root = scratchDir("crew-stable-prompt-all-");
    const moved = Object.values(MOVES).reduce<World>(
      (world, move: { spec?: Partial<CrewmateSpec>; at?: string }) => ({
        spec: { ...world.spec, ...move.spec },
        at: move.at ?? world.at,
      }),
      WORLD_A,
    );
    const before = stampIn(WORLD_A, root);
    const after = stampIn(moved, root);
    expect(after).toEqual(before);
  });
});
