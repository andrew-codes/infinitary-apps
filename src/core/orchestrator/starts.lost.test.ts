/**
 * A start that loses its computer (INF-5142 part 4) and a task that branches
 * from work kept here starting on a computer that runs work (part 5). The
 * captain's words: "it shouldn't have required any user intervention". Each
 * case drives a real CrewSupervisor through the crew harness
 * (tests/helpers/crewHarness.ts) with one stand-in computer that runs work,
 * whose connection drops where a case says, and reads the record, its
 * timeline and the first mate's wakes.
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import type { DeviceView } from "@shared/devices";
import {
  AUTOMATIC_COMPUTER,
  PLACEMENT_FACTS_ORDER,
  PLACEMENT_FACTS_SINCE,
  type PlacementFacts,
  placementSnapshotSchema,
} from "@shared/placement";
import { describe, expect, it, vi } from "vitest";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import { facts, reading } from "../../../tests/helpers/automaticPlacementWorld";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import {
  orderPolicyOnlyRoute,
  preparePolicyOnlyRoute,
} from "../../../tests/helpers/policyOnlyRouting";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { DeviceOutOfReachError } from "../connection/connection";
import { PI_CONTROL_PROFILE } from "../pi/controlProfile";
import { AutomaticPlacement } from "../placed/automaticPlacement";
import type { ComputerResourceFeed } from "../placed/computerResourceFeed";
import type { CrewMachines } from "../placed/crewMachines";
import { memoryUsedBytes } from "../placed/memoryUsed";
import { PreparationUnknown } from "../placed/placedCopies";
import type { WorkDevices } from "../placed/workDevices";
import { LocalYesRefusal } from "../policy/localYes";
import type { RoutePreview, Router } from "../routing/router";
import type { TaskRecord } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import { checkedOutRefFor } from "../workspace/workspaceService";
import { lostStartLine, lostStepWords } from "./lostStarts";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

const MACHINE = "875ece86-3e09-4c54-a108-15fafad9b31b";
const NAME = "the Mac mini";
// A second computer that runs work, where a source task's work lives.
const SOURCE_MACHINE = "2b0f6a1e-5c3d-4e7f-9a8b-1c2d3e4f5a6b";
const SOURCE_NAME = "the Windows PC";
// A Mac that runs work beside the Mac mini, which Automatic compares with it.
const STUDIO = "c41d7e52-0b4a-4f63-8d2e-5a7b3c9f1e40";
const STUDIO_NAME = "the Mac Studio";
// The words the connection raises when a computer goes mid-request.
const WENT = "The connection to that computer went mid-request.";

/** What `PlacedCopies.prepare` throws when the connection goes before the computer answers. */
const preparationLost = () =>
  new PreparationUnknown(`${NAME} could not confirm this task's working copy: ${WENT}`, {
    cause: new DeviceOutOfReachError(WENT),
  });

/**
 * The route each computer's routing answers for the task, the model the
 * stand-in crewmate opens on.
 */
const mockRoute: RoutePreview = {
  result: { choice: { provider: "fm-mock", id: "mock-1" }, bucket: "high", rule: "R8" },
  reasons: [],
  preferenceRank: 0,
  requiresReasoningWait: false,
};

/**
 * Automatic placement itself, comparing this computer, a Windows PC that
 * cannot run a project held to Apple silicon, with the Mac mini and the Mac
 * Studio, Macs that answer they run it, each with the same captured room.
 * With room alike, Automatic takes the first by id, the Mac mini.
 */
function comparingPlacement(
  tasks: ReturnType<typeof setup>["tasks"],
  repos: ReturnType<typeof setup>["repos"],
  away: ReadonlySet<string>,
): AutomaticPlacement {
  const observation = reading(1);
  if (observation.status !== "sampled") throw new Error("The captured reading is missing.");
  const room = {
    status: "fresh" as const,
    observation,
    ageMs: 0,
    memoryUsedBytes: memoryUsedBytes(observation.memory),
  };
  const macs: DeviceView[] = [
    { id: MACHINE, kind: "work", name: NAME, pairedAt: Date.parse("2026-11-19T18:00:00Z") },
    { id: STUDIO, kind: "work", name: STUDIO_NAME, pairedAt: Date.parse("2026-11-19T18:05:00Z") },
  ];
  const windowsHome: PlacementFacts = {
    system: "windows",
    chip: "x64",
    physicalComputerId: "c".repeat(64),
    tools: { git: "available" },
    projectAccess: "available",
  };
  return new AutomaticPlacement({
    selectors: () => computerSelectors(() => null),
    tasks,
    resources: {
      onSample: () => () => {},
      readCurrent: async () => {},
      snapshot: () => ({
        computers: [null, MACHINE, STUDIO].map((computerId) => ({ computerId, reading: room })),
      }),
      sampledAt: () => undefined,
    } as unknown as ComputerResourceFeed,
    work: {
      onWorkDevice: () => () => {},
      inReach: (id: string) => !away.has(id),
      version: () => ({ contract: PLACEMENT_FACTS_SINCE }),
      ask: async (id: string, order: string) => {
        if (order !== PLACEMENT_FACTS_ORDER) throw new Error(`${id} takes no ${order} here.`);
        return {
          ...facts,
          physicalComputerId: (id === MACHINE ? "b" : "d").repeat(64),
          signIns: { providers: [], accounts: [], quota: null, served: [] },
        };
      },
    } as unknown as WorkDevices,
    devices: () => macs,
    router: {
      prepare: preparePolicyOnlyRoute,
      inOrder: orderPolicyOnlyRoute,
      preview: () => mockRoute,
      commit: (_taskId: string, preview: RoutePreview) => preview.result,
    } as unknown as Router,
    repo: (id) => repos.get(id),
    catalog: () => [],
    running: () => false,
    localFacts: async () => windowsHome,
    home: () => ({ system: windowsHome.system, chip: windowsHome.chip }),
  });
}

