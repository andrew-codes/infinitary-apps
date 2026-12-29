import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { offeringKey } from "@shared/modelSlots";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { afterEach, expect, it, vi } from "vitest";
import {
  adoptHere,
  api,
  commit,
  computerAccount,
  gate,
  gitProject,
  MODEL,
  model,
  PROVIDER,
  placedWorldHooks,
  world,
} from "../../../tests/helpers/placedWorld";
import { crewmateEvidenceDir } from "../paths";
import type { ModelSession } from "../session/session";
import { seedTask } from "../tasks/seedTask";
import { git } from "../workspace/git";
import { WorkspaceService } from "../workspace/workspaceService";
import { accountKeyOn } from "./accountKeys";
import { NO_PLACED_TASK } from "./placedWork";

// Intent: the approved whole-move check (INF-15289, docs/helper.md, “Moving a started task”).
// Check exclusive turn ownership, safe removal, one ending and its notices, restart recovery,
// and refusal of stale state in the paired home and work computer with their real repositories.
const SEED = 0x15289;
const ACCOUNT = "meter-account";
const TASKS = ["meter-footer", "meter-header"] as const;
type Task = (typeof TASKS)[number];
type Computer = "home" | "work";
const STEP_LIMIT = 12_000;

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const openSessions = vi.hoisted(() => new Map<ModelSession, { owner: string; cwd: string }>());
vi.mock("../pi/sessionFactory", async (importOriginal) => {
  const real = await importOriginal<typeof import("../pi/sessionFactory")>();
  return {
    ...real,
    createPiSessionFactory: (...args: Parameters<typeof real.createPiSessionFactory>) => {
      const factory = real.createPiSessionFactory(...args);
      return {
        ...factory,
        open: async (spec: Parameters<typeof factory.open>[0]) => {
          const session = await factory.open(spec);
          openSessions.set(session, { owner: spec.owner, cwd: spec.cwd });
          const closed = () => {
            openSessions.delete(session);
          };
          void session.closed().then(closed, closed);
          return session;
        },
      };
    },
  };
});

placedWorldHooks({ now: Date.now, reset: () => {} });
afterEach(() => {
  vi.restoreAllMocks();
  openSessions.clear();
});

function shuffle<T>(values: readonly T[], next: () => number): T[] {
  const shuffled = [...values];
  for (let j = shuffled.length - 1; j > 0; j -= 1) {
    const k = next() % (j + 1);
    const value = shuffled[j] as T;
    shuffled[j] = shuffled[k] as T;
    shuffled[k] = value;
  }
  return shuffled;
}

function random(seed: number): () => number {
  let value = seed;
  return () => {
    value ^= value << 13;
    value ^= value >>> 17;
    value ^= value << 5;
    return value >>> 0;
  };
}

type Actor = "steer" | "line wake" | "second move" | "cancel" | "model switch" | "account runout";
const ACTORS: readonly Actor[] = [
  "steer",
  "line wake",
  "second move",
  "cancel",
  "model switch",
  "account runout",
];
const landingWords = "and runs there now.";

