import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { offeringKey } from "@shared/modelSlots";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { devicePlace } from "@shared/signIns";
import { placedTaskFolders } from "@shared/work";
import { expect, it } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  reboot,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { deferred } from "../../../tests/helpers/deferred";
import type { CrewMachines } from "../placed/crewMachines";
import { accountKeyOn } from "../placed/placedAccounts";
import type { ServedPool } from "../routing/computerPool";
import type { SessionFactory } from "../session/session";
import { seedTask } from "../tasks/seedTask";
import { seedProject } from "../workspace/seedProject";

// Intent: the approved whole-move check (INF-15289; docs/helper.md, “Moving a started task”).
// A started task has exactly one computer that may run its turns and at most one open conversation.
// No pack, working copy, branch or task folder is removed before its replacement is verified and committed.
// A move lands, stays with a reason, or is called off exactly once; the crewmate hears the ending once and the first mate at most once.
// Restarting the app or either computer at any step reaches one of those endings.
// Nothing left by an earlier stay is later read as the task's current state.

fakeCrewTimersEachTest();

const SOURCE = "source-mac";
const DESTINATION = "destination-mac";
const TASK = "meter-units";
const BRANCH = "inf/meter-units";
const HEAD = "383bd2ef035efca835177f7e0a3863aeec7643aa";
const MODEL = { provider: "fm-mock", id: "mock-1" };
const NEXT_MODEL = { ...MODEL, id: "mock-2" };
const REFUSAL = "the destination ran out of disk space while restoring the index";