/**
 * A harness with computers that run work, and a task on one of them: set
 * to run there, placed there by Automatic (`automatic`), or run here and
 * replacing a task whose live work is on the second computer (`liveSource`).
 * With `compared`, Automatic placement itself chooses between the Mac mini
 * and the Mac Studio (`comparingPlacement`) for a project held to Apple
 * silicon. A computer in `refusing` refuses to open the task's
 * conversation, as one whose person said Not now refuses `inf:session:open`
 * (docs/managed-policy.md, "A yes on this computer"); `opens` names each
 * computer asked to open one.
 */
async function placedTask(
  options: {
    backlog?: boolean;
    branchFrom?: boolean;
    automatic?: boolean;
    compared?: boolean;
    liveSource?: boolean;
    // Another branch the live source's crewmate committed on there.
    checkedOutThere?: string;
    // The captain asked for the strongest model, and only a lower one is served now.
    premiumAsk?: boolean;
  } = {},
) {
  const crew = fakeCrewmate();
  const work = scratchDir("inf5142-worker-");
  const away = new Set<string>();
  const refusing = new Set<string>();
  const opens: string[] = [];
  const nameOf = (id: string) =>
    id === SOURCE_MACHINE ? SOURCE_NAME : id === STUDIO ? STUDIO_NAME : NAME;
  const prepare = vi.fn(async (_machine: string, id: string) => ({
    cwd: work,
    branch: `fm/task-${id}`,
  }));
  const sourceRef = vi.fn(
    async (_machine: string, task: string, _repo: string | null, source: string) =>
      `refs/infinitary/sources/${task}-${source}`,
  );
  const bringBranchHome = vi.fn(async (): Promise<string | undefined> => undefined);
  const machines = {
    computers: () => (options.compared ? [MACHINE, STUDIO] : [MACHINE, SOURCE_MACHINE]),
    nameOf,
    placeOf: (id: string) => {
      const who = nameOf(id);
      return { who, where: `on ${who}` };
    },
    ready: (id: string) => !away.has(id),
    signInsOf: async () => null,
    served: async () => undefined,
    signInWait: () => undefined,
    accountOf: () => undefined,
    cutOffOf: () => undefined,
    servingAccount: () => undefined,
    takesCheckDeclarations: () => true,
    folders: () => ({
      work,
      sessions: join(work, "sessions"),
      evidence: join(work, "evidence"),
      temp: join(work, "temp"),
    }),
    prepare,
    bringBranchHome,
    // Without a branch named, it names no checkout, as a computer older than that answer does.
    checkedOut: async () =>
      options.checkedOutThere
        ? { branch: options.checkedOutThere, head: "4f80358a3c1e9d2b7f6a5e4d3c2b1a0f9e8d7c6b" }
        : null,
    factories: (machine: string) => ({
      pi: {
        backend: "pi",
        controlProfile: PI_CONTROL_PROFILE,
        open: async () => {
          opens.push(machine);
          if (refusing.has(machine))
            throw new LocalYesRefusal({
              kind: "local-yes",
              state: "refused",
              computer: nameOf(machine),
            });
          return crew;
        },
      },
    }),
    sourceFile: async (_m: string, _id: string, name: string) => join(work, name),
    sourceRef,
    install: async () => ({ outcome: "skipped" }),
  } as unknown as CrewMachines;
  let order = 0;
  let compared: AutomaticPlacement | undefined;
  const comparing = {
    choose: (...args: Parameters<AutomaticPlacement["choose"]>) =>
      (compared as AutomaticPlacement).choose(...args),
    refusedThere: (...args: Parameters<AutomaticPlacement["refusedThere"]>) =>
      (compared as AutomaticPlacement).refusedThere(...args),
  };
  const standIn = {
    // As Automatic does: commit the choice once, and keep it while it is not ended.
    choose: async (record: TaskRecord) => {
      h.tasks.placement.commitPlacement(record.id, () =>
        placementSnapshotSchema.parse({
          version: 1,
          at: Date.parse("2026-11-19T20:40:00Z"),
          computerId: MACHINE,
          computerName: NAME,
          physicalComputerId: "b".repeat(64),
          orderId: `order-${++order}`,
          demand: { cpu: 0.5, memoryBytes: 2 * 1024 ** 3 },
          model: { provider: "fm-mock", id: "mock-1" },
          acceptedFallback: false,
          requirements: { tools: [] },
          candidateCount: 1,
          candidates: [],
        }),
      );
      return {
        computerId: MACHINE,
        routed: { choice: { provider: "fm-mock", id: "mock-1" }, bucket: "high", rule: "R8" },
      };
    },
    refusedThere: vi.fn(),
  } as unknown as Pick<AutomaticPlacement, "choose" | "refusedThere">;
  const automatic = options.compared ? comparing : standIn;
  const h = setup(crew, {
    machines,
    ...(options.automatic ? { automatic } : {}),
    ...(options.premiumAsk
      ? {
          routeResult: {
            choice: { provider: "fm-mock", id: "mock-1" },
            bucket: "premium" as const,
            servedBucket: "high" as const,
            rule: "R0" as const,
          },
        }
      : {}),
  });
  const path = scratchDir("inf5142-repo-");
  execFileSync("git", ["-C", path, "init", "--initial-branch=main"], { stdio: "ignore" });
  // An origin makes the scratch project one a computer that runs work can take; no network call follows.
  execFileSync(
    "git",
    ["-C", path, "remote", "add", "origin", "https://github.com/infinitary-labs/example.git"],
    { stdio: "ignore" },
  );
  const repo = (await h.repos.setup({ kind: "adopt", path, name: "example" })).repo;
  if (options.automatic) h.repos.setRunsOn(repo.id, AUTOMATIC_COMPUTER);
  if (options.compared) {
    h.repos.configure(repo.id, { placementRequirements: { systems: ["macos"], chips: ["arm64"] } });
    compared = comparingPlacement(h.tasks, h.repos, away);
  }
  // Work kept on this Mac: a working copy here with its branch.
  const source = options.branchFrom
    ? seedTask(h.tasks, {
        id: "5142bbbb",
        title: "Source work",
        repoId: repo.id,
        prompt: "p",
        status: "completed",
        worktreeDir: "/kept/here",
        branch: "fm/task-source",
      })
    : undefined;
  const task = seedTask(h.tasks, {
    id: "5142aaaa",
    title: "Placed work",
    repoId: repo.id,
    prompt: "do the placed work",
    status: "queued",
    startPolicy: options.backlog ? "on-request" : "when-ready",
    shape: {
      kind: "chore",
      deliverable: "change",
      ...(source ? { branch_from: source.key } : {}),
      ...(options.premiumAsk ? { premium_ask: true } : {}),
    },
  });
  // Live work on the second computer that this task, run here, replaces.
  if (options.liveSource) {
    const live = seedTask(h.tasks, {
      id: "5142dddd",
      title: "Live work",
      repoId: repo.id,
      prompt: "p",
      status: "completed",
      deviceId: SOURCE_MACHINE,
      worktreeDir: "/live/there",
      branch: "fm/task-live",
      shape: { kind: "chore", deliverable: "change" },
    });
    h.tasks.close(live.id, { status: "dropped", reason: "cancelled", actor: "host" });
    h.tasks.graph.link(live.id, task.id, "replaced-by", "firstmate");
  } else if (!options.automatic)
    h.tasks.updateFields(task.id, { runsOn: { ask: MACHINE, words: NAME } }, "firstmate");
  return {
    ...h,
    crew,
    prepare,
    sourceRef,
    bringBranchHome,
    away,
    refusing,
    opens,
    repo,
    source,
    automatic,
    taskId: task.id,
  };
}

