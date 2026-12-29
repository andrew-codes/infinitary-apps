import { type BatchChange, EMPTY_BATCH_RECORD } from "@shared/batches";
import { expect, it, vi } from "vitest";
import { BatchHostForge } from "../../../tests/helpers/batchHost";
import { AT, change, host, PARSER, run, write } from "../../../tests/helpers/combineHost";
import { standingApproval } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { combine } from "../batches/combine";
import { openInMemoryDatabase } from "../storage/db";
import { InboxStore } from "../storage/inboxStore";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { RepoRegistry } from "../workspace/repoRegistry";
import { seedProject } from "../workspace/seedProject";
import { recordUnpushed, unpushedCommits } from "./checkedOutHead";
import { DependencySteers } from "./idleDependencySteers";
import { createOwnBatches } from "./ownBatches";
import { admittedStack, originalStackBase, stackReplayFor } from "./stackApproval";

vi.mock("../utilityQos", async (original) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(original),
);
vi.setConfig({ testTimeout: 25_000 });

// Intent: the approved host-apply plan preserves the exact child permission and sends one usable recovery across restarts only when the stack cannot travel together.
it.each(["unchanged", "changed", "clash"] as const)(
  "retains the approved child after two batch-owner starts: %s",
  async (mode) => {
    const at = host(),
      db = openInMemoryDatabase(),
      tasks = new TaskService({ db, strict: true });
    const url = "https://github.com/acme/meter.git";
    run(at.home, "config", `url.${at.bare}.insteadOf`, url);
    const repos = new RepoRegistry(db, at.home);
    const project = seedProject(db, {
      id: "meter",
      name: "Meter",
      path: at.home,
      origin: url,
      delivery: "queue-pr",
    });
    const repo = () => repos.get(project.id)!;
    const base = run(at.work, "rev-parse", "main");
    const parent = change(at, PARSER);
    const child = change(at, {
      taskId: "csv",
      title: "feat: export CSV",
      files: { "src/csv.ts": "export const csv = true;\n" },
      from: parent.head,
      approvedAt: 3000,
    });
    const mid = change(at, {
      taskId: "json",
      title: "feat: export reports",
      files:
        mode === "clash"
          ? { "src/csv.ts": "export const csv = false;\n" }
          : { "src/json.ts": "export const json = true;\n" },
      approvedAt: 2000,
    });
    const seed = (c: BatchChange, under?: BatchChange) =>
      seedTask(tasks, {
        id: c.taskId,
        title: c.title,
        branch: c.branch,
        status: "completed",
        repoDir: at.home,
        repoId: project.id,
        ...(under
          ? {
              shape: {
                kind: "implement",
                built_on: { task: under.taskId, head: under.head, branch: under.branch },
              },
            }
          : {}),
      });
    seed(parent);
    seed(mid);
    const later = seed(child, parent);
    const approval = (c: BatchChange) =>
      standingApproval({
        id: `approval-${c.taskId}`,
        approvedHead: c.head,
        target: {
          repoId: project.id,
          host: "github.com",
          owner: "acme",
          name: "meter",
          delivery: "direct-pr",
          method: "squash",
          branch: c.branch,
        },
      });
    const put = (line: BatchChange[]) =>
      repos.recordBatch(project.id, { ...EMPTY_BATCH_RECORD, line, paused: { at: AT } });
    const admit = (c: BatchChange, range: string) => ({
      ...c,
      admission: admittedStack(tasks, tasks.get(c.taskId), repo(), c.branch, c.head, range),
    });
    const pa = approval(parent);
    seedDelivery(tasks, parent.taskId, { headSha: parent.head, mergeAuthorization: pa });
    put([admit(parent, base)]);
    const binding = originalStackBase(tasks, later, repo(), child.head);
    expect(binding).toEqual({
      child: child.head,
      task: parent.taskId,
      branch: parent.branch,
      head: parent.head,
      base,
      permission: pa.id,
    });
    const ca = { ...approval(child), stackBase: binding };
    seedDelivery(tasks, child.taskId, { headSha: child.head, mergeAuthorization: ca });
    seedDelivery(tasks, mid.taskId, { headSha: mid.head, mergeAuthorization: approval(mid) });
    const admitted = { ...admit(child, base), base: parent.branch, after: parent.taskId };
    const movedBase = change(at, {
      taskId: "dial",
      title: "feat: add the dial",
      files: { "src/dial.ts": "export const dial = true;\n" },
      approvedAt: 1,
    }).head;
    run(at.work, "push", "origin", `${movedBase}:refs/heads/main`);
    const moved = change(
      at,
      mode === "changed"
        ? { ...PARSER, files: { "src/parser.ts": "export const parse = Date.parse;\n" } }
        : PARSER,
    );
    const step = {
      fromHead: parent.head,
      toHead: moved.head,
      newBase: movedBase,
      impact: "none" as const,
      changedPaths: [],
      evidence: "Rebased the date parser.",
      validation: "Checked the parser.",
      generation: 1,
      at: AT,
    };
    seedDelivery(tasks, parent.taskId, {
      headSha: moved.head,
      mergeAuthorization: { ...pa, lineage: [step] },
    });
    const current = admit(moved, movedBase);
    put([current, admit(mid, base), admitted]);
    const replay = () => stackReplayFor(tasks, repo(), admitted, current);
    expect(replay()?.original).toEqual({ head: parent.head, base });
    for (const bad of [
      { ...admitted, admission: undefined },
      { ...admitted, head: parent.head },
      { ...admitted, fork: "outside/meter" },
      {
        ...admitted,
        onBatch: { head: movedBase, members: [{ taskId: mid.taskId, head: mid.head }] },
      },
      { ...admitted, heldBase: movedBase },
    ])
      expect(stackReplayFor(tasks, repo(), bad, current)).toBeUndefined();
    const withFix = repo();
    expect(
      stackReplayFor(
        tasks,
        {
          ...withFix,
          batch: {
            ...(withFix.batch ?? { line: [], receipts: [], leftOut: [] }),
            repairSet: {
              held: [],
              members: [],
              sentBack: [],
              fixes: [{ taskId: admitted.taskId }],
            },
          },
        },
        admitted,
        current,
      ),
    ).toBeUndefined();
    const nextPermission = { ...pa, lineage: [step] };
    for (const altered of [
      { ...nextPermission, id: "another-click" },
      { ...nextPermission, status: "revoked" as const },
      { ...nextPermission, lineage: [{ ...step, fromHead: child.head }] },
      { ...nextPermission, target: { ...pa.target, name: "other-project" } },
    ]) {
      seedDelivery(tasks, parent.taskId, { mergeAuthorization: altered });
      expect(replay()).toBeUndefined();
    }
    seedDelivery(tasks, parent.taskId, { mergeAuthorization: nextPermission });
    const forge = new BatchHostForge(),
      inbox = new InboxStore(db);
    const start = () =>
      createOwnBatches({
        repos,
        tasks,
        inbox,
        forgeFor: () => forge,
        ticker: { now: () => AT, register: () => () => {} },
        presentations: {
          batchRegion: vi.fn(),
          batchSubject: () => undefined,
          confirmedOnBranch: () => undefined,
        },
        firstmate: () => undefined,
        note: () => {},
        late: () => ({
          settling: {
            approvals: { endAuthorization: vi.fn() },
            kept: { runMergeAuthorization: vi.fn() },
          },
        }),
      });
    for (let boot = 0; boot < 2; boot++) {
      const batches = start();
      const ladder = new DependencySteers(
        {
          tasks,
          inbox,
          batchOf: (id) => batches.record(id),
          stackDisposition: batches.stackDisposition.bind(batches),
          steer: async (id, wake) => {
            if (!wake.once) throw new Error("Expected a named recovery");
            inbox.enqueueSteerOnce(id, { ...wake, once: wake.once });
          },
        },
        () => [],
      );
      if (boot === 0) ladder.followBase(tasks.get(later.id)!);
      await batches.pass(project.id);
      await batches.fitted(project.id);
      ladder.followBase(tasks.get(later.id)!);
      ladder.followBase(tasks.get(later.id)!);
      const wakes = inbox.pending(later.id);
      expect(wakes.map((w) => w.facts?.kind)).toEqual(
        mode === "unchanged" ? [] : [mode === "changed" ? "base-moved" : "batch-rebuild"],
      );
      if (mode === "clash") {
        const told = batches.record(project.id).rebuilds?.find((r) => r.taskId === child.taskId);
        expect(told?.members.map((c) => c.head)).toEqual([moved.head, mid.head]);
        expect(run(at.bare, "show", `${told?.on}:src/csv.ts`)).toBe("export const csv = false;");
      }
    }
    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: repo().batch!.line,
      at: AT,
      stackReplay: (c, p) => stackReplayFor(tasks, repo(), c, p),
    });
    expect(result.members.map((c) => c.head)).toEqual([
      moved.head,
      mid.head,
      ...(mode === "unchanged" ? [child.head] : []),
    ]);
    expect(tasks.get(later.id)?.delivery?.mergeAuthorization).toEqual(ca);
    expect(tasks.get(later.id)?.shape?.built_on).toEqual(later.shape?.built_on);
    expect(run(at.bare, "rev-parse", child.branch)).toBe(child.head);
    if (mode === "unchanged") {
      // The first proof read is the boundary at which an outside push or a withdrawal can race the Git work.
      for (const movement of ["branch", "approval"] as const) {
        let movedOnce = false;
        const raced = await combine({
          repoDir: at.home,
          defaultBranch: "main",
          changes: repo().batch!.line,
          at: AT,
          stackReplay: (c, p) => {
            const evidence = stackReplayFor(tasks, repo(), c, p);
            if (!movedOnce) {
              movedOnce = true;
              if (movement === "branch")
                run(at.bare, "update-ref", `refs/heads/${mid.branch}`, base, mid.head);
              else
                seedDelivery(tasks, child.taskId, {
                  mergeAuthorization: { ...ca, status: "revoked" },
                });
            }
            return evidence;
          },
        });
        expect(raced.members.map((c) => c.head)).toEqual([moved.head, mid.head]);
        expect(raced.leftOut.map((c) => c.change.head)).toEqual([child.head]);
        if (movement === "branch")
          run(at.bare, "update-ref", `refs/heads/${mid.branch}`, mid.head, base);
        else seedDelivery(tasks, child.taskId, { mergeAuthorization: ca });
      }
      const landed = result.members[0]!.commit;
      run(at.home, "push", "origin", `${landed}:refs/heads/main`);
      seedDelivery(tasks, parent.taskId, {
        mergeAuthorization: {
          ...nextPermission,
          status: "consumed",
          receipt: { head: moved.head, sha: landed, at: AT },
        },
      });
      tasks.close(parent.taskId, { status: "done", reason: "merged", actor: "host" });
      put([admitted]);
      for (let boot = 0; boot < 2; boot++) {
        const batches = start();
        await batches.pass(project.id);
        await batches.fitted(project.id);
      }
      const [wake, ...extra] = inbox.pending(child.taskId);
      expect(extra).toEqual([]);
      expect(wake?.facts).toMatchObject({
        kind: "batch-rebuild",
        branch: "main",
        on: landed,
        members: [],
      });
      expect(repo().batch?.rebuilds?.find((r) => r.taskId === child.taskId)?.head).toBe(child.head);
    }
    db.close();
  },
);