function world() {
  const copied = deferred<void>();
  const deliverCopy = deferred<void>();
  const packing = deferred<void>();
  const deliverPack = deferred<void>();
  const retiring = deferred<void>();
  const deliverRemoval = deferred<void>();
  let holdRemoval = false;
  const ready = new Set([SOURCE, DESTINATION]);
  const conversations: { computer: string; client: ReturnType<typeof fakeCrewmate> }[] = [];
  const removals: { computer: string; owner: string; verified: boolean }[] = [];
  let verified = false;
  let failLanding = false;
  let packPath = "";
  function open(computer: string) {
    const id = `${computer}-${conversations.length}`;
    const client = fakeCrewmate({
      sessionId: id,
      resume: { backend: "pi", sessionFile: `${id}.jsonl` },
    });
    conversations.push({ computer, client });
    return client;
  }
  const pool: ServedPool = {
    available: [MODEL],
    catalog: [],
    note: "Account on this computer",
    accounts: new Map([[MODEL.provider, "meter-account"]]),
    modelAccounts: new Map([[offeringKey(MODEL), "meter-account"]]),
    passingOver: () => pool,
    servesNow: () => true,
  };
  const devices = [
    { id: SOURCE, name: "Source Mac" },
    { id: DESTINATION, name: "Destination Mac" },
  ];
  const machines: CrewMachines = {
    computers: () => devices.map(({ id }) => id),
    ready: (id) => ready.has(id),
    takesMoves: () => true,
    nameOf: (id) => (id === SOURCE ? "Source Mac" : "Destination Mac"),
    placeOf: (id) => devicePlace(devices, id),
    folders: (id, task) => placedTaskFolders(join(h.paths.crewmatesDir, id), task),
    factories: (id) => ({
      pi: {
        backend: "pi",
        open: async () => open(id),
        controlProfile: local.controlProfile,
      } satisfies SessionFactory,
    }),
    served: async () => pool,
    servingAccount: () => undefined,
    accountOf: () => undefined,
    signInsOf: async () => null,
    cutOffOf: () => undefined,
    signInWait: () => undefined,
    knows: () => false,
    install: async () => ({ outcome: "skipped" }),
    prepare: async () => {
      throw new Error("the fixture starts with an existing working copy");
    },
    revision: async () => {
      throw new Error("the move does not read a review revision");
    },
    workStatus: async () => null,
    checkedOut: async () => null,
    bringBranchHome: async () => HEAD,
    accountPlace: () => undefined,
    homeCopy: async () => ({ head: HEAD, branch: BRANCH, repoDir: project.path, at: Date.now() }),
    moveOut: async (_computer, _task, _attempt, pack) => {
      packPath = pack;
      packing.resolve();
      await deliverPack.promise;
      writeFileSync(pack, "working copy in transit");
      return { head: HEAD, branch: BRANCH, repoDir: project.path };
    },
    moveIn: async (_computer, _task, _attempt, input) => {
      expect(existsSync(input.pack)).toBe(true);
      copied.resolve();
      await deliverCopy.promise;
      if (failLanding) throw new Error(REFUSAL);
      verified = true;
      return { cwd: join(h.paths.crewmatesDir, DESTINATION, TASK, "work"), branch: BRANCH };
    },
    retireMoved: async (computer) => {
      if (holdRemoval) {
        retiring.resolve();
        await deliverRemoval.promise;
      }
      removals.push({ computer, owner: owner(), verified });
    },
  };
  const local = fakeCrewmate();
  const h = setup(local, {
    machines,
    routedModel: MODEL,
    movePick: () => NEXT_MODEL,
  });
  const project = seedProject(h.db, {
    id: "meter",
    name: "Meter",
    path: join(h.paths.fleetDir, "meter"),
    setupKind: "init",
  });
  // The project's folder is on this computer, as a move home's landing rehearsal reads it.
  mkdirSync(project.path, { recursive: true });
  seedTask(h.tasks, {
    id: TASK,
    title: "Correct the meter units",
    status: "completed",
    repoId: project.id,
    repoDir: project.path,
    deviceId: SOURCE,
    branch: BRANCH,
    sessionFile: "source-before.jsonl",
    model: MODEL,
  });
  const record = () => {
    const task = h.tasks.get(TASK);
    if (!task) throw new Error("the started task is missing");
    return task;
  };
  const owner = () => record().deviceId ?? RUNS_ON_THIS_MAC;
  const phase = () => record().shape?.computer_move?.phase;
  const notices = () => {
    const pending = h.inbox
      .allFor(TASK)
      .flatMap((row) => (row.facts?.kind === "computer-move-ended" ? [row.facts] : []));
    const turns = [local, ...conversations.map(({ client }) => client)].flatMap(
      ({ promptCalls }) => promptCalls,
    );
    return { pending, turns };
  };
  const live = () =>
    conversations.filter(({ client }) => !client.disposed).map(({ computer }) => computer);
  async function drain(supervisor = h.supervisor) {
    while (true) {
      const work = [...supervisor.moves.operations()];
      if (work.length === 0) break;
      await Promise.all(work);
    }
  }
  async function close(supervisor = h.supervisor) {
    deliverPack.resolve();
    deliverCopy.resolve();
    deliverRemoval.resolve();
    await drain(supervisor);
    for (const { client } of conversations) client.finishPrompt();
    local.finishPrompt();
    await supervisor.disposeAll();
  }
  return {
    h,
    ready,
    latestClient: () => conversations.at(-1)?.client,
    copied,
    deliverCopy,
    packing,
    deliverPack,
    removals,
    record,
    owner,
    phase,
    live,
    notices,
    retiring,
    deliverRemoval,
    holdRemoval: () => {
      holdRemoval = true;
    },
    packExists: () => existsSync(packPath),
    failLanding: () => {
      failLanding = true;
    },
    relaunch: () => reboot(h, async () => local, { machines }),
    drain,
    close,
  };
}

const actors = [
  "turn",
  "stream ended",
  "allowance ran out",
  "model switch",
  "line wake",
  "second move",
  "cancel",
  "source drops",
  "destination drops",
] as const;
type Actor = (typeof actors)[number];