const failedWakes = (ops: string[]) => ops.filter((op) => op.includes("could not start"));
const heardOf = (ops: string[], taskId: string) => ops.filter((op) => op.includes(taskId));

describe("a start that loses its computer", () => {
  it("goes back in line without a word to the first mate, and starts by itself on the next sweep", async () => {
    const h = await placedTask();
    h.prepare.mockRejectedValueOnce(new DeviceOutOfReachError(WENT));
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    expect(h.tasks.get(h.taskId)).toMatchObject({
      status: "open",
      gate: null,
      startPolicy: "when-ready",
      deviceId: MACHINE,
    });
    expect(h.tasks.timeline(h.taskId).map((event) => event.text)).toContain(
      lostStartLine(NAME, "working-copy"),
    );
    expect(failedWakes(h.ops)).toEqual([]);
    // Ready for the sweep a returning computer runs.
    expect(h.tasks.graph.listReady().map((ready) => ready.id)).toContain(h.taskId);
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    await tick();
    expect(h.tasks.get(h.taskId)?.status).toBe("active");
    expect(h.prepare).toHaveBeenCalledTimes(2);
    expect(h.crew.promptCalls).toHaveLength(1);
    expect(heardOf(h.ops, h.taskId)).toEqual([]);
  });

  it("tells the first mate once, naming the step, when it is lost twice at the same step", async () => {
    const h = await placedTask();
    h.prepare.mockRejectedValue(new DeviceOutOfReachError(WENT));
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    await h.supervisor.starts.dispatchQueuedTask(h.taskId).catch(() => {});
    const record = h.tasks.get(h.taskId);
    expect(record).toMatchObject({ status: "open", startedAt: null });
    expect(record?.startNotice).toContain(
      `went out of reach twice ${lostStepWords("working-copy")}`,
    );
    const wakes = failedWakes(h.ops);
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toContain(lostStepWords("working-copy"));
  });

  it("goes back in line again when the second loss is at a later step", async () => {
    const h = await placedTask({ branchFrom: true });
    h.prepare.mockRejectedValueOnce(new DeviceOutOfReachError(WENT));
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    // The loss arrives as the cause of the step's own error.
    h.sourceRef.mockRejectedValueOnce(
      new Error("Could not carry the work", { cause: new DeviceOutOfReachError(WENT) }),
    );
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    expect(h.tasks.get(h.taskId)?.status).toBe("open");
    expect(h.tasks.timeline(h.taskId).map((event) => event.text)).toContain(
      lostStartLine(NAME, "brief"),
    );
    expect(failedWakes(h.ops)).toEqual([]);
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    await tick();
    expect(h.tasks.get(h.taskId)?.status).toBe("active");
  });

  it("keeps the go of a start from the backlog", async () => {
    const h = await placedTask({ backlog: true });
    h.prepare.mockRejectedValueOnce(new DeviceOutOfReachError(WENT));
    await h.supervisor.starts.startQueuedNow(h.taskId, {
      audience: "captain",
      from: "task-card",
      direct: true,
    });
    await tick();
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.status).toBe("open"));
    expect(h.tasks.get(h.taskId)?.startPolicy).toBe("when-ready");
    expect(h.tasks.graph.listReady().map((ready) => ready.id)).toContain(h.taskId);
    expect(failedWakes(h.ops)).toEqual([]);
  });

  it("keeps a Start past the reasoning wait past it when it starts again", async () => {
    // Run here, so this Mac's routing reads the captain's ask; its brief reads the other computer.
    const h = await placedTask({ premiumAsk: true, backlog: true, liveSource: true });
    h.bringBranchHome.mockRejectedValueOnce(new DeviceOutOfReachError(WENT));
    // The captain's Start on a lower model than asked, through the first mate's start_now.
    await h.supervisor.starts.startBehind(h.taskId, {
      ignoreAsk: true,
      requested: { by: "captain", from: "task-card" },
    });
    expect(h.tasks.get(h.taskId)).toMatchObject({ status: "open", gate: null });
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    await tick();
    expect(h.tasks.get(h.taskId)?.status).toBe("active");
    expect(h.bringBranchHome).toHaveBeenCalledTimes(2);
  });

  it("waits no more for a computer it no longer runs on", async () => {
    const h = await placedTask();
    h.prepare.mockRejectedValueOnce(new DeviceOutOfReachError(WENT));
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    h.away.add(MACHINE);
    h.tasks.updateFields(
      h.taskId,
      { runsOn: { ask: SOURCE_MACHINE, words: SOURCE_NAME } },
      "firstmate",
    );
    h.supervisor.placement.runsOnChanged(h.taskId);
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    await tick();
    expect(h.tasks.get(h.taskId)?.status).toBe("active");
    expect(h.prepare).toHaveBeenLastCalledWith(
      SOURCE_MACHINE,
      h.taskId,
      h.repo.id,
      undefined,
      expect.any(String),
    );
  });

  it("is not a loss when the computer answered with a refusal", async () => {
    const h = await placedTask();
    h.prepare.mockRejectedValueOnce(new Error("a branch named 'fm/task-x' already exists"));
    await h.supervisor.starts.dispatchQueuedTask(h.taskId).catch(() => {});
    expect(h.tasks.get(h.taskId)?.startPolicy).toBe("on-request");
    expect(failedWakes(h.ops)).toHaveLength(1);
  });
});