/**
 * An approved parent and the child approved on its exact head, both in line, the default branch
 * moved under them, and the parent's working copy checked out at its approved head.
 */
function approvedStack() {
  const at = host(),
    db = openInMemoryDatabase(),
    tasks = new TaskService({ db, strict: true });
  const url = "https://github.com/acme/meter.git";
  run(at.home, "config", `url.${at.bare}.insteadOf`, url);
  const repos = new RepoRegistry(db, at.home);
  const project = seedProject(db, {
    id: "meter",
    name: "Meter",
    path: at.home,
    origin: url,
    delivery: "queue-pr",
  });
  const repo = () => {
    const seeded = repos.get(project.id);
    if (!seeded) throw new Error("The seeded project is missing from the registry");
    return seeded;
  };
  const base = run(at.work, "rev-parse", "main");
  const parent = change(at, PARSER);
  const child = change(at, {
    taskId: "csv",
    title: "feat: export CSV",
    files: { "src/csv.ts": "export const csv = true;\n" },
    from: parent.head,
    approvedAt: 3000,
  });
  seedTask(tasks, {
    id: parent.taskId,
    title: parent.title,
    branch: parent.branch,
    status: "completed",
    repoDir: at.home,
    repoId: project.id,
    worktreeDir: at.work,
  });
  const later = seedTask(tasks, {
    id: child.taskId,
    title: child.title,
    branch: child.branch,
    status: "completed",
    repoDir: at.home,
    repoId: project.id,
    shape: {
      kind: "implement",
      built_on: { task: parent.taskId, head: parent.head, branch: parent.branch },
    },
  });
  const approval = (c: BatchChange) =>
    standingApproval({
      id: `approval-${c.taskId}`,
      approvedHead: c.head,
      target: {
        repoId: project.id,
        host: "github.com",
        owner: "acme",
        name: "meter",
        delivery: "direct-pr",
        method: "squash",
        branch: c.branch,
      },
    });
  const put = (line: BatchChange[]) =>
    repos.recordBatch(project.id, { ...EMPTY_BATCH_RECORD, line, paused: { at: AT } });
  const admission = (c: BatchChange, range: string) =>
    admittedStack(tasks, tasks.get(c.taskId), repo(), c.branch, c.head, range);
  const pa = approval(parent);
  seedDelivery(tasks, parent.taskId, { headSha: parent.head, mergeAuthorization: pa });
  put([{ ...parent, admission: admission(parent, base) }]);
  const ca = { ...approval(child), stackBase: originalStackBase(tasks, later, repo(), child.head) };
  seedDelivery(tasks, child.taskId, { headSha: child.head, mergeAuthorization: ca });
  const admitted = {
    ...child,
    admission: admission(child, base),
    base: parent.branch,
    after: parent.taskId,
  };
  const movedBase = change(at, {
    taskId: "dial",
    title: "feat: add the dial",
    files: { "src/dial.ts": "export const dial = true;\n" },
    approvedAt: 1,
  }).head;
  run(at.work, "push", "origin", `${movedBase}:refs/heads/main`);
  run(at.work, "checkout", "--quiet", "-B", parent.branch, parent.head);
  /** The parent's repair onto the moved default branch, declared under its kept approval. */
  const declare = (moved: string) =>
    seedDelivery(tasks, parent.taskId, {
      headSha: moved,
      mergeAuthorization: {
        ...pa,
        lineage: [
          {
            fromHead: parent.head,
            toHead: moved,
            newBase: movedBase,
            impact: "none",
            changedPaths: [],
            evidence: "Rebased the date parser.",
            validation: "Checked the parser.",
            generation: 1,
            at: AT,
          },
        ],
      },
    });
  /** The repaired parent put back in line ahead of its child, as the kept merge puts it. */
  const enqueue = (moved: string) => {
    const current = {
      ...parent,
      head: moved,
      admission: admission({ ...parent, head: moved }, movedBase),
    };
    put([current, admitted]);
    return current;
  };
  return { at, db, tasks, repo, base, parent, child, pa, admitted, movedBase, declare, enqueue };
}