async function interleave(w: ReturnType<typeof world>, actor: Actor) {
  const { moves, steer, watch } = w.h.supervisor;
  switch (actor) {
    case "turn":
      await steer.steerCrewmate(TASK, "Keep the meter's readout in watt-hours.");
      break;
    case "stream ended":
      await expect(w.h.supervisor.adoptPlaced(TASK)).rejects.toThrow(
        "move to another computer holds its stay",
      );
      break;
    case "allowance ran out":
      expect(
        (
          await moves.switchAccount(TASK, accountKeyOn(SOURCE, "spare"), {
            fromLabel: "Meter account",
            queueIfBusy: true,
          })
        ).ok,
      ).toBe(false);
      break;
    case "model switch":
      expect(await moves.switchModel(TASK, { model: offeringKey(NEXT_MODEL) })).toMatchObject({
        ok: false,
        text: expect.stringContaining("already moving"),
      });
      break;
    case "line wake":
      watch.deliverJobResult(TASK, {
        facts: {
          kind: "job-exit",
          to: "crewmate",
          jobId: "meter-check",
          command: "pnpm test meter",
          exitCode: 1,
          durationMs: 1200,
        },
      });
      break;
    case "second move":
      expect((await moves.requestComputerMove(TASK, RUNS_ON_THIS_MAC, "captain")).ok).toBe(false);
      break;
    case "cancel":
      expect((await moves.cancelComputerMove(TASK, "captain")).ok).toBe(false);
      break;
    case "source drops":
      w.ready.delete(SOURCE);
      break;
    case "destination drops":
      w.ready.delete(DESTINATION);
      break;
  }
}

// Each actor runs once during the pack and once before the landing reply, with both landing outcomes.
const schedules = actors.flatMap((actor) =>
  (["pack", "landing"] as const).flatMap((step) =>
    (["lands", "stays"] as const).map((end) => ({ actor, step, end })),
  ),
);

it.each(schedules)("$actor during $step: the move $end once", async ({ actor, step, end }) => {
  const w = world();
  try {
    await w.h.supervisor.adoptPlaced(TASK);
    expect(w.live()).toEqual([SOURCE]);
    const oldSession = w.record().sessionFile;
    expect((await w.h.supervisor.moves.requestComputerMove(TASK, DESTINATION, "captain")).ok).toBe(
      true,
    );
    await w.packing.promise;
    if (step === "landing") {
      w.deliverPack.resolve();
      await w.copied.promise;
    }
    expect(w.phase()).toBe("moving");
    await interleave(w, actor);
    await tick();
    expect(w.owner()).toBe(SOURCE);
    expect(w.live()).toEqual([]);
    expect(w.removals).toEqual([]);
    if (step === "landing") expect(w.packExists()).toBe(true);
    w.ready.add(SOURCE);
    w.ready.add(DESTINATION);
    if (end === "stays") w.failLanding();
    w.deliverPack.resolve();
    w.deliverCopy.resolve();
    await w.drain();
    await tick();
    const owner = end === "lands" ? DESTINATION : SOURCE;
    expect(w.phase()).toBeUndefined();
    expect(w.owner()).toBe(owner);
    expect(w.live()).toEqual([owner]);
    expect(w.record().branch).toBe(BRANCH);
    if (end === "lands") expect(w.record().sessionFile).not.toBe(oldSession);
    expect(w.removals).toEqual(
      end === "lands"
        ? [{ computer: SOURCE, owner: DESTINATION, verified: true }]
        : [{ computer: DESTINATION, owner: SOURCE, verified: false }],
    );
    const sentence =
      end === "lands" ? "Your task moved to Destination Mac and runs there now." : REFUSAL;
    expect(w.notices().turns.filter((text) => text.includes(sentence))).toHaveLength(1);
    expect(
      w.h.opWakes.filter(({ wake }) => wake.facts.kind === "computer-move-unfinished"),
    ).toHaveLength(end === "lands" ? 0 : 1);
    await w.h.supervisor.moves.driveComputerMoves();
    expect(w.notices().turns.filter((text) => text.includes(sentence))).toHaveLength(1);
  } finally {
    await w.close();
  }
});