describe("a task that branches from work kept here", () => {
  // Outside request #1316: the work computer must start from the carried commit, not its default branch.
  it("starts a discarded change again from its one carried save, with the clean-copy guard", async () => {
    const h = await placedTask();
    const old = seedTask(h.tasks, {
      id: "old-chart",
      title: "Chart the harbour",
      status: "idle",
      repoId: h.repo.id,
      shape: { kind: "chore", deliverable: "change" },
    });
    h.tasks.close(old.id, { status: "dropped", reason: "discarded", actor: "captain" });
    h.tasks.placement.markWorkspaceRemoved(old.id);
    const ref = `refs/infinitary/kept/${old.id}`;
    h.tasks.note(old.id, "working copy removed; its work is saved", {
      news: false,
      data: { saved: { ref } },
    });
    const fresh = h.tasks.starts.startAgain(old.id, {
      id: "new-chart",
      actor: "captain",
      shape: { kind: "chore", deliverable: "change" },
    });
    h.tasks.updateFields(fresh.id, { runsOn: { ask: MACHINE, words: NAME } }, "firstmate");
    await h.supervisor.starts.dispatchQueuedTask(fresh.id);
    await tick();
    expect(h.sourceRef).toHaveBeenCalledExactlyOnceWith(MACHINE, fresh.id, h.repo.id, old.id, ref);
    const brief = h.crew.promptCalls[0];
    expect(brief).toContain(`git reset --hard refs/infinitary/sources/${fresh.id}-${old.id}`);
    expect(brief).toContain("never reset: stop and report");
  });

  it("starts on a computer that runs work with that work carried across", async () => {
    const h = await placedTask({ branchFrom: true });
    const source = h.source;
    if (!source) throw new Error("the case seeds a source");
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    await tick();
    expect(h.tasks.get(h.taskId)?.status).toBe("active");
    expect(h.sourceRef).toHaveBeenCalledWith(
      MACHINE,
      h.taskId,
      h.repo.id,
      source.id,
      "fm/task-source",
    );
    const carried = `refs/infinitary/sources/${h.taskId}-${source.id}`;
    expect(h.crew.promptCalls[0]).toContain(`git reset --hard ${carried}`);
  });

  /** Work closed here whose branch just went, and a queued task of `builds` that runs elsewhere. */
  function besideAClose(
    h: Awaited<ReturnType<typeof placedTask>>,
    builds: (key: string) => { branch_from?: string; merge_from?: string[]; basis?: string },
    saves: boolean,
  ) {
    const git = (...args: string[]) =>
      execFileSync(
        "git",
        ["-C", h.repo.path, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
        { encoding: "utf8" },
      ).trim();
    git("commit", "--allow-empty", "--quiet", "-m", "feat: cap the meter");
    const saved = git("rev-parse", "HEAD");
    const source = seedTask(h.tasks, {
      id: "5142cccc",
      title: "Cap the meter",
      repoId: h.repo.id,
      status: "completed",
      worktreeDir: "/closing/here",
      branch: "fm/task-gone",
      outcome: "Capped the meter.",
      shape: { kind: "chore", deliverable: "change" },
    });
    h.tasks.close(source.id, { status: "done", reason: "finished", actor: "host" });
    const ref = `refs/infinitary/kept/${source.id}`;
    vi.spyOn(h.supervisor.settling.closing, "workspaceRetired").mockImplementation(async () => {
      if (saves) git("update-ref", ref, saved);
      h.tasks.placement.markWorkspaceRemoved(source.id);
      h.tasks.note(source.id, saves ? "its work is saved" : "nothing to save", {
        news: false,
        ...(saves ? { data: { saved: { ref } } } : {}),
      });
    });
    const task = seedTask(h.tasks, {
      id: "5142eeee",
      title: "Polish the meter",
      repoId: h.repo.id,
      prompt: "polish it",
      status: "queued",
      startPolicy: "when-ready",
      shape: { kind: "chore", deliverable: "change", ...builds(source.key) },
    });
    h.tasks.updateFields(task.id, { runsOn: { ask: MACHINE, words: NAME } }, "firstmate");
    return { source, task, saved };
  }

  // INF-20218's review: a close deletes the branch once the work is saved, and
  // asking that computer what it holds leaves time for one, so the commit crosses.
  it.each([
    { how: "branches from", builds: (key: string) => ({ branch_from: key }) },
    { how: "combines", builds: (key: string) => ({ merge_from: [key] }) },
    { how: "is built on", builds: (key: string) => ({ basis: key }) },
  ])("carries the saved commit of work it $how whose branch just went", async ({ builds }) => {
    const h = await placedTask();
    const { source, task, saved } = besideAClose(h, builds, true);
    await h.supervisor.starts.dispatchQueuedTask(task.id);
    await tick();
    expect(h.sourceRef).toHaveBeenCalledExactlyOnceWith(
      MACHINE,
      task.id,
      h.repo.id,
      source.id,
      saved,
    );
    expect(h.crew.promptCalls[0]).toContain(`refs/infinitary/sources/${task.id}-${source.id}`);
  });

  it("starts with nothing carried when the work it is built on closed with nothing to save", async () => {
    const h = await placedTask();
    const { task } = besideAClose(h, (key) => ({ basis: key }), false);
    await h.supervisor.starts.dispatchQueuedTask(task.id);
    await tick();
    expect(h.tasks.get(task.id)?.status).toBe("active");
    expect(h.sourceRef).not.toHaveBeenCalled();
  });

  it("is told nothing of that work when it starts on an approved version instead", async () => {
    const h = await placedTask({ branchFrom: true });
    const source = h.source;
    if (!source) throw new Error("the case seeds a source");
    // Its branch_from work is no longer here to carry; the approved version wins all the same.
    h.tasks.placement.setDevice(source.id, SOURCE_MACHINE);
    // An earlier part's approved version, whose working copy is on the computer this task runs on.
    vi.spyOn(h.tasks.graph, "approvedBase").mockImplementation((record) =>
      record.id === h.taskId
        ? {
            task: { ...source, deviceId: MACHINE },
            branch: "fm/task-approved",
            head: "a".repeat(40),
            carried: new Set<string>(),
          }
        : undefined,
    );
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    await tick();
    expect(h.tasks.get(h.taskId)?.status).toBe("active");
    expect(h.sourceRef).not.toHaveBeenCalled();
    expect(h.crew.promptCalls[0]).not.toContain("git reset --hard");
  });

  it("goes back in line when the computer goes while the work is carried", async () => {
    const h = await placedTask({ branchFrom: true });
    h.sourceRef.mockRejectedValueOnce(new DeviceOutOfReachError(WENT));
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    expect(h.tasks.get(h.taskId)).toMatchObject({ status: "open", startPolicy: "when-ready" });
    expect(failedWakes(h.ops)).toEqual([]);
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    await tick();
    expect(h.tasks.get(h.taskId)?.status).toBe("active");
    // The working copy there is reused, not made again.
    expect(h.sourceRef).toHaveBeenCalledTimes(2);
  });
});

describe("a start Automatic placed that loses its computer", () => {
  it("keeps its order through two losses at the same step, tells the first mate once, and Start reconciles that order", async () => {
    const h = await placedTask({ automatic: true });
    h.prepare.mockRejectedValueOnce(preparationLost());
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    // The first loss: back in line, checking what that computer made.
    expect(h.tasks.get(h.taskId)).toMatchObject({ status: "open", deviceId: MACHINE });
    expect(h.tasks.starts.startAttemptOf(h.taskId)?.phase).toBe("checking");
    const placement = h.tasks.get(h.taskId)?.placement;
    expect(placement?.snapshot.orderId).toBe("order-1");
    expect(placement?.reservation).not.toBe("ended");
    expect(heardOf(h.ops, h.taskId)).toEqual([]);

    h.prepare.mockRejectedValueOnce(preparationLost());
    await h.supervisor.starts.dispatchQueuedTask(h.taskId).catch(() => {});
    const wakes = failedWakes(h.ops);
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toContain(`went out of reach twice ${lostStepWords("working-copy")}`);
    expect(h.tasks.get(h.taskId)?.placement).toMatchObject({
      snapshot: { orderId: "order-1" },
    });
    expect(h.tasks.get(h.taskId)?.placement?.reservation).not.toBe("ended");
    // Its working copy there may exist, so Runs on names the computer it keeps.
    expect(h.supervisor.placement.runsOnRefusal(h.taskId, SOURCE_MACHINE)).toBe(
      `${h.tasks.get(h.taskId)?.key} "Placed work" keeps the computer its last start chose, so it starts on ${NAME}.`,
    );

    await h.supervisor.starts.startQueuedNow(h.taskId, {
      audience: "captain",
      from: "task-card",
      direct: true,
    });
    await tick();
    expect(h.tasks.get(h.taskId)?.status).toBe("active");
    expect(h.tasks.get(h.taskId)?.placement?.snapshot.orderId).toBe("order-1");
    expect(h.prepare).toHaveBeenCalledTimes(3);
    expect(failedWakes(h.ops)).toHaveLength(1);
  });

  it("keeps its first loss through an unconfirmed reply, so the second loss is still told once", async () => {
    const h = await placedTask({ automatic: true });
    h.prepare.mockRejectedValueOnce(preparationLost());
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    // The computer answered, but nothing confirmed the working copy.
    h.prepare.mockRejectedValueOnce(
      new PreparationUnknown(`${NAME} could not confirm this task's working copy.`),
    );
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    expect(h.tasks.get(h.taskId)?.status).toBe("open");
    expect(failedWakes(h.ops)).toEqual([]);
    h.prepare.mockRejectedValueOnce(preparationLost());
    await h.supervisor.starts.dispatchQueuedTask(h.taskId).catch(() => {});
    const wakes = failedWakes(h.ops);
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toContain(`went out of reach twice ${lostStepWords("working-copy")}`);
  });

  it("keeps a delegated backlog Start's go when its computer is back before the start settles", async () => {
    const h = await placedTask({ automatic: true, backlog: true });
    h.prepare.mockRejectedValueOnce(preparationLost());
    // The first mate's start_now on the captain's Start, run behind its answer;
    // the computer is back in reach by the time it settles.
    await h.supervisor.starts.startBehind(h.taskId, {
      ignoreAsk: true,
      requested: { by: "captain", from: "task-card" },
    });
    expect(h.tasks.get(h.taskId)).toMatchObject({
      status: "open",
      startPolicy: "when-ready",
      startNotice: null,
    });
    expect(heardOf(h.ops, h.taskId)).toEqual([]);
    // The next sweep starts it, and it is a started backlog task again.
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    await tick();
    expect(h.tasks.get(h.taskId)).toMatchObject({ status: "active", startPolicy: "on-request" });
    expect(heardOf(h.ops, h.taskId)).toEqual([]);
  });
});

/**
 * INF-16076's approved plan, part failed-start-frees-place: INF-15839 and
 * INF-15841 were refused before anything was prepared, yet Automatic's
 * choice outlived the failure, so Runs on and a move were both refused and
 * the next start was bound to the computer that refused it.
 */
describe("an Automatic start refused before it prepared anything", () => {
  it("lets the choice go, so Runs on and the next start may name another computer", async () => {
    const h = await placedTask({ automatic: true });
    const base = seedTask(h.tasks, {
      id: "15804aaa",
      title: "Approved base",
      repoId: h.repo.id,
      prompt: "p",
      status: "completed",
      deviceId: SOURCE_MACHINE,
      worktreeDir: "/base/there",
      branch: "fm/task-base",
    });
    // The part starts on that base's approved version, whose working copy is on the second computer.
    vi.spyOn(h.tasks.graph, "approvedBase").mockImplementation((record) =>
      record.id === h.taskId
        ? { task: base, branch: "fm/task-base", head: "a".repeat(40), carried: new Set<string>() }
        : undefined,
    );
    await h.supervisor.starts.dispatchQueuedTask(h.taskId).catch(() => {});
    const failed = h.tasks.get(h.taskId);
    expect(failed).toMatchObject({
      status: "open",
      startPolicy: "on-request",
      placement: null,
      deviceId: null,
    });
    expect(failed?.startNotice).toContain("whose working copy is on another computer");
    expect(h.prepare).not.toHaveBeenCalled();

    const move = await h.supervisor.moves.requestComputerMove(
      h.taskId,
      SOURCE_MACHINE,
      "firstmate",
    );
    expect(move.ok).toBe(false);
    expect(move.text).not.toContain("only started work moves");
    expect(move.text).toContain("has not started");
    expect(h.supervisor.placement.runsOnRefusal(h.taskId, SOURCE_MACHINE)).toBeUndefined();
    h.tasks.updateFields(
      h.taskId,
      { runsOn: { ask: SOURCE_MACHINE, words: SOURCE_NAME } },
      "firstmate",
    );
    h.supervisor.placement.runsOnChanged(h.taskId);
    expect(h.tasks.get(h.taskId)?.deviceId).toBe(SOURCE_MACHINE);
  });
});

describe("a start whose brief reads from another computer", () => {
  it("hands on the other branch the source's crewmate committed on there, brought home to the source's own ref for it (INF-6378)", async () => {
    const h = await placedTask({ liveSource: true, checkedOutThere: "fm/task-live-dev" });
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    await tick();
    expect(h.tasks.get(h.taskId)?.status).toBe("active");
    expect(h.bringBranchHome).toHaveBeenCalledWith("5142dddd", true, "fm/task-live-dev");
    const brief = h.crew.promptCalls[0] ?? "";
    expect(brief).toContain(
      `Its starting work has been copied into this repository at ${checkedOutRefFor("5142dddd")}`,
    );
    expect(brief).not.toContain("Its work is on branch fm/task-live");
  });

  it("waits for that computer across sweeps and starts by itself once it is back", async () => {
    const h = await placedTask({ liveSource: true });
    // The source computer goes while its work is read, as a connection does.
    h.bringBranchHome.mockRejectedValueOnce(new DeviceOutOfReachError(WENT));
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    expect(h.tasks.get(h.taskId)).toMatchObject({ status: "open", startPolicy: "when-ready" });
    expect(h.tasks.timeline(h.taskId).map((event) => event.text)).toContain(
      lostStartLine(SOURCE_NAME, "brief"),
    );
    // Away across a sweep: nothing tries the start, so nothing spends its second loss.
    h.away.add(SOURCE_MACHINE);
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    expect(h.bringBranchHome).toHaveBeenCalledTimes(1);
    expect(h.tasks.get(h.taskId)?.status).toBe("open");
    h.away.delete(SOURCE_MACHINE);
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    await tick();
    expect(h.tasks.get(h.taskId)?.status).toBe("active");
    expect(h.bringBranchHome).toHaveBeenCalledTimes(2);
    expect(heardOf(h.ops, h.taskId)).toEqual([]);
  });

  it("waits no more once its brief no longer reads that source", async () => {
    const h = await placedTask({ liveSource: true });
    h.bringBranchHome.mockRejectedValueOnce(new DeviceOutOfReachError(WENT));
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    h.away.add(SOURCE_MACHINE);
    // It no longer replaces that task, so its brief reads nothing there.
    h.tasks.graph.unlink("5142dddd", h.taskId, "replaced-by", "firstmate");
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    await tick();
    expect(h.tasks.get(h.taskId)?.status).toBe("active");
    expect(h.bringBranchHome).toHaveBeenCalledTimes(1);
    expect(heardOf(h.ops, h.taskId)).toEqual([]);
  });
});

/**
 * INF-10846's approved plan: a computer whose own policy asks for a yes
 * refuses its home's orders until the person there answers. While it waits,
 * the task goes back in line reading "Waiting for a yes on" that computer;
 * after Not now, Automatic placement chooses another computer for it. A task
 * named for that computer waits in the backlog after Not now until the
 * captain starts it (the captain's choice on the review of INF-10846: "Hold
 * that task after Not now until you start or move it").
 */
describe("a start on a computer that waits for its person's yes", () => {
  const refusal = (state: "waiting" | "refused") =>
    new LocalYesRefusal({ kind: "local-yes", state, computer: NAME });

  it("goes back in line saying it waits for a yes there, and starts once the yes comes", async () => {
    const h = await placedTask();
    h.prepare.mockRejectedValueOnce(refusal("waiting"));
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    expect(h.tasks.get(h.taskId)).toMatchObject({ status: "open", startedAt: null });
    const last = h.tasks.timeline(h.taskId).at(-1);
    expect(last?.text).toBe(`Waiting for a yes on ${NAME}.`);
    expect(last?.data).toEqual({ said: { m: "localYesWaitingOn", a: { computer: NAME } } });
    expect(failedWakes(h.ops)).toEqual([]);

    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    await tick();
    expect(h.tasks.get(h.taskId)?.status).toBe("active");
    expect(h.crew.promptCalls).toHaveLength(1);
  });

  /**
   * INF-16148: after Not now, Automatic kept its choice of that computer,
   * left that computer out of the next comparison, then found the computer
   * it chose missing and waited, so the task never started anywhere.
   */
  it("after Not now, starts on another computer Automatic compares, asking that computer nothing more", async () => {
    const h = await placedTask({ automatic: true, compared: true });
    h.refusing.add(MACHINE);
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    expect(h.opens).toEqual([MACHINE]);
    expect(h.tasks.get(h.taskId)).toMatchObject({ status: "open", startedAt: null });
    expect(h.tasks.timeline(h.taskId).at(-1)?.text).toBe(`Not now, said the person at ${NAME}.`);

    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    await tick();
    expect(h.tasks.get(h.taskId)).toMatchObject({ status: "active", deviceId: STUDIO });
    expect(h.tasks.get(h.taskId)?.placement?.snapshot.computerId).toBe(STUDIO);
    expect(h.prepare.mock.calls.map(([machine]) => machine)).toEqual([MACHINE, STUDIO]);
    expect(h.opens).toEqual([MACHINE, STUDIO]);
    expect(h.crew.promptCalls).toHaveLength(1);
  });

  it("after Not now, holds a task named for that computer in the backlog until the captain starts it", async () => {
    const h = await placedTask();
    h.prepare.mockRejectedValueOnce(refusal("refused"));
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    expect(h.tasks.get(h.taskId)).toMatchObject({
      status: "open",
      startedAt: null,
      startPolicy: "on-request",
    });
    const last = h.tasks.timeline(h.taskId).at(-1);
    expect(last?.text).toBe(
      `Not now, said the person at ${NAME}. This task waits in the backlog until you start it.`,
    );
    expect(last?.data).toMatchObject({ said: { m: "localYesHeldOn", a: { computer: NAME } } });
    // Nothing starts it on its own, so the person there is not asked again.
    expect(h.tasks.graph.listReady().map((row) => row.id)).not.toContain(h.taskId);
    expect(failedWakes(h.ops)).toEqual([]);

    // The captain's Start puts it back in line, and it starts.
    expect(h.tasks.starts.setQueued(h.taskId, "queue-task", { actor: "captain" })).toMatchObject({
      ok: true,
      changed: true,
    });
    expect(h.tasks.graph.listReady().map((row) => row.id)).toContain(h.taskId);
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    await tick();
    expect(h.tasks.get(h.taskId)?.status).toBe("active");
  });

  it("keeps a task started inside a standing Not now in line until its person is asked", async () => {
    const h = await placedTask();
    h.prepare.mockRejectedValueOnce(refusal("refused"));
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    expect(h.tasks.get(h.taskId)?.startPolicy).toBe("on-request");

    // The captain starts it while that Not now still stands there, which refuses it unasked.
    h.tasks.starts.setQueued(h.taskId, "queue-task", { actor: "captain" });
    h.prepare.mockRejectedValueOnce(refusal("refused"));
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    expect(h.tasks.get(h.taskId)).toMatchObject({ status: "open", startPolicy: "when-ready" });
    expect(h.tasks.timeline(h.taskId).at(-1)?.text).toBe(`Waiting for a yes on ${NAME}.`);
    expect(h.tasks.graph.listReady().map((row) => row.id)).toContain(h.taskId);

    // It ends and the person is asked; a Not now to that ask holds it in the backlog again.
    h.prepare.mockRejectedValueOnce(refusal("waiting"));
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    h.prepare.mockRejectedValueOnce(refusal("refused"));
    await h.supervisor.starts.dispatchQueuedTask(h.taskId);
    expect(h.tasks.get(h.taskId)).toMatchObject({ status: "open", startPolicy: "on-request" });
    expect(h.tasks.timeline(h.taskId).at(-1)?.text).toBe(
      `Not now, said the person at ${NAME}. This task waits in the backlog until you start it.`,
    );
  });

  /**
   * A bounded check of the same rule on the real host: every sequence of one
   * or two of the events that start or wake a task - the gate sweep that
   * starts ready tasks, an idle pass, the inbox sweep and the first mate's
   * steer - after Not now asks that computer nothing, until the captain's
   * Start puts it back in line and the gate sweep starts it.
   */
  const events: [string, (h: Awaited<ReturnType<typeof placedTask>>) => Promise<unknown>][] = [
    ["gate sweep", (h) => h.supervisor.watch.sweepGates(Date.now())],
    ["idle pass", async (h) => h.supervisor.watch.reconcileIdle(Date.now())],
    ["inbox sweep", (h) => h.supervisor.watch.sweepInbox(Date.now())],
    // A task held in the backlog takes no steer: the refusal says so, and
    // nothing reaches the computer. One waiting in line keeps the words for
    // its start, and one an earlier event started takes them where it runs.
    [
      "first mate's steer",
      async (h) => {
        const steered = h.supervisor.steer.steerCrewmate(h.taskId, "First mate: check the gauge.");
        const task = h.tasks.get(h.taskId);
        if (task?.status === "open" && task.startPolicy === "on-request")
          await expect(steered).rejects.toThrow("no longer steerable");
        else await steered;
      },
    ],
  ];
  const cases = [
    ...events.map((event) => [event]),
    ...events.flatMap((first) => events.map((second) => [first, second])),
  ];
  it.each(cases.map((sequence) => [sequence.map(([name]) => name).join(", then "), sequence]))(
    "after Not now, asks that computer nothing for a task named for it until the captain's Start: %s",
    async (_name, sequence) => {
      const h = await placedTask();
      h.prepare.mockRejectedValueOnce(refusal("refused"));
      await h.supervisor.starts.dispatchQueuedTask(h.taskId);
      const asked = h.prepare.mock.calls.length;
      for (const [, run] of sequence) {
        await run(h);
        await tick();
      }
      expect(h.prepare.mock.calls).toHaveLength(asked);
      expect(h.tasks.get(h.taskId)).toMatchObject({ status: "open", startPolicy: "on-request" });

      h.tasks.starts.setQueued(h.taskId, "queue-task", { actor: "captain" });
      await h.supervisor.watch.sweepGates(Date.now());
      await tick();
      expect(h.prepare.mock.calls.length).toBeGreaterThan(asked);
      expect(h.tasks.get(h.taskId)?.status).toBe("active");
    },
  );

  /**
   * A bounded check of the Automatic rule on the real host and the real
   * Automatic placement (INF-16148, docs/managed-policy.md): every sequence
   * of one or two of the same events after Not now, then the gate sweep,
   * asks the Mac mini nothing more and starts the task on the Mac Studio.
   */
  it.each(cases.map((sequence) => [sequence.map(([name]) => name).join(", then "), sequence]))(
    "after Not now, asks that computer nothing more for an Automatic task and starts it on another: %s",
    async (_name, sequence) => {
      const h = await placedTask({ automatic: true, compared: true });
      h.refusing.add(MACHINE);
      await h.supervisor.starts.dispatchQueuedTask(h.taskId);
      expect(h.opens).toEqual([MACHINE]);
      for (const [, run] of sequence) {
        await run(h);
        await tick();
      }
      await h.supervisor.watch.sweepGates(Date.now());
      await tick();
      expect(h.prepare.mock.calls.filter(([machine]) => machine === MACHINE)).toHaveLength(1);
      expect(h.opens.filter((machine) => machine === MACHINE)).toHaveLength(1);
      expect(h.tasks.get(h.taskId)).toMatchObject({ status: "active", deviceId: STUDIO });
    },
  );
});