/**
 * Replays one order of steps on real repositories and the real record: the parent's crewmate
 * rebases onto the moved default branch (R), pushes (P) or commits past its rebased version
 * without pushing (X); the check watch reads the version pushed (C) or the working copy (U); the
 * repair is declared (D); the parent is put back in line (E); the kept merge reads the working
 * copy afresh against the rebased version (F); the batch combines (K).
 */
async function replay(order: string) {
  const world = approvedStack();
  const { at, tasks, parent, admitted, movedBase } = world;
  let rebased = "";
  let current: BatchChange | undefined;
  let fresh: Awaited<ReturnType<typeof unpushedCommits>>;
  let members: string[] = [];
  for (const step of order) {
    if (step === "R") {
      run(at.work, "rebase", "--quiet", movedBase);
      rebased = run(at.work, "rev-parse", "HEAD");
    } else if (step === "P")
      run(at.work, "push", "--quiet", "--force", "origin", `HEAD:refs/heads/${parent.branch}`);
    else if (step === "X") {
      write(at.work, "src/parser.test.ts", "export const zoned = true;\n");
      run(at.work, "add", "-A");
      run(at.work, "commit", "--quiet", "-m", "test: read a zoned date");
    } else if (step === "C")
      seedDelivery(tasks, parent.taskId, { headSha: run(at.bare, "rev-parse", parent.branch) });
    else if (step === "U") await recordUnpushed(tasks, parent.taskId);
    else if (step === "D") world.declare(rebased);
    else if (step === "E") current = world.enqueue(rebased);
    else if (step === "F") {
      const record = tasks.get(parent.taskId);
      if (!record) throw new Error("The parent's task is missing");
      fresh = await unpushedCommits(record, rebased);
    } else if (step === "K") {
      const result = await combine({
        repoDir: at.home,
        defaultBranch: "main",
        changes: world.repo().batch?.line ?? [],
        at: AT,
        stackReplay: (c, p) => stackReplayFor(tasks, world.repo(), c, p),
      });
      members = result.members.map((c) => c.head);
    } else throw new Error(`No step ${step}`);
  }
  const carry = current && stackReplayFor(tasks, world.repo(), admitted, current);
  const reading = tasks.get(parent.taskId)?.delivery?.unpushed;
  const local = run(at.work, "rev-parse", "HEAD");
  world.db.close();
  return { world, rebased, local, reading, fresh, current, carry, members };
}