// A close, a discard or a cancel of the task asked while its work crosses waits behind the move,
// then closes the task where the move left it: the move still lands or stays once, and the task's
// stay ends with its record (docs/helper/stay-holder.md).
type Ask = "close" | "discard" | "cancel task" | "stronger-model retry";
async function askClose(w: ReturnType<typeof world>, ask: Ask) {
  if (ask === "stronger-model retry")
    return w.h.supervisor.intake.commission({
      title: "Correct the meter units again",
      intent: { goal: "Correct the meter units", userWords: "try it again on a stronger model" },
      shape: { escalate_from: TASK },
      startAfter: { at: Date.now() + 3_600_000, reason: "the captain starts it later" },
    });
  if (ask === "cancel task") return w.h.supervisor.sessions.interruptCrewmate(TASK, "cancel");
  return w.h.supervisor.settling.closing.closeTask(TASK, {
    status: ask === "close" ? "done" : "dropped",
    reason: ask === "close" ? "answered" : "discarded",
    actor: "captain",
  });
}

const asks = ["close", "discard", "cancel task", "stronger-model retry"] as const;
const closes = asks.flatMap((ask) =>
  (["pack", "landing"] as const).flatMap((step) =>
    (["lands", "stays"] as const).map((end) => ({ ask, step, end })),
  ),
);

it.each(closes)(
  "$ask asked during $step: the move $end once, then the task closes",
  async ({ ask, step, end }) => {
    const w = world();
    try {
      await w.h.supervisor.adoptPlaced(TASK);
      expect(
        (await w.h.supervisor.moves.requestComputerMove(TASK, DESTINATION, "captain")).ok,
      ).toBe(true);
      await w.packing.promise;
      if (step === "landing") {
        w.deliverPack.resolve();
        await w.copied.promise;
      }
      expect(w.phase()).toBe("moving");
      const closing = askClose(w, ask);
      await tick();
      expect(w.record().status).toBe("active");
      expect(w.owner()).toBe(SOURCE);
      expect(w.live()).toEqual([]);
      expect(w.removals).toEqual([]);
      if (end === "stays") w.failLanding();
      w.deliverPack.resolve();
      w.deliverCopy.resolve();
      await w.drain();
      await closing;
      await tick();
      await w.drain();
      expect(w.record().status).toBe(ask === "close" ? "done" : "dropped");
      expect(w.h.tasks.stays.hold(TASK).state).toBe("ended");
      expect(w.owner()).toBe(end === "lands" ? DESTINATION : SOURCE);
      expect(w.live()).toEqual([]);
      expect(w.removals).toEqual(
        end === "lands"
          ? [{ computer: SOURCE, owner: DESTINATION, verified: true }]
          : [{ computer: DESTINATION, owner: SOURCE, verified: false }],
      );
    } finally {
      await w.close();
    }
  },
);

it.each(asks)(
  "%s asked while a landed move still retires the copy it left: the copy goes, then the task closes",
  async (ask) => {
    const w = world();
    try {
      w.holdRemoval();
      w.deliverPack.resolve();
      w.deliverCopy.resolve();
      await w.h.supervisor.adoptPlaced(TASK);
      await w.h.supervisor.moves.requestComputerMove(TASK, DESTINATION, "captain");
      await w.retiring.promise;
      const closing = askClose(w, ask);
      await tick();
      expect(w.record().status).toBe("active");
      expect(w.phase()).toBe("retiring");
      w.deliverRemoval.resolve();
      await closing;
      await w.drain();
      expect(w.removals).toEqual([{ computer: SOURCE, owner: DESTINATION, verified: true }]);
      expect(w.phase()).toBeUndefined();
      expect(w.record().status).toBe(ask === "close" ? "done" : "dropped");
      expect(w.live()).toEqual([]);
    } finally {
      await w.close();
    }
  },
);