it("moves two tasks back and forth without losing their current copy or conversation", async () => {
  const next = random(SEED);
  const trace: string[] = [];
  const context = () => `Seed 0x${SEED.toString(16)}: ${trace.join(" → ")}`;
  const project = await gitProject();
  const at = await world(() => project.forge(Buffer.alloc(0)), {
    runsHere: true,
    signedInTo: [computerAccount(ACCOUNT, PROVIDER)],
    served: [{ accountId: ACCOUNT, models: [{ provider: PROVIDER, id: MODEL }] }],
  });
  let home = at.home();
  const { repo } = await adoptHere(home.repos, project.home);
  const saved = new Map<Task, { branch: string; head: string; drafted: string }>();
  const endings: { task: string; stayed?: { reason?: string } }[] = [];
  const pendingLanes = new Set<Promise<void>>();
  const drain = async () => {
    await Promise.all([...home.supervisor.moves.operations()]);
  };
  const drainLanes = async () => {
    // The move record can be idle while a separately dispatched inbox sweep still writes to it.
    while (pendingLanes.size) await Promise.all(pendingLanes);
  };
  const record = (task: Task) => {
    const row = home.tasks.get(task);
    if (!row) throw new Error(`Missing ${task}. ${context()}`);
    return row;
  };
  const owner = (task: Task): Computer => (record(task).deviceId ? "work" : "home");
  const pathOf = (task: Task, where: Computer) =>
    where === "work" ? at.folders(task).work : join(home.paths.worktreesDir, task);
  const evidenceOf = (task: Task, where: Computer) =>
    where === "work" ? at.folders(task).evidence : crewmateEvidenceDir(home.paths, task);
  const conversations = (task: Task) => [...openSessions].filter(([, row]) => row.owner === task);
  const lineOf = (task: Task) =>
    home.tasks.timeline(task).flatMap((row) => (row.text ? [row.text] : []));
  const moveTo = (task: Task, where: Computer) =>
    home.supervisor.moves.requestComputerMove(
      task,
      where === "work" ? at.deviceId : RUNS_ON_THIS_MAC,
      "captain",
    );
  const ended = (task: Task) => endings.filter(({ task: id }) => id === task);
  const firstMateEnds = (task: Task) =>
    home.wakes.filter(
      ({ facts }) => facts.kind === "computer-move-unfinished" && facts.task.id === task,
    );
  const checkSessions = () => {
    for (const task of TASKS) {
      if (!saved.has(task)) continue;
      const current = conversations(task);
      expect(current.length, context()).toBeLessThanOrEqual(1);
      for (const [session, row] of current) {
        if (session.isStreaming()) expect(row.cwd, context()).toBe(pathOf(task, owner(task)));
      }
    }
  };
  const checkCopy = async (task: Task, where: Computer) => {
    const wanted = saved.get(task);
    if (!wanted) throw new Error(`No initial reading for ${task}`);
    const path = pathOf(task, where);
    expect(await git(path, ["rev-parse", "HEAD"]), context()).toBe(wanted.head);
    expect(await git(path, ["symbolic-ref", "--short", "HEAD"]), context()).toBe(wanted.branch);
    expect(readFileSync(join(path, "review-notes.txt"), "utf8"), context()).toBe(wanted.drafted);
    expect(
      readFileSync(join(evidenceOf(task, where), "meter-reading.txt"), "utf8"),
      context(),
    ).toBe(`${task}: 18.4 kWh\n`);
  };
  const settled = async (task: Task) => {
    await expect
      .poll(() => record(task).shape?.computer_move, { timeout: STEP_LIMIT, message: context() })
      .toBeUndefined();
    await drain();
    await expect
      .poll(() => record(task).activity, { timeout: STEP_LIMIT, message: context() })
      .toBe("idle");
  };
  const observeHome = () => {
    const watch = home.supervisor.watch;
    const sweep = watch.sweepTaskLane.bind(watch);
    vi.spyOn(watch, "sweepTaskLane").mockImplementation((...args) => {
      const pending = sweep(...args).finally(() => {
        pendingLanes.delete(pending);
      });
      pendingLanes.add(pending);
      return pending;
    });
    const enqueue = home.inbox.enqueueOnce.bind(home.inbox);
    vi.spyOn(home.inbox, "enqueueOnce").mockImplementation((task, wake) => {
      const inserted = enqueue(task, wake);
      if (inserted !== null && wake.facts.kind === "computer-move-ended") {
        endings.push({ task, ...(wake.facts.stayed ? { stayed: wake.facts.stayed } : {}) });
      }
      return inserted;
    });
  };
  observeHome();

  model([]);
  for (const [index, task] of shuffle(TASKS, next).entries()) {
    const where = index === 0 ? "work" : "home";
    trace.push(`start ${task} on ${where}`);
    await at.start(
      task,
      `Check the ${task === "meter-header" ? "header" : "footer"} units.`,
      repo.id,
      where === "work" ? "there" : "here",
    );
    await settled(task);
    const path = pathOf(task, where);
    writeFileSync(join(path, "meter.html"), `<section>${task}: 18.4 kWh</section>\n`);
    const head = await commit(path, "fix: record the meter reading");
    const drafted = `Follow-up for ${task}: compare the original meter reading.\n`;
    writeFileSync(join(path, "review-notes.txt"), drafted);
    mkdirSync(evidenceOf(task, where), { recursive: true });
    writeFileSync(join(evidenceOf(task, where), "meter-reading.txt"), `${task}: 18.4 kWh\n`);
    const branch = await git(path, ["symbolic-ref", "--short", "HEAD"]);
    saved.set(task, { branch, head, drafted });
    checkSessions();
  }

  async function interleave(task: Task, step: Actor, from: Computer, to: Computer) {
    trace.push(`${task}: ${step}`);
    const moves = home.supervisor.moves;
    switch (step) {
      case "steer":
        await home.supervisor.steer.steerCrewmate(
          task,
          "Keep the original meter unit in the notes.",
        );
        break;
      case "line wake":
        home.supervisor.watch.deliverJobResult(task, {
          facts: {
            kind: "job-exit",
            to: "crewmate",
            jobId: `${task}-line`,
            command: "pnpm test meter",
            exitCode: 1,
            durationMs: 1_400,
          },
        });
        break;
      case "second move":
        expect((await moveTo(task, to)).ok, context()).toBe(false);
        break;
      case "cancel":
        expect((await moves.cancelComputerMove(task, "captain")).ok, context()).toBe(false);
        break;
      case "model switch":
        expect(
          (
            await moves.switchModel(task, {
              model: offeringKey({ provider: PROVIDER, id: "stub-2" }),
            })
          ).ok,
          context(),
        ).toBe(false);
        break;
      case "account runout":
        expect(
          (
            await moves.switchAccount(task, accountKeyOn(at.deviceId, ACCOUNT), {
              fromLabel: "Meter account",
              queueIfBusy: true,
            })
          ).ok,
          context(),
        ).toBe(false);
        break;
    }
    checkSessions();
    expect(owner(task), context()).toBe(from);
    expect(existsSync(pathOf(task, from)), context()).toBe(true);
  }

  const order = shuffle([...TASKS, ...TASKS], next);
  const actors = [...shuffle(ACTORS, next), ...shuffle(ACTORS, next)];
  for (const [index, task] of order.entries()) {
    const from = owner(task);
    const to = from === "home" ? "work" : "home";
    trace.push(`${task}: ${from} to ${to}`);
    const sourcePath = pathOf(task, from);
    const oldSession = record(task).sessionFile;
    const moveNotices = ended(task).length;
    const mail = firstMateEnds(task).length;
    const oldLines = lineOf(task).length;
    let boundary = false;
    const continueMove = gate();
    const held = async () => {
      boundary = true;
      await continueMove.held;
    };
    const out = home.placed.moveOut.bind(home.placed);
    const into = home.placed.moveIn.bind(home.placed);
    const copy =
      from === "work"
        ? vi.spyOn(home.placed, "moveOut").mockImplementationOnce(async (...args) => {
            await held();
            return out(...args);
          })
        : vi.spyOn(home.placed, "moveIn").mockImplementationOnce(async (...args) => {
            await held();
            return into(...args);
          });
    const removeAt = home.placed.retireMoved.bind(home.placed);
    const removeHere = WorkspaceService.prototype.removeTaskWorktree;
    const retire =
      from === "work"
        ? vi.spyOn(home.placed, "retireMoved").mockImplementation(async (...args) => {
            if (args[1] === task && args[0] === at.deviceId) await beforeRemoval();
            return removeAt(...args);
          })
        : vi
            .spyOn(WorkspaceService.prototype, "removeTaskWorktree")
            .mockImplementation(async function (this: WorkspaceService, ...args) {
              if (args[0].cwd === sourcePath) await beforeRemoval();
              return removeHere.apply(this, args);
            });
    let removals = 0;
    async function beforeRemoval() {
      expect(owner(task), context()).toBe(to);
      expect(record(task).shape?.computer_move?.phase, context()).toBe("retiring");
      expect(existsSync(sourcePath), context()).toBe(true);
      await checkCopy(task, to);
      removals++;
    }
    const promptCount = api.requests.length;
    try {
      expect((await moveTo(task, to)).ok, context()).toBe(true);
      await expect.poll(() => boundary, { timeout: STEP_LIMIT, message: context() }).toBe(true);
      expect(record(task).shape?.computer_move?.phase, context()).toBe("moving");
      if (from === "work") {
        const { seq } = JSON.parse(
          readFileSync(join(at.folders(task).root, "state.json"), "utf8"),
        ) as { seq: number };
        // Rule 1: what the computer the move leaves reports reaches a stay the move holds, so the conversation door refuses it.
        await expect(
          home.placed.answer(at.deviceId, "inf:work:events", {
            task,
            events: [{ seq: seq + 1, at: Date.now(), event: { type: "background_work_changed" } }],
          }),
        ).rejects.toThrow("move to another computer holds its stay");
      }
      for (const step of actors.slice(index * 3, index * 3 + 3))
        await interleave(task, step, from, to);
    } finally {
      continueMove.open();
      copy.mockRestore();
    }
    try {
      await settled(task);
      checkSessions();
      expect(owner(task), context()).toBe(to);
      expect(
        conversations(task).map(([, row]) => row.cwd),
        context(),
      ).toEqual([pathOf(task, to)]);
      expect(record(task).sessionFile, context()).not.toBe(oldSession);
      expect(existsSync(sourcePath), context()).toBe(false);
      if (from === "work") expect(existsSync(at.folders(task).root), context()).toBe(false);
      expect(removals, context()).toBe(1);
      await checkCopy(task, to);
      expect(ended(task).slice(moveNotices), context()).toEqual([{ task }]);
      expect(firstMateEnds(task), context()).toHaveLength(mail);
      expect(
        lineOf(task)
          .slice(oldLines)
          .filter((line) => line.includes("keeps its key, branch, working copy and files")),
        context(),
      ).toHaveLength(1);
      expect(
        api.requests
          .slice(promptCount)
          .some(({ body }) => JSON.stringify(body.messages).includes(landingWords)),
        context(),
      ).toBe(true);
      if (to === "home") {
        await expect(
          home.placed.answer(at.deviceId, "inf:work:report", {
            task,
            callId: `stale-${index}`,
            text: "I finished on my old copy.",
          }),
        ).rejects.toThrow(NO_PLACED_TASK);
      } else if (home.tasks.placement.stayOf(task).stay > 2) {
        // Back on that computer, a report of its stay there before is refused by its number.
        const { stay } = home.tasks.placement.stayOf(task);
        await expect(
          home.placed.answer(at.deviceId, "inf:work:report", {
            task,
            callId: `stale-${index}`,
            stay: stay - 2,
            text: "I finished on my old copy.",
          }),
          context(),
        ).rejects.toThrow(`Refused: this is stay ${stay - 2} of task ${task}, which ended`);
      }
    } finally {
      retire.mockRestore();
    }
  }

  const waiting = order[0] as Task;
  const stays = owner(waiting);
  const target = stays === "home" ? "work" : "home";
  const beforeCancel = ended(waiting).length;
  const review = seedTask(home.tasks, {
    id: "review-meter-copy",
    title: "Review the meter changes",
    status: "completed",
    parentId: waiting,
    shape: { kind: "review" },
  });
  expect((await moveTo(waiting, target)).ok, context()).toBe(true);
  await drain();
  expect(record(waiting).shape?.computer_move?.phase, context()).toBe("waiting");
  trace.push(`restart home with ${waiting} waiting`);
  await drainLanes();
  await at.restartHome(undefined, (fresh) => {
    home = fresh;
    observeHome();
  });
  await at.inReach();
  checkSessions();
  expect(record(waiting).shape?.computer_move?.phase, context()).toBe("waiting");
  trace.push(`cancel ${waiting} after the restart`);
  expect((await home.supervisor.moves.cancelComputerMove(waiting, "captain")).ok, context()).toBe(
    true,
  );
  await expect
    .poll(() => ended(waiting).length, { timeout: STEP_LIMIT, message: context() })
    .toBe(beforeCancel + 1);
  expect(ended(waiting).at(-1), context()).toMatchObject({
    task: waiting,
    stayed: { to: expect.any(String) },
  });
  expect(ended(waiting).at(-1), context()).not.toHaveProperty("stayed.reason");
  expect(owner(waiting), context()).toBe(stays);
  await checkCopy(waiting, stays);
  home.tasks.close(review.id, { status: "dropped", actor: "host", reason: "cancelled" });
  const away = TASKS.find((task) => owner(task) === "work");
  if (!away) throw new Error(`No task on the work computer. ${context()}`);
  const otherReview = seedTask(home.tasks, {
    id: "review-meter-changes",
    title: "Review the meter reading",
    status: "completed",
    parentId: away,
    shape: { kind: "review" },
  });
  const previous = ended(away).length;
  const previousMail = firstMateEnds(away).length;
  expect((await moveTo(away, "home")).ok, context()).toBe(true);
  await drain();
  trace.push(`disconnect the work computer with ${away} waiting`);
  await home.drop();
  expect(home.devices.inReach(at.deviceId), context()).toBe(false);
  expect(record(away).shape?.computer_move?.phase, context()).toBe("waiting");
  checkSessions();
  trace.push(`restart the work computer with ${away} waiting`);
  await at.restartComputer();
  await home.listen();
  await at.inReach();
  checkSessions();
  expect(record(away).shape?.computer_move?.phase, context()).toBe("waiting");
  const create = WorkspaceService.prototype.createTaskWorktree;
  const noSpace = "This disk has no room for the meter worktree";
  const failLanding = vi
    .spyOn(WorkspaceService.prototype, "createTaskWorktree")
    .mockImplementation(async function (this: WorkspaceService, ...args) {
      if (args[0] === away) throw new Error(noSpace);
      return create.apply(this, args);
    });
  try {
    trace.push(`close ${away}'s review; destination cannot create its worktree`);
    home.tasks.close(otherReview.id, { status: "dropped", actor: "host", reason: "cancelled" });
    await home.supervisor.moves.driveComputerMoves();
    await settled(away);
    expect(owner(away), context()).toBe("work");
    expect(existsSync(pathOf(away, "home")), context()).toBe(false);
    expect(ended(away).slice(previous), context()).toEqual([
      { task: away, stayed: { to: "this computer", reason: noSpace } },
    ]);
    expect(firstMateEnds(away).slice(previousMail), context()).toHaveLength(1);
  } finally {
    failLanding.mockRestore();
  }
  checkSessions();
  for (const task of TASKS) await checkCopy(task, owner(task));
  expect(ended(waiting), context()).toHaveLength(beforeCancel + 1 + Number(waiting === away));
  await drainLanes();
  console.info(context());
}, 135_000);