/** Every order of the steps in `a` with the steps in `b`, each keeping its own order. */
function interleavings(a: string, b: string): string[] {
  if (!a || !b) return [a + b];
  return [
    ...interleavings(a.slice(1), b).map((rest) => a[0] + rest),
    ...interleavings(a, b.slice(1)).map((rest) => b[0] + rest),
  ];
}

// Intent: a batch carries an approved child unchanged through its parent's pure rebase
// (follow-base.spec.ts, "three approved parts merge without rewriting the child on a pure parent
// rebase"), and never carries it while a reading of the parent's working copy names a commit past
// the version in line that was never pushed, whatever version that reading was taken against
// (docs/forge.md, "Batches of your own"). Bound: every order of the rebase and push with one
// read, and orders with two reads, reads around the declaration and one commit never pushed.
// An ownApproval that refuses any reading leaves out the carried orders whose admission meets a
// stale reading (RCPUDEK, RCUPDEK, CRPUDEK, CRUPDEK, RCUPDECUK) and RCUPDEXCUK's admission; one
// that ignores a reading against the version in line carries the held orders.
it.each([
  ...interleavings("RP", "CU").map((order) => [`${order}DEK`, "carried"] as const),
  ["RPDEK", "carried"],
  ["RCUPCUDEK", "carried"],
  ["RCPDUEK", "carried"],
  ["RPDCUEK", "carried"],
  ["RCUPDECUK", "carried"],
  ["RPCDEXUK", "held"],
  ["RCUPDEXCUK", "held"],
] as const)("%s: the approved child is %s", async (order, outcome) => {
  const { world, rebased, current, carry, members } = await replay(order);
  expect(current?.admission).toEqual({ approval: world.pa.id, base: world.movedBase });
  if (outcome === "carried") {
    expect(carry?.original).toEqual({ head: world.parent.head, base: world.base });
    expect(members).toEqual([rebased, world.child.head]);
  } else {
    expect(carry).toBeUndefined();
    expect(members).toEqual([rebased]);
  }
});