// A retry that starts at once is ready as soon as it is recorded, and the minute sweep starts what
// is ready, so nothing of it may be recorded while the attempt it replaces still crosses.
it("a stronger-model retry that starts at once is not recorded until the crossing ends", async () => {
  const w = world();
  const { supervisor, tasks, opWakes } = w.h;
  const retries = () => tasks.list().filter(({ id }) => id !== TASK);
  try {
    await supervisor.adoptPlaced(TASK);
    await supervisor.moves.requestComputerMove(TASK, DESTINATION, "captain");
    await w.packing.promise;
    const retrying = supervisor.intake.commission({
      title: "Correct the meter units again",
      intent: { goal: "Correct the meter units", userWords: "try it again on a stronger model" },
      shape: { escalate_from: TASK },
    });
    await tick();
    await supervisor.watch.sweepGates(Date.now());
    await tick();
    expect(retries()).toEqual([]);
    expect(opWakes).toEqual([]);
    expect(w.record().status).toBe("active");
    w.deliverPack.resolve();
    w.deliverCopy.resolve();
    await w.drain();
    const { taskId, started } = await retrying;
    await started;
    expect(retries().map(({ id }) => id)).toEqual([taskId]);
    expect(w.owner()).toBe(DESTINATION);
    expect(w.record()).toMatchObject({ status: "dropped", closedReason: "superseded" });
    expect(tasks.get(taskId)?.status).toBe("active");
  } finally {
    await w.close();
  }
});

it.each(["cancel", "review closes", "turn ends"] as const)(
  "a waiting move when %s",
  async (event) => {
    const w = world();
    const { moves } = w.h.supervisor;
    try {
      await w.h.supervisor.adoptPlaced(TASK);
      const client = w.latestClient();
      if (!client) throw new Error("the source conversation did not open");
      if (event === "turn ends") {
        await w.h.supervisor.steer.steerCrewmate(
          TASK,
          "Keep the original input unit in the report.",
        );
        await tick();
        expect(client.isStreaming()).toBe(true);
      }
      const review =
        event === "turn ends"
          ? undefined
          : seedTask(w.h.tasks, {
              id: "review-meter",
              title: "Review the meter unit change",
              status: "completed",
              parentId: TASK,
              shape: { kind: "review" },
            });
      expect((await moves.requestComputerMove(TASK, DESTINATION, "captain")).ok).toBe(true);
      await w.drain();
      expect(w.phase()).toBe("waiting");
      expect(w.live()).toEqual([SOURCE]);
      if (event === "cancel") {
        expect((await moves.cancelComputerMove(TASK, "captain")).ok).toBe(true);
        await moves.driveComputerMoves();
        await tick();
        expect(w.phase()).toBeUndefined();
        expect(w.owner()).toBe(SOURCE);
        expect(w.removals).toEqual([]);
        expect(w.notices().turns.filter((text) => text.includes("was called off"))).toHaveLength(1);
        return;
      }
      w.deliverPack.resolve();
      w.deliverCopy.resolve();
      if (review) {
        w.h.tasks.close(review.id, { status: "dropped", actor: "host", reason: "cancelled" });
        await moves.driveComputerMoves();
      } else {
        await endTurn(client, TASK, "The input unit is in the report.");
      }
      await w.drain();
      expect(w.owner()).toBe(DESTINATION);
      expect(w.phase()).toBeUndefined();
    } finally {
      await w.close();
    }
  },
);

it("moves off an unreachable computer from the home copy without retiring its only remote copy", async () => {
  const w = world();
  try {
    const at = Date.now();
    w.ready.delete(SOURCE);
    expect(
      (await w.h.supervisor.moves.requestComputerMove(TASK, RUNS_ON_THIS_MAC, "captain", [], true))
        .ok,
    ).toBe(true);
    await w.drain();
    await tick();
    expect(w.owner()).toBe(RUNS_ON_THIS_MAC);
    expect(w.phase()).toBeUndefined();
    expect(w.record().shape?.away_copies).toEqual([{ from: SOURCE, head: HEAD, at }]);
    expect(w.removals).toEqual([]);
    expect(
      w
        .notices()
        .turns.filter((text) =>
          text.includes("Your task moved to this computer and runs there now."),
        ),
    ).toHaveLength(1);
  } finally {
    await w.close();
  }
});

