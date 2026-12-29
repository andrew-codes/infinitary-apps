/**
 * The captain's card actions as `CardActions` dispatches them
 * (docs/card-threads.md): a merge click queued mid-turn and run at the idle
 * boundary, a revised action checked at dispatch, settle refusals and the
 * wakes they raise.
 * Each case drives a real CrewSupervisor through the crew harness
 * (tests/helpers/crewHarness.ts) and reads what it answers, the cards and the record.
 */
import type { Card } from "@shared/cards";
import { PLAIN_PROBLEM_FALLBACK } from "@shared/plainProblem";
import { describe, expect, it, vi } from "vitest";
import {
  completionBody,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
  SETTLE_DISCARD,
  SETTLE_MERGE,
  settleLines,
  settleWakes,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { deferred } from "../../../tests/helpers/deferred";
import { standingApproval } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { EMIT_CARD_TOOL } from "../pi/cardTool";
import { bindTool } from "../session/tools";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { cannotMergeText, discardedText } from "./settleWords";
import { renderWake, type WakeFacts } from "./wakes";

fakeCrewTimersEachTest();

describe("CrewSupervisor", () => {
  it("durably queues a mid-turn merge click and runs it at the idle boundary without another click", async () => {
    const crewmate = fakeCrewmate();
    const mergePullRequest = vi.fn(async () => ({ ok: true, text: "Change #42 is in on GitHub." }));
    const { supervisor, tasks, specs, cards, events } = setup(crewmate, { mergePullRequest });
    const { taskId } = await supervisor.intake.commission({
      title: "Ship while reporting",
      intent: intentOf("finish the PR"),
      shape: { rigor_ask: "quick" },
    });
    await tick();
    vi.spyOn(supervisor.facts, "taskDelivery").mockReturnValue("direct-pr");
    // INF-2744: autonomy off, so the merge card waits for the captain's click.
    vi.spyOn(supervisor.facts, "taskAutonomy").mockReturnValue(false);
    specs[0]?.onCard?.({
      requiredActions: [],
      title: "Ready before the turn ends",
      body: completionBody("<p>The PR is ready.</p><p>CI is green on the tested head commit.</p>"),
      actions: [{ id: "merge-pr", label: "Merge PR", default: true, effect: SETTLE_MERGE }],
    });
    await tick();
    const settle = cards().find((card) => card.title === "Ready before the turn ends") as Card;

    specs[0]?.onReport?.("The decision is ready.");
    supervisor.cardActions.act(settle.id, "merge");
    await tick();

    expect(mergePullRequest).not.toHaveBeenCalled();
    expect(tasks.get(taskId)?.pendingSettle).toMatchObject({
      mode: "merge-pr",
      actor: "captain",
    });
    expect(settleLines(tasks, taskId)).toEqual([
      "Merging once its crewmate finishes what it is doing",
    ]);

    crewmate.finishPrompt();
    await vi.waitFor(() => expect(mergePullRequest).toHaveBeenCalledTimes(1));
    await vi.waitFor(() =>
      expect(tasks.get(taskId)).toMatchObject({
        status: "done",
        closedReason: "merged",
        pendingSettle: null,
      }),
    );
  });

  async function mergeWaitingForTurn() {
    const crewmate = fakeCrewmate();
    const mergePullRequest = vi.fn(async () => ({ ok: true, text: "Change #42 is in on GitHub." }));
    const h = setup(crewmate, { mergePullRequest });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Ship while reporting",
      intent: intentOf("finish the PR"),
      shape: { rigor_ask: "quick" },
    });
    await tick();
    vi.spyOn(h.supervisor.facts, "taskDelivery").mockReturnValue("direct-pr");
    vi.spyOn(h.supervisor.facts, "taskAutonomy").mockReturnValue(false);
    const click = h.supervisor.settling.settle.reportCardSettle(taskId, "merge-pr");
    await tick();
    expect(h.tasks.get(taskId)?.pendingSettle).toMatchObject({ mode: "merge-pr" });
    return { ...h, crewmate, mergePullRequest, taskId, click };
  }

  it("refuses another settle of a task while its merge click waits for the turn's end", async () => {
    const h = await mergeWaitingForTurn();
    const second = await h.supervisor.settling.settle.settleTaskGuarded(
      h.taskId,
      "merge-pr",
      undefined,
      "captain",
    );
    expect(second).toMatchObject({ ok: false, contention: true });
    const done = await h.supervisor.settling.done.close(h.taskId, {
      why: "finished",
      evidence: "the PR merged",
    });
    expect(done.text).toContain("another settle of it is already in progress");
    h.crewmate.finishPrompt();
    await expect(h.click).resolves.toMatchObject({ ok: true });
    expect(h.mergePullRequest).toHaveBeenCalledTimes(1);
  });

  // INF-3307's audit, row 3: turning autonomy off cleared the parked intent,
  // the turn's end then skipped the wake, and the settle claim stuck until a
  // restart, refusing every later merge, drop or done close of the task.
  it("ends a merge click waiting for the turn's end when a policy change cancels it, and frees the task for the next settle", async () => {
    const h = await mergeWaitingForTurn();
    const record = h.tasks.get(h.taskId);
    const before = record ? h.tasks.policiesOf(record) : null;
    h.tasks.updateFields(h.taskId, { policies: { autonomy: false } }, "firstmate");
    h.supervisor.policiesChanged(h.taskId, { autonomy: false }, before);
    await expect(h.click).resolves.toMatchObject({ ok: false });
    expect(h.tasks.get(h.taskId)?.pendingSettle).toBeNull();
    // The captain's Activity line says why in plain words, never the task or a mode token.
    expect(settleLines(h.tasks, h.taskId).at(-1)).toBe(
      cannotMergeText("how it merges changed while its crewmate was working"),
    );
    h.crewmate.finishPrompt();
    await tick();
    expect(h.mergePullRequest).not.toHaveBeenCalled();
    await expect(
      h.supervisor.settling.settle.settleTaskGuarded(h.taskId, "merge-pr", undefined, "captain"),
    ).resolves.toMatchObject({ ok: true });
    expect(h.mergePullRequest).toHaveBeenCalledTimes(1);
  });

  it("recovers a committed policy edit after a quit without resuming waiting work, and later serves it with the next turn", async () => {
    const original = fakeCrewmate();
    const { db, paths, workspace, tasks, supervisor } = setup(original);
    const { taskId } = await supervisor.intake.commission({
      title: "Waiting work",
      intent: intentOf("Keep working"),
    });
    await tick();
    original.finishPrompt();
    await tick();
    const task = tasks.get(taskId);
    if (!task) throw new Error("The commissioned task is missing");
    tasks.updateFields(task.id, { policies: { rigor: "quick" } }, "firstmate");
    // Quit before the edit's notice was queued.
    supervisor.disposeAll();
    const resumed = fakeCrewmate();
    const openSession = vi.fn(async () => resumed);
    const inbox = new InboxStore(db);
    const restartedTasks = new TaskService({ db, strict: true });
    const restarted = reboot({ paths, db, workspace }, openSession, {
      tasks: restartedTasks,
      inbox,
    });
    restarted.setFirstmateHooks({ notifyOp: vi.fn(), retryConverse: vi.fn() });
    await tick();
    await restarted.watch.sweepInbox(Date.now());
    expect(openSession).not.toHaveBeenCalled();
    expect(restartedTasks.get(task.id)).toMatchObject({ status: "active", activity: "idle" });
    expect(inbox.allFor(task.id).map((row) => row.facts)).toEqual([
      expect.objectContaining({
        kind: "task-policies-changed",
        policies: expect.objectContaining({ revision: 1 }),
      }),
    ]);
    await restarted.steer.steerCrewmate(task.id, "Continue the requested fix");
    await tick();
    expect(openSession).toHaveBeenCalledTimes(1);
    expect(resumed.promptCalls.join("\n")).toContain('"revision":1');
    resumed.finishPrompt();
    await tick();
    restarted.disposeAll();
  });

  it("sends a recovered policy notice once however often the app starts, reading the edit and no task's history", async () => {
    const { db, paths, workspace, tasks, supervisor } = setup(fakeCrewmate());
    await Promise.resolve(); // Let the original supervisor's boot scan finish before seeding.
    for (const id of ["heard", "unheard"])
      seedTask(tasks, { id, title: id, status: "idle", worktreeDir: `/work/${id}` });
    // One edit ran its course before the app closed; the other was committed and no more.
    tasks.updateFields("heard", { policies: { rigor: "quick" } }, "firstmate");
    supervisor.policiesChanged("heard", { rigor: "quick" });
    tasks.updateFields("unheard", { policies: { rigor: "quick" } }, "firstmate");
    tasks.updateFields("unheard", { policies: { rigor: "reviewed" } }, "firstmate");
    supervisor.disposeAll();

    const start = async () => {
      const inbox = new InboxStore(db);
      const restartedTasks = new TaskService({ db, strict: true });
      const timeline = vi.spyOn(restartedTasks, "timeline");
      const restarted = reboot(
        { paths, db, workspace },
        vi.fn(async () => fakeCrewmate()),
        { tasks: restartedTasks, inbox },
      );
      restarted.setFirstmateHooks({ notifyOp: vi.fn(), retryConverse: vi.fn() });
      await tick();
      const notices = ["heard", "unheard"].map((id) =>
        inbox.allFor(id).map((row) => (row.facts as { policies?: unknown } | undefined)?.policies),
      );
      restarted.disposeAll();
      return { notices, timelines: timeline.mock.calls.length };
    };
    const once = {
      notices: [
        [expect.objectContaining({ revision: 1 })],
        [
          expect.objectContaining({
            revision: 2,
            rigor: expect.objectContaining({ value: "reviewed" }),
          }),
        ],
      ],
      timelines: 0,
    };
    expect(await start()).toEqual(once);
    expect(await start()).toEqual(once);
  });

  it("finishes a policy edit a quit cut off after its notice, so no kept approval it ends goes ahead", async () => {
    const { db, paths, workspace, tasks, supervisor } = setup(fakeCrewmate());
    await Promise.resolve(); // Let the original supervisor's boot scan finish before seeding.
    seedTask(tasks, {
      id: "two-merges",
      title: "Two kept merges",
      status: "idle",
      worktreeDir: "/work/two-merges",
    });
    const front = standingApproval();
    const waiting = standingApproval({
      id: "approval-2",
      target: { ...front.target, prNumber: 72 },
    });
    seedDelivery(tasks, "two-merges", { mergeAuthorization: { ...front, queued: [waiting] } });
    tasks.updateFields("two-merges", { policies: { delivery: "local-only" } }, "captain");
    // The app stops between the notice and the end of the approvals behind the first.
    vi.spyOn(supervisor.settling.approvals, "dropQueued").mockImplementation(() => {
      throw new Error("the app stopped here");
    });
    expect(() => supervisor.policiesChanged("two-merges", { delivery: "local-only" })).toThrow(
      "the app stopped here",
    );
    supervisor.disposeAll();
    expect(tasks.get("two-merges")?.delivery?.mergeAuthorization?.queued).toHaveLength(1);

    const mergePullRequest = vi.fn(async () => ({ ok: true, text: "merged" }));
    const restartedTasks = new TaskService({ db, strict: true });
    const restarted = reboot(
      { paths, db, workspace },
      vi.fn(async () => fakeCrewmate()),
      { tasks: restartedTasks, mergePullRequest },
    );
    restarted.setFirstmateHooks({ notifyOp: vi.fn(), retryConverse: vi.fn() });
    await tick();
    expect(restartedTasks.get("two-merges")?.delivery?.mergeAuthorization).toMatchObject({
      id: "approval-1",
      status: "invalidated",
    });
    expect(restartedTasks.get("two-merges")?.delivery?.mergeAuthorization?.queued).toBeUndefined();
    expect(mergePullRequest).not.toHaveBeenCalled();
    restarted.disposeAll();
  });

  it("resumes a durable queued merge after a supervisor restart", async () => {
    const { db, paths, workspace, tasks } = setup(fakeCrewmate());
    await Promise.resolve(); // Let the original supervisor's boot scan finish before seeding.
    seedTask(tasks, {
      id: "restart-merge",
      title: "Merge after restart",
      status: "idle",
      worktreeDir: "/work/restart-merge",
    });
    tasks.delivery.setPendingSettle("restart-merge", {
      mode: "merge-pr",
      actor: "captain",
      requestedAt: Date.now(),
      proceedWithOpen: false,
    });
    const mergePullRequest = vi.fn(async () => ({ ok: true, text: "Change #43 is in on GitHub." }));
    const restartedTasks = new TaskService({ db, strict: true });
    const restarted = reboot(
      { paths, db, workspace },
      vi.fn(async () => fakeCrewmate()),
      { tasks: restartedTasks, mergePullRequest },
    );
    vi.spyOn(restarted.facts, "taskDelivery").mockReturnValue("direct-pr");
    restarted.setFirstmateHooks({ notifyOp: vi.fn(), retryConverse: vi.fn() });

    await vi.waitFor(() => expect(mergePullRequest).toHaveBeenCalledTimes(1));
    await vi.waitFor(() =>
      expect(restartedTasks.get("restart-merge")).toMatchObject({
        status: "done",
        closedReason: "merged",
        pendingSettle: null,
      }),
    );
  });

  it("checks a revised action's effect at frame dispatch time", async () => {
    const { supervisor, tasks, workspace } = setup(fakeCrewmate());
    seedTask(tasks, {
      id: "revision",
      title: "Revised settle",
      status: "idle",
      worktreeDir: "/work",
    });
    const cardId = supervisor.addFirstmateCard({
      id: "revision-gate",
      taskId: "revision",
      title: "Ready",
      body: "<p>Choose.</p>",
      actions: [{ id: "land", label: "Ask the author", default: true }],
    });
    supervisor.addFirstmateCard({
      requiredActions: [],
      id: "revision-gate",
      taskId: "revision",
      title: "Ready",
      body: "<p>Choose.</p>",
      actions: [{ id: "land", label: "Land", default: true, effect: SETTLE_MERGE }],
    });

    expect(() => supervisor.cardActions.act(cardId, "land", "frame", { tiltDeg: 42 })).toThrow(
      "available only from the card controls",
    );
    expect(supervisor.cards.snapshot().some((card) => card.id === cardId)).toBe(true);
    expect(workspace.landTaskWork).not.toHaveBeenCalled();
    expect(tasks.get("revision")?.status).toBe("active");

    supervisor.cardActions.act(cardId, "land", "chrome");
    await vi.waitFor(() => expect(workspace.landTaskWork).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(tasks.get("revision")?.status).toBe("done"));
  });

  it("keeps what a choice was made on beside it: the offer shown and the task before it moved (docs/card-evidence.md)", async () => {
    const { supervisor, tasks, workspace, cardStore } = setup(fakeCrewmate());
    seedTask(tasks, { id: "ship", title: "Ship it", status: "idle", worktreeDir: "/work" });
    const cardId = supervisor.addFirstmateCard({
      requiredActions: [],
      id: "ship-gate",
      taskId: "ship",
      title: "Ready",
      body: "<p>Choose.</p>",
      actions: [{ id: "land", label: "Land", default: true, effect: SETTLE_MERGE }],
    });
    const shown = supervisor.cards.snapshot().find((card) => card.id === cardId) as Card;

    supervisor.cardActions.act(cardId, "land", "chrome", undefined, {
      id: "gesture-0100",
      lifecycleId: shown.lifecycleId,
      offerId: shown.offerId,
    });
    await vi.waitFor(() => expect(workspace.landTaskWork).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(tasks.get("ship")?.status).toBe("done"));

    const action = cardStore.observations(cardId).find((entry) => entry.kind === "action");
    expect(action).toMatchObject({
      actor: "captain",
      offerId: shown.offerId,
      interactionId: "gesture-0100",
      payload: {
        actionId: "land",
        recognized: true,
        effect: SETTLE_MERGE,
        display: { fidelity: "matched" },
        // The task as it stood when the choice was admitted, not as it ended.
        context: { taskId: "ship", status: "active", activity: "idle", blockers: [] },
      },
    });
  });

  it("records a body script's declared action and refuses an undeclared id", () => {
    const { supervisor, tasks, cardStore } = setup(fakeCrewmate());
    seedTask(tasks, { id: "look", title: "Tune it", status: "idle" });
    const scripted = supervisor.addFirstmateCard({
      id: "scripted",
      taskId: "look",
      title: "Tune",
      body: "<p>Tune it.</p>",
      actions: [{ id: "use", label: "Use this", default: true }],
    });
    supervisor.cardActions.act(scripted, "use", "frame", { tiltDeg: 42 });
    const stray = supervisor.addFirstmateCard({
      id: "stray",
      taskId: "look",
      title: "Pick",
      body: "<p>Pick.</p>",
      actions: [{ id: "go", label: "Go", default: true }],
    });
    const before = tasks.timeline("look");
    expect(() => supervisor.cardActions.act(stray, "not-offered", "chrome")).toThrow(
      "This choice is not offered on this card",
    );
    expect(supervisor.cards.snapshot().some((card) => card.id === stray)).toBe(true);
    expect(cardStore.chosenAction(stray)).toBeUndefined();
    expect(tasks.timeline("look")).toEqual(before);

    const actionOf = (id: string) =>
      cardStore.observations(id).find((entry) => entry.kind === "action");
    expect(actionOf(scripted)).toMatchObject({
      actor: "frame",
      source: "frame",
      payload: { actionId: "use", frameValue: '{"tiltDeg":42}', recognized: true },
    });
    expect(actionOf(stray)).toBeUndefined();
  });

  // INF-3169's piece 4, the captain's pick "Also fold the three into one
  // drop": the captain's own Discard click is the one drop, which passes the work holds
  // and keeps the unmerged work saved; the first mate alone still waits for
  // that choice.
  it("drops unmerged work on the captain's Discard click, keeping it saved, while the first mate's own discard waits for confirm", async () => {
    const { supervisor, tasks, workspace, ops } = setup(fakeCrewmate());
    for (const id of ["dirty", "alone"])
      seedTask(tasks, { id, title: "Unlanded", status: "idle", worktreeDir: `/${id}` });
    vi.mocked(workspace.taskWorkStatus).mockResolvedValue({ dirty: true, unlandedCommits: 2 });
    const refusal = await supervisor.settling.settle.settleTask("alone", "discard");
    expect(refusal).toContain("2 commits and uncommitted edits that were never merged");
    expect(tasks.get("alone")?.status).toBe("active");
    expect(await supervisor.settling.settle.settleTask("alone", "discard", true)).toBe(
      discardedText(),
    );

    const id = supervisor.addFirstmateCard({
      taskId: "dirty",
      title: "Settle",
      body: "<p>Pick the course to take.</p><p>Both keep the crew on schedule.</p>",
      actions: [{ id: "discard", label: "Discard", default: true, effect: SETTLE_DISCARD }],
    });
    supervisor.cardActions.act(id, "discard");
    await vi.waitFor(() => expect(settleWakes(ops)).toHaveLength(1));
    expect(settleWakes(ops)[0]).toContain(`the outcome was: ${discardedText()}`);
    expect(tasks.get("dirty")).toMatchObject({ status: "dropped", closedReason: "discarded" });
    // Its work is saved before its working copy goes, as every close saves it.
    expect(workspace.retireTaskWorktree).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: "dirty", cwd: "/dirty" }),
      expect.anything(),
    );
  });

  // An answer task's working copy is saved before it goes, as every task's
  // is, never discarded unsaved (docs/helper.md, "One rule on every computer").
  it("saves an answer task's work before its working copy goes, as every close does", async () => {
    const { supervisor, tasks, workspace } = setup(fakeCrewmate());
    seedTask(tasks, {
      id: "asked",
      title: "Research the footer",
      status: "idle",
      worktreeDir: "/asked",
      shape: { kind: "research", deliverable: "answer" },
    });
    await supervisor.settling.settle.settleTask("asked", "discard", true);
    await vi.waitFor(() =>
      expect(workspace.retireTaskWorktree).toHaveBeenCalledWith(
        expect.objectContaining({ taskId: "asked", cwd: "/asked" }),
        expect.anything(),
      ),
    );
  });

  it("stays quiet on contention, which settles nothing and has no outcome to report", async () => {
    const operation = deferred<{ dirty: boolean; unlandedCommits: number }>();
    const { supervisor, tasks, workspace, ops } = setup(fakeCrewmate());
    seedTask(tasks, { id: "busy", title: "Contended", status: "idle", worktreeDir: "/work" });
    vi.mocked(workspace.taskWorkStatus).mockReturnValue(operation.promise);
    const offer = () =>
      supervisor.addFirstmateCard({
        taskId: "busy",
        title: "Settle",
        body: "<p>Pick the course to take.</p><p>Both keep the crew on schedule.</p>",
        actions: [{ id: "discard", label: "Discard", default: true, effect: SETTLE_DISCARD }],
      });
    const first = offer();
    const second = offer();

    supervisor.cardActions.act(first, "discard");
    supervisor.cardActions.act(second, "discard"); // Refused: the first settle owns the task.
    operation.resolve({ dirty: false, unlandedCommits: 0 });

    // One wake for the settle that ran, none for the one that was turned
    // away - announcing a settle that never happened is not an outcome.
    await vi.waitFor(() => expect(settleWakes(ops)).toHaveLength(1));
    expect(settleWakes(ops)[0]).toContain(`the outcome was: ${discardedText()}`);
    expect(settleWakes(ops).join("\n")).not.toContain("already in progress");
  });

  it("wakes on every settle refusal and failure, and on a discard, with no host-side sorting", async () => {
    const mergePullRequest = vi.fn(async () => ({
      ok: false,
      text: "PR merge blocked: CI is red.",
    }));
    const { supervisor, tasks, workspace, ops } = setup(fakeCrewmate(), { mergePullRequest });
    for (const id of ["clean", "land", "merge"]) {
      seedTask(tasks, { id, title: `Task ${id}`, status: "idle", worktreeDir: `/${id}` });
    }
    vi.mocked(workspace.landTaskWork).mockRejectedValue(new Error("The main worktree is dirty."));
    vi.spyOn(supervisor.facts, "taskDelivery").mockImplementation((taskId) =>
      taskId === "merge" ? "direct-pr" : "local-only",
    );
    const offer = (taskId: string, action: string) =>
      supervisor.addFirstmateCard({
        requiredActions: [],
        taskId,
        title: "Settle",
        body: "<p>Pick the course to take.</p><p>Both keep the crew on schedule.</p>",
        actions: [
          {
            id: action,
            label: action,
            default: true,
            effect: action === "discard" ? SETTLE_DISCARD : SETTLE_MERGE,
          },
        ],
      });

    supervisor.cardActions.act(offer("clean", "discard"), "discard");
    supervisor.cardActions.act(offer("land", "land"), "land");
    supervisor.cardActions.act(offer("merge", "merge-pr"), "merge-pr");

    await vi.waitFor(() => expect(settleWakes(ops)).toHaveLength(3));
    const wake = (taskId: string) =>
      settleWakes(ops).find((line) => line.includes(`for task ${taskId} `)) ?? "";
    // A discard is an outcome too: the agent is told what its crew's work
    // became, and decides for itself whether that is worth a word.
    expect(wake("clean")).toContain(`the outcome was: ${discardedText()}`);
    expect(wake("land")).toContain("Cannot merge: The main worktree is dirty.");
    expect(wake("merge")).toContain("PR merge blocked: CI is red.");
  });

  // Friction 7 of the captain's Oct 22 audit (INF-834), his words: "The
  // merge-settled wake fires only when the merge failed or unblocked a
  // decision". 45 of 62 merge wakes were turns that said nothing.
  it.each(["land", "merge-pr"] as const)(
    "a %s that goes through is a feed line, and wakes only when it frees work only a start begins",
    async (mode) => {
      const { supervisor, tasks, events, ops } = setup(fakeCrewmate(), {
        mergePullRequest: async () => ({ ok: true, text: "Merged #9 on GitHub." }),
      });
      vi.spyOn(supervisor.facts, "taskDelivery").mockReturnValue(
        mode === "merge-pr" ? "direct-pr" : "local-only",
      );
      const merge = (taskId: string) =>
        supervisor.cardActions.act(
          supervisor.addFirstmateCard({
            requiredActions: [],
            taskId,
            title: "Merge it",
            body: "<p>The change is ready.</p><p>Merging puts it on main.</p>",
            actions: [{ id: "merge", label: "Merge", default: true, effect: SETTLE_MERGE }],
          }),
          "merge",
        );
      const closed = (taskId: string) =>
        vi.waitFor(() => expect(tasks.get(taskId)?.status).toBe("done"));
      // INF-1845: the merge's line is its task's close, which the click's line gives way to.
      const feed = (taskId: string) =>
        tasks
          .timeline(taskId)
          .filter((event) => event.kind === (mode === "land" ? "landed" : "merged"));

      // Nothing waits on it: the feed line is the whole receipt.
      seedTask(tasks, { id: "plain", title: "Plain", status: "idle", worktreeDir: "/plain" });
      merge("plain");
      await closed("plain");
      await tick();
      expect(feed("plain").length).toBeGreaterThan(0);
      expect(settleWakes(ops)).toEqual([]);

      // Work that starts by itself once it merges is no decision: the queue owns it.
      seedTask(tasks, { id: "fix", title: "Fix", status: "idle", worktreeDir: "/fix" });
      seedTask(tasks, {
        id: "next",
        title: "Continue: the rest",
        status: "queued",
        startPolicy: "when-ready",
      });
      tasks.graph.link("fix", "next", "blocks", "firstmate");
      merge("fix");
      await closed("fix");
      await tick();
      expect(settleWakes(ops)).toEqual([]);

      // Work that waits on another task too is still held: no decision yet.
      seedTask(tasks, { id: "half", title: "Half", status: "idle", worktreeDir: "/half" });
      seedTask(tasks, { id: "other", title: "Other", status: "queued", startPolicy: "on-request" });
      seedTask(tasks, { id: "both", title: "Both", status: "queued", startPolicy: "on-request" });
      tasks.graph.link("half", "both", "blocks", "firstmate");
      tasks.graph.link("other", "both", "blocks", "firstmate");
      merge("half");
      await closed("half");
      await tick();
      expect(settleWakes(ops)).toEqual([]);

      // A task the first mate linked to wait on it - one the merged report
      // says it covers - now waits on a start alone: the merge wakes it once.
      seedTask(tasks, { id: "covers", title: "Covers", status: "idle", worktreeDir: "/covers" });
      seedTask(tasks, {
        id: "covered",
        title: "Covered",
        status: "queued",
        startPolicy: "on-request",
      });
      tasks.graph.link("covers", "covered", "blocks", "firstmate");
      merge("covers");
      await vi.waitFor(() => expect(settleWakes(ops)).toHaveLength(1));
      expect(settleWakes(ops)[0]).toContain(`the captain chose ${mode} for task covers "Covers"`);
      expect(tasks.get("covered")?.status).toBe("open");
    },
  );

  // INF-87 P1: the existing queue, not a first-mate continuation turn, owns later starts.
  it.each(
    (["card", "tool", "detailed"] as const).flatMap((via) =>
      (["land", "merge-pr", "discard", "refused"] as const).map((outcome) => ({ via, outcome })),
    ),
  )(
    "$via / $outcome starts ready pieces, whose crew asks at captain-only actions",
    async ({ via, outcome }) => {
      const { supervisor, tasks, workspace, sessions, specs, cardStore } = setup(fakeCrewmate(), {
        mergePullRequest: async () => ({ ok: true, text: "Change #9 is in on GitHub." }),
      });
      vi.spyOn(supervisor.facts, "taskDelivery").mockReturnValue(
        outcome === "merge-pr" ? "direct-pr" : "local-only",
      );
      const wakes: WakeFacts[] = [];
      supervisor.setFirstmateHooks({
        notifyOp: (wake) => {
          if (typeof wake === "object" && "facts" in wake && wake.facts) wakes.push(wake.facts);
        },
        retryConverse: vi.fn(),
      });
      // P3: an approved answer need not be classified as a plan.
      seedTask(tasks, {
        id: "P",
        title: "Approved work",
        status: "queued",
        startPolicy: "on-request",
      });
      seedTask(tasks, {
        id: "PLAN",
        title: "The plan",
        status: "idle",
        parentId: "P",
        shape: { kind: "research", deliverable: "answer" },
      });
      tasks.turns.recordReport("PLAN", {
        text: "Build the two approved repairs after the foundation merges; keep the other work held.",
      });
      tasks.close("PLAN", { status: "done", reason: "answered", actor: "captain" });
      seedTask(tasks, {
        id: "root",
        title: "Foundation",
        status: "idle",
        worktreeDir: "/root",
        shape: { kind: "implement", autonomy_ask: true },
      });
      for (const id of [
        "first",
        "second",
        "captain-action",
        "blocked",
        "other",
        "gated",
        "unrelated",
        "manual",
        "unapproved",
        "backlog",
      ]) {
        seedTask(tasks, {
          id,
          title: id,
          status: "queued",
          startPolicy: [
            "first",
            "second",
            "captain-action",
            "blocked",
            "gated",
            "backlog",
          ].includes(id)
            ? "when-ready"
            : "on-request",
          ...(id !== "manual"
            ? {
                parentId: "P",
                shape: {
                  kind: "implement" as const,
                  basis: "PLAN",
                },
              }
            : {}),
        });
        if (id !== "other" && id !== "unrelated") tasks.graph.link("root", id, "blocks", "host");
      }
      tasks.graph.link("other", "blocked", "blocks", "host");
      // INF-269 Q1: a plan-named action is not a host-set gate before dispatch.
      tasks.updateFields(
        "captain-action",
        {
          goal: "Prepare Infinitary for the App Store; ask the captain before signing or submission.",
        },
        "host",
      );
      // An already recorded captain decision remains a real hold, unlike words in a plan.
      tasks.placement.setGate(
        "gated",
        { kind: "captain", ref: "later-choice" },
        "An existing captain decision holds this task.",
      );
      tasks.starts.setQueued("backlog", "unqueue-task", { actor: "captain" });
      for (const status of ["idle", "cancelled"] as const) {
        seedTask(tasks, { id: status, title: status, status, startPolicy: "on-request" });
        tasks.graph.link("root", status, "blocks", "host");
      }
      if (outcome === "refused")
        vi.mocked(workspace.landTaskWork).mockRejectedValue(
          new Error("The main worktree is dirty."),
        );
      const card = supervisor.addFirstmateCard({
        requiredActions: [],
        taskId: "root",
        title: "Settle the foundation",
        body: "Choose what happens to this work.",
        actions: [
          {
            id: "settle",
            label: outcome,
            effect: outcome === "discard" ? SETTLE_DISCARD : SETTLE_MERGE,
          },
        ],
      });
      let text: string;
      let wake: Extract<WakeFacts, { kind: "settled" }> | undefined;
      if (via === "card") {
        supervisor.cardActions.act(card, "settle");
        await vi.waitFor(() => expect(wakes.some((wake) => wake.kind === "settled")).toBe(true));
        wake = wakes.find((wake) => wake.kind === "settled");
        text = renderWake({ facts: wake! });
      } else {
        const mode =
          outcome === "discard" ? "discard" : outcome === "merge-pr" ? "merge-pr" : "land";
        text =
          via === "tool"
            ? await supervisor.settling.settle.settleTask("root", mode)
            : (await supervisor.settling.settle.settleTaskDetailed("root", mode)).text;
        expect(wakes.filter((wake) => wake.kind === "settled")).toEqual([]);
      }
      const merged = outcome === "land" || outcome === "merge-pr";
      const opened = () => sessions.open.mock.calls.map(([spec]) => spec.owner);
      if (merged) {
        // No start_now, manual sweep or first-mate reply: settlement owns the recheck.
        await vi.waitFor(() =>
          expect(opened()).toEqual(expect.arrayContaining(["first", "second", "captain-action"])),
        );
        for (const id of ["first", "second", "captain-action"])
          expect(tasks.get(id)?.status).toBe("active");
        expect(tasks.get("captain-action")?.gate).toBeNull();
        const crew = specs.find((spec) => spec.taskId === "captain-action")!;
        const answer = await bindTool(EMIT_CARD_TOOL, crew).run({
          title: "Infinitary needs your signing decision",
          body: "<p>Infinitary needs your signing decision.</p><p>The approved plan reserves signing and submission for you; nothing has been signed or submitted.</p>",
          asking: true,
          actions: [
            { id: "review", label: "Review signing", default: true },
            { id: "wait", label: "Leave waiting" },
          ],
        });
        const decision = cardStore.listOpen().find((card) => card.taskId === "captain-action")!;
        expect(answer.text).toContain(decision.id);
        expect(decision.actions.map((action) => action.effect)).toEqual([undefined, undefined]);
        await vi.waitFor(() =>
          expect(tasks.get("captain-action")?.gate).toMatchObject({
            kind: "captain",
            ref: decision.id,
          }),
        );
      } else {
        for (const id of ["first", "second", "captain-action"]) {
          expect(tasks.get(id)?.status).toBe("open");
          expect(opened()).not.toContain(id);
        }
      }
      for (const id of ["manual", "unapproved", "backlog", "blocked", "gated", "unrelated"]) {
        expect(tasks.get(id)?.status).toBe("open");
        expect(opened()).not.toContain(id);
        expect(text).not.toContain(`"${id}"`);
      }
      expect(tasks.get("backlog")?.startPolicy).toBe("on-request");
      expect(tasks.get("gated")?.gate).toEqual({ kind: "captain", ref: "later-choice" });
    },
  );

  it("refs a shell settle wake after the close purge so it survives and anchors the turn", async () => {
    const { supervisor, tasks, inbox } = setup(fakeCrewmate());
    supervisor.setFirstmateHooks({
      notifyOp: (text, origin, ref) => {
        inbox.enqueueWake(FIRSTMATE_RECIPIENT, text, origin, ref);
      },
      retryConverse: vi.fn(),
    });
    seedTask(tasks, { id: "shell", title: "Leftover", status: "idle", worktreeDir: "/work" });
    inbox.enqueue(FIRSTMATE_RECIPIENT, "stale wake", "shell");

    await supervisor.settling.settle.requestDiscard("shell");

    const rows = inbox.allFor(FIRSTMATE_RECIPIENT);
    expect(rows.map((row) => row.ref)).toEqual(["shell"]);
    expect(rows.map(renderWake)[0]).toContain(
      'the captain chose discard for task shell "Leftover"',
    );
  });

  it("never wakes for the Firstmate's own settle_task refusal", async () => {
    const crewmate = fakeCrewmate();
    const { supervisor, tasks, workspace, ops } = setup(crewmate);
    seedTask(tasks, { id: "done", title: "Half-done", status: "idle", worktreeDir: "/work" });
    vi.mocked(workspace.taskWorkStatus).mockResolvedValue({ dirty: true, unlandedCommits: 1 });

    // The agent's own tool call already receives this text as its result.
    expect(await supervisor.settling.settle.settleTask("done", "discard")).toContain(
      "uncommitted edits",
    );
    expect(settleWakes(ops)).toEqual([]);
  });

  it("catches a rejected merge, releases its guard, and permits an independent task while it waits", async () => {
    const operation = deferred<{ ok: boolean; text: string }>();
    const mergePullRequest = vi.fn(() => operation.promise);
    const { supervisor, tasks } = setup(fakeCrewmate(), { mergePullRequest });
    seedTask(tasks, { id: "merge", title: "PR", status: "idle", worktreeDir: "/pr" });
    seedTask(tasks, { id: "other", title: "Other", status: "idle", worktreeDir: "/other" });
    vi.spyOn(supervisor.facts, "taskDelivery").mockReturnValue("direct-pr");
    const id = supervisor.addFirstmateCard({
      requiredActions: [],
      taskId: "merge",
      title: "Settle",
      body: "<p>Pick the course to take.</p><p>Both keep the crew on schedule.</p>",
      actions: [{ id: "merge-pr", label: "Merge PR", default: true, effect: SETTLE_MERGE }],
    });
    supervisor.cardActions.act(id, "merge-pr");
    expect(
      await supervisor.settling.settle.settleTask("merge", "land", undefined, "captain"),
    ).toContain("already in progress");
    expect(
      await supervisor.settling.settle.settleTask("merge", "merge-pr", undefined, "captain"),
    ).toContain("already in progress");
    expect(await supervisor.settling.settle.settleTask("other", "discard")).toBe(discardedText());
    operation.reject(new Error("GitHub is unreachable"));
    // The feed says what it means; the raw failure is kept on the record.
    await vi.waitFor(() =>
      expect(settleLines(tasks, "merge")).toContain(cannotMergeText(PLAIN_PROBLEM_FALLBACK)),
    );
    expect(tasks.timeline("merge").find((event) => event.data?.problem)).toMatchObject({
      kind: "note",
      feed: false,
      text: "Could not complete merge-pr for task merge: GitHub is unreachable",
    });
    mergePullRequest.mockResolvedValue({ ok: false, text: "PR merge blocked: CI is red." });
    expect(
      await supervisor.settling.settle.settleTask("merge", "merge-pr", undefined, "captain"),
    ).toBe("PR merge blocked: CI is red.");
    expect(mergePullRequest).toHaveBeenCalledTimes(2);
  });

  it("reports landing refusals and shell discard failures instead of dropping them", async () => {
    const { supervisor, tasks, workspace, events } = setup(fakeCrewmate());
    seedTask(tasks, { id: "land", title: "Branch", status: "idle", worktreeDir: "/work" });
    vi.mocked(workspace.landTaskWork).mockRejectedValue(new Error("The main worktree is dirty."));
    const id = supervisor.addFirstmateCard({
      requiredActions: [],
      taskId: "land",
      title: "Settle",
      body: "<p>Pick the course to take.</p><p>Both keep the crew on schedule.</p>",
      actions: [{ id: "land", label: "Land", default: true, effect: SETTLE_MERGE }],
    });
    supervisor.cardActions.act(id, "land");
    await vi.waitFor(() =>
      expect(settleLines(tasks, "land")).toContain(cannotMergeText(PLAIN_PROBLEM_FALLBACK)),
    );
    expect(tasks.timeline("land").find((event) => event.data?.problem)).toMatchObject({
      kind: "note",
      text: "Cannot merge: The main worktree is dirty.",
      data: { problem: "The main worktree is dirty." },
    });
    vi.mocked(workspace.removeTaskWorktree).mockRejectedValue(new Error("Cleanup failed."));
    await supervisor.settling.settle.requestDiscard("land");
    expect(settleLines(tasks, "land")).toContain(`Could not discard: ${PLAIN_PROBLEM_FALLBACK}`);
    // The row closed but its worktree is still there, so a second discard
    // retries the cleanup instead of claiming there is nothing left (WI-7).
    expect(tasks.get("land")).toMatchObject({ status: "dropped", workspaceState: "present" });
    vi.mocked(workspace.removeTaskWorktree).mockResolvedValue(undefined);
    expect(await supervisor.settling.settle.settleTask("land", "discard")).toBe(discardedText());
    expect(tasks.get("land")).toMatchObject({
      status: "dropped",
      closedReason: "discarded",
      workspaceState: "removed",
    });
  });
});