// Intent: the hold rule above holds when the last reading of the parent's working copy names its
// never-pushed commit against the version pushed before the rebase (docs/forge.md, "Batches of
// your own"). ownApproval ignores that reading, and the kept merge's fresh read against the
// version it puts in line names the commit; the kept merge's refusal on that read is owned by
// ownBatchChange.test.ts ("puts nothing in line while the task's working copy holds a commit past
// the approved version that was never pushed").
it("RCPXUDF: the last reading names the commit against the earlier version and the fresh read against the rebased one", async () => {
  const { world, rebased, local, reading, fresh } = await replay("RCPXUDF");
  expect(reading).toEqual({
    pushed: world.parent.head,
    head: local,
    // Against the version pushed before the rebase, the moved default branch's commit is past it too.
    commits: [local, rebased, world.movedBase],
  });
  expect(fresh).toEqual({ pushed: rebased, head: local, commits: [local] });
});

// Intent: a commit past the parent's repaired version that was never pushed would be left out of
// the batch, so the working copy's reading against that version holds the stack.
it("holds the stack while the parent's working copy holds a commit past its repaired version", async () => {
  const world = approvedStack();
  const { at, tasks, parent, admitted, movedBase } = world;
  run(at.work, "rebase", "--quiet", movedBase);
  run(at.work, "push", "--quiet", "--force", "origin", `HEAD:refs/heads/${parent.branch}`);
  const moved = run(at.work, "rev-parse", "HEAD");
  world.declare(moved);
  const current = world.enqueue(moved);
  write(at.work, "src/parser.test.ts", "export const zoned = true;\n");
  run(at.work, "add", "-A");
  run(at.work, "commit", "--quiet", "-m", "test: read a zoned date");
  const local = run(at.work, "rev-parse", "HEAD");
  await recordUnpushed(tasks, parent.taskId);
  expect(tasks.get(parent.taskId)?.delivery?.unpushed).toEqual({
    pushed: moved,
    head: local,
    commits: [local],
  });
  expect(stackReplayFor(tasks, world.repo(), admitted, current)).toBeUndefined();
  expect(world.enqueue(moved).admission).toBeUndefined();
  world.db.close();
});