// A restart at any step of a move leaves its task's stay open and the move one written ending
// (docs/helper/stay-holder.md). Each phase is saved with the stay as the app saves it.
it.each(["moving", "undoing", "retiring"] as const)(
  "a new home process recovers the saved %s phase",
  async (phase) => {
    const w = world();
    const { tasks } = w.h;
    const move = { from: SOURCE, to: DESTINATION, by: "captain", at: Date.now(), phase } as const;
    const ending = { move: move.at, from: SOURCE, to: DESTINATION, by: "captain" } as const;
    const { stay } = tasks.stays.hold(TASK);
    expect(tasks.stays.take(TASK, "move")).toBe(true);
    if (phase === "retiring") {
      tasks.placement.commitComputerMove(TASK, {
        deviceId: DESTINATION,
        repoDir: w.record().repoDir,
        worktreeDir: "",
        branch: BRANCH,
        move,
        ending: { ...ending, outcome: "landed" },
        actor: "captain",
        text: "The task moved to Destination Mac.",
      });
    } else if (phase === "undoing") {
      tasks.placement.endMoveStaying(TASK, {
        next: { ...move, problem: REFUSAL },
        ending: { ...ending, outcome: "stayed", reason: REFUSAL },
      });
    } else tasks.placement.setComputerMove(TASK, move);
    const fresh = w.relaunch();
    try {
      const wakes: string[] = [];
      fresh.setFirstmateHooks({
        notifyOp: (wake) => {
          wakes.push(wake.facts.kind);
        },
        retryConverse: () => {},
      });
      await fresh.moves.driveComputerMoves();
      await w.drain(fresh);
      await fresh.moves.driveComputerMoves();
      expect(w.phase()).toBeUndefined();
      const landed = phase === "retiring";
      const owner = landed ? DESTINATION : SOURCE;
      expect(w.owner()).toBe(owner);
      expect(tasks.stays.hold(TASK)).toEqual({ stay: landed ? stay + 1 : stay, state: "open" });
      expect(tasks.placement.moveEnding(TASK)).toMatchObject({
        move: move.at,
        outcome: landed ? "landed" : "stayed",
      });
      expect(w.removals.map(({ computer, owner }) => ({ computer, owner }))).toEqual([
        { computer: landed ? SOURCE : DESTINATION, owner },
      ]);
      expect(wakes.filter((kind) => kind === "computer-move-unfinished")).toHaveLength(
        phase === "moving" ? 1 : 0,
      );
    } finally {
      await w.close(fresh);
      await w.close();
    }
  },
);

// A quit can come between a move taking the stay at its safe pause and its work crossing.
it("a new home process opens again the stay a waiting move took, and the move still waits", async () => {
  const w = world();
  const { tasks } = w.h;
  const { stay } = tasks.stays.hold(TASK);
  seedTask(tasks, {
    id: "review-meter",
    title: "Review the meter unit change",
    status: "completed",
    parentId: TASK,
    shape: { kind: "review" },
  });
  tasks.placement.setComputerMove(TASK, {
    from: SOURCE,
    to: DESTINATION,
    by: "captain",
    at: Date.now(),
    phase: "waiting",
  });
  expect(tasks.stays.take(TASK, "move")).toBe(true);
  const fresh = w.relaunch();
  try {
    await fresh.moves.driveComputerMoves();
    await w.drain(fresh);
    expect(tasks.stays.hold(TASK)).toEqual({ stay, state: "open" });
    expect(w.phase()).toBe("waiting");
    expect(w.owner()).toBe(SOURCE);
    expect(tasks.placement.moveEnding(TASK)).toBeUndefined();
  } finally {
    await w.close(fresh);
    await w.close();
  }
});

// The move's one ending reaches the crewmate for a move an older build committed too, which
// saved no ending with its commit (docs/helper/stay-holder.md).
it("tells a landed move whose commit saved no ending, once", async () => {
  const w = world();
  w.h.tasks.placement.commitComputerMove(TASK, {
    deviceId: DESTINATION,
    repoDir: w.record().repoDir,
    worktreeDir: "",
    branch: BRANCH,
    move: {
      from: SOURCE,
      to: DESTINATION,
      by: "captain",
      at: Date.now(),
      phase: "retiring",
      restartFrom: "source-before",
    },
    actor: "captain",
    text: "The task moved to Destination Mac.",
  });
  expect(w.h.tasks.placement.moveEnding(TASK)).toBeUndefined();
  const fresh = w.relaunch();
  try {
    await fresh.moves.driveComputerMoves();
    await w.drain(fresh);
    await fresh.moves.driveComputerMoves();
    await tick();
    expect(w.owner()).toBe(DESTINATION);
    const { pending, turns } = w.notices();
    const told = turns.filter((text) =>
      text.includes("Your task moved to Destination Mac and runs there now."),
    );
    expect(told.length + pending.length).toBe(1);
  } finally {
    await w.close(fresh);
    await w.close();
  }
});

/**
 * The crewmate's client in its first turn where the task landed, the copy it left still being removed.
 * The turn and the removal start together and neither waits for the other, so the removal's start
 * does not say that the client has its prompt.
 */
async function goingOnWhereItLanded(w: ReturnType<typeof world>) {
  await w.retiring.promise;
  await tick();
  expect(w.removals).toEqual([]);
  expect(w.owner()).toBe(DESTINATION);
  expect(w.live()).toEqual([DESTINATION]);
  const landed = w.latestClient();
  if (!landed?.isStreaming()) throw new Error("the crewmate did not go on where it landed");
  return landed;
}

// A failure closes the record itself, with no close asked first (docs/helper/stay-holder.md).
it("a turn that fails where the task landed closes it only once the copy it left is gone", async () => {
  const w = world();
  try {
    w.holdRemoval();
    w.deliverPack.resolve();
    w.deliverCopy.resolve();
    await w.h.supervisor.adoptPlaced(TASK);
    await w.h.supervisor.moves.requestComputerMove(TASK, DESTINATION, "captain");
    const landed = await goingOnWhereItLanded(w);
    // The close purges every wake queued about the task, so the first mate's notice comes after it.
    const told: { kind: string; record: string }[] = [];
    w.h.supervisor.setFirstmateHooks({
      notifyOp: ({ facts }) => {
        told.push({ kind: facts.kind, record: w.record().status });
      },
      retryConverse: () => {},
    });
    const finished = () => w.h.events.filter(({ type }) => type === "task_finished");
    landed.failPrompt("the model client stopped answering");
    await tick();
    expect(w.record().status).toBe("active");
    expect(told).toEqual([]);
    expect(finished()).toEqual([]);
    w.deliverRemoval.resolve();
    await w.drain();
    await tick();
    expect(w.removals).toEqual([{ computer: SOURCE, owner: DESTINATION, verified: true }]);
    expect(w.record()).toMatchObject({ status: "dropped", closedReason: "failed" });
    expect(told).toEqual([{ kind: "task-failed", record: "dropped" }]);
    expect(finished()).toHaveLength(1);
    expect(w.live()).toEqual([]);
  } finally {
    await w.close();
  }
});

// A close asked in the same window waits for the same step; whichever was asked first, the
// close's own reason stands, as when a turn ends after its task closed.
it.each(
  (["close", "discard"] as const).flatMap((ask) =>
    (["the turn fails first", "the close is asked first"] as const).map((order) => ({
      ask,
      order,
    })),
  ),
)("a turn that fails beside a $ask, $order: the task keeps the $ask's reason", async (c) => {
  const w = world();
  try {
    w.holdRemoval();
    w.deliverPack.resolve();
    w.deliverCopy.resolve();
    await w.h.supervisor.adoptPlaced(TASK);
    await w.h.supervisor.moves.requestComputerMove(TASK, DESTINATION, "captain");
    const landed = await goingOnWhereItLanded(w);
    const failFirst = c.order === "the turn fails first";
    if (failFirst) landed.failPrompt("the model client stopped answering");
    await tick();
    const closing = askClose(w, c.ask);
    await tick();
    if (!failFirst) landed.failPrompt("the model client stopped answering");
    await tick();
    expect(w.record().status).toBe("active");
    w.deliverRemoval.resolve();
    await closing;
    await w.drain();
    await tick();
    expect(w.record()).toMatchObject(
      c.ask === "close"
        ? { status: "done", closedReason: "answered" }
        : { status: "dropped", closedReason: "discarded" },
    );
    expect(w.live()).toEqual([]);
  } finally {
    await w.close();
  }
});
