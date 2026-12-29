/**
 * A running task's next conversation when its model left every level
 * (docs/routing.md, "A model that left every level"): a reopen after a quit
 * and the context-limit restart keep the routed model only while a level in
 * Settings → Intelligence → Models still holds it or the task names it;
 * otherwise the task routes again, records that choice, and says so once.
 * Each case drives a real CrewSupervisor through the crew harness over a
 * real Router and a real ModelSlots record, so taking a model off its levels
 * is the same `setSlotMembership` call the Models board makes.
 */
import { softHoldWords } from "@shared/holds";
import { inLanguage } from "@shared/i18n/current";
import { englishOf, said, wordSaid } from "@shared/i18n/said";
import { wordedActivity } from "@shared/i18n/wordedActivity";
import { offeringKey } from "@shared/modelSlots";
import { expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import {
  accountPicks,
  dawn,
  dusk,
  luna,
  opus,
  pausedAccounts,
  type Ref,
  realRouting,
  relaunchAndSteer,
  reroutedNotes,
  routedModels,
  served,
  sol,
  startedOnSol,
  terra,
  waitNotes,
} from "../../../tests/helpers/leftModelWorld";
import { heldSteerText } from "../pi/crewTools";
import { type AccountPool, AccountSelector } from "../routing/accountRouter";
import type { Router } from "../routing/router";
import { openInMemoryDatabase } from "../storage/db";
import { DecisionStore } from "../storage/decisionStore";
import { seedTask } from "../tasks/seedTask";
import { TaskProtocol } from "../tasks/taskProtocol";
import { TaskService } from "../tasks/taskService";
import { TaskTimeline } from "../tasks/taskTimeline";
import { TIMELINE_CAP } from "../tasks/timelineCompaction";
import type { CrewmateSpec } from "./crewSession";
import type { AccountAttachment } from "./crewSupervisorOptions";

fakeCrewTimersEachTest();

it("routes a reopened task again, once and said once, when its model left every level", async () => {
  const routing = realRouting();
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Read the project",
    intent: intentOf("read the project and report"),
  });
  await tick();
  expect(h.specs[0]?.model).toEqual(sol);
  crewmate.finishPrompt();
  await tick();
  await h.supervisor.disposeAll();

  routing.takeSolOffEveryLevel();

  const reopened = await relaunchAndSteer(h, taskId);
  expect(reopened?.model).toEqual(terra);
  expect(routedModels(h, taskId)).toEqual([sol.id, terra.id]);
  expect(h.tasks.get(taskId)?.model).toBe(offeringKey(terra));
  // The line names both models as Settings does, saved as a fact any language words.
  const line = said("crewmateRoutedAgain", {
    left: h.router?.modelLabel(sol) ?? "",
    model: h.router?.modelLabel(terra) ?? "",
  });
  expect(reroutedNotes(h, taskId)).toEqual([englishOf(line)]);
  expect(
    h.tasks.timeline(taskId).find((entry) => entry.data && "rerouted" in entry.data)?.data?.said,
  ).toEqual(line);

  // The next reopen finds Terra on a level: it keeps it, and says nothing more.
  const again = await relaunchAndSteer(h, taskId);
  expect(again?.model).toEqual(terra);
  expect(routedModels(h, taskId)).toEqual([sol.id, terra.id]);
  expect(reroutedNotes(h, taskId)).toHaveLength(1);
});

it("opens the context-limit restart's new conversation on a model a level holds", async () => {
  const routing = realRouting();
  const crewmate = fakeCrewmate({ model: sol });
  const restarted = fakeCrewmate({
    model: terra,
    sessionId: "s2",
    resume: { backend: "pi", sessionFile: "/tmp/s2.jsonl" },
  });
  const h = setup(crewmate, { realRouter: routing.make, crewmates: [restarted] });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Read the big logs",
    intent: intentOf("read every log part and report"),
  });
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
  expect(h.sessionSpecs[0]?.model).toEqual(sol);

  routing.takeSolOffEveryLevel();

  crewmate.emit({
    type: "turn_failed",
    taskId,
    error: "This request exceeds the context window. Shorten it before trying again.",
    contextOverflow: true,
  });
  crewmate.emit({ type: "turn_end", taskId });
  crewmate.finishPrompt();
  await tick();

  await vi.waitFor(() => expect(h.sessionSpecs).toHaveLength(2));
  const opened = h.sessionSpecs[1]?.shape;
  expect(opened?.turns === "rolling" && opened.record.resume).toBeUndefined();
  expect(h.sessionSpecs[1]?.model).toEqual(terra);
  expect(routedModels(h, taskId)).toEqual([sol.id, terra.id]);
  expect(reroutedNotes(h, taskId)).toHaveLength(1);
});

it("keeps a model the task names on reopen, whatever the levels hold", async () => {
  const routing = realRouting();
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Read the project",
    intent: intentOf("read the project on sol"),
    shape: { override_model_id: offeringKey(sol) },
  });
  await tick();
  expect(h.specs[0]?.model).toEqual(sol);
  crewmate.finishPrompt();
  await tick();
  await h.supervisor.disposeAll();

  routing.takeSolOffEveryLevel();

  const reopened = await relaunchAndSteer(h, taskId);
  expect(reopened?.model).toEqual(sol);
  expect(routedModels(h, taskId)).toEqual([sol.id]);
  expect(reroutedNotes(h, taskId)).toEqual([]);
});

it("words the reroute's Activity line from its saved fact", async () => {
  const routing = realRouting();
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const taskId = await startedOnSol(h, crewmate);
  routing.takeSolOffEveryLevel();
  await relaunchAndSteer(h, taskId);

  // The record's own read: the Activity row carries the fact for the window to word.
  const record = new TaskProtocol({
    tasks: h.tasks,
    repos: { get: () => undefined },
    cards: { listOpen: () => [], snapshot: () => [] },
    broadcastEvent: () => {},
    emit: () => {},
    now: () => Date.now(),
    coalesceMs: 0,
    timeline: new TaskTimeline({ tasks: h.tasks }),
  }).detail(taskId);
  const fact = said("crewmateRoutedAgain", {
    left: h.router?.modelLabel(sol) ?? "",
    model: h.router?.modelLabel(terra) ?? "",
  });
  const row = record.activityLog.find((line) => line.said?.m === fact.m);
  expect(row).toMatchObject({ text: englishOf(fact), said: fact });
  // A window in German shows the line in German, both as the Activity row and
  // as the timeline reading of its event, which the record draws in its place.
  const german = inLanguage("de", () => wordSaid(fact));
  expect(german).not.toBe(englishOf(fact));
  const shown = inLanguage("de", () => wordedActivity(record));
  expect(shown.activityLog.find((line) => line.id === row?.id)?.text).toBe(german);
  const reading = shown.timeline?.find(
    (entry) =>
      entry.entry.content.ref.source === "task-event" &&
      entry.entry.content.ref.eventId === row?.id,
  );
  expect(reading?.entry.summary).toBe(german);
});

it("words the reroute's whole line where a custom connection's long model names would pass a summary's length", () => {
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db });
  const { id } = seedTask(tasks, {
    id: "reroute-long",
    title: "Tidy the release notes",
    status: "idle",
  });
  // A custom connection's model reads by its id, which runs up to 256 characters.
  const named = (tail: string) =>
    `acme-research/${"fine-tuned-checkpoint-".repeat(11)}${tail}`.slice(-256);
  const fact = said("crewmateRoutedAgain", { left: named("old"), model: named("new") });
  // As TaskMoves records a reroute.
  tasks.placement.recordMove(id, {
    model: { provider: "custom-acme", id: named("new") },
    accountId: null,
    actor: "host",
    text: englishOf(fact),
    data: { rerouted: {}, said: fact, feedLine: true },
  });
  const record = new TaskProtocol({
    tasks,
    repos: { get: () => undefined },
    cards: { listOpen: () => [], snapshot: () => [] },
    broadcastEvent: () => {},
    emit: () => {},
    now: () => Date.now(),
    coalesceMs: 0,
    timeline: new TaskTimeline({ tasks }),
  }).detail(id);
  const german = inLanguage("de", () => wordSaid(fact)) ?? "";
  const shown = inLanguage("de", () => wordedActivity(record));
  const row = record.activityLog.find((line) => line.said?.m === fact.m);
  const reading = shown.timeline?.find(
    (entry) =>
      entry.entry.content.ref.source === "task-event" &&
      entry.entry.content.ref.eventId === row?.id,
  );
  expect(german).toContain(named("new"));
  expect(reading?.entry.summary).toBe(german);
  db.close();
});

it("routes to another provider's model with the account the selector picks, recorded once", async () => {
  const routing = realRouting([sol, opus]);
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const taskId = await startedOnSol(h, crewmate);
  routing.takeSolOffEveryLevel(opus);

  const pool: AccountPool = {
    list: (providerId) =>
      [
        { id: "acct-codex", providerId: "openai-codex", label: "personal", enabled: true },
        { id: "acct-claude", providerId: "anthropic-claude", label: "work", enabled: true },
      ].filter((account) => !providerId || account.providerId === providerId),
    pinnedAccount: () => undefined,
    connectedSync: () => true,
    withheldReason: () => undefined,
    markSelected: vi.fn(),
  };
  const selector = new AccountSelector({
    pool,
    quota: { latest: () => undefined },
    flagshipAccountId: () => null,
    decisions: new DecisionStore(h.db),
  });
  const accounts: AccountAttachment = {
    selectForSpawn: (task, provider, crew) => selector.selectForSpawn(task, provider, crew),
    pickForSpawn: (task, provider, crew) => selector.pickForSpawn(task, provider, crew),
    reselectForResume: (task, held) => selector.reselectForResume(task, held),
    labelOf: (id) => selector.labelOf(id),
  };

  const reopened = await relaunchAndSteer(h, taskId, opus, accounts);
  expect(reopened?.model).toEqual(opus);
  expect(routedModels(h, taskId)).toEqual([sol.id, opus.id]);
  expect(h.tasks.get(taskId)?.accountId).toBe("acct-claude");
  expect(accountPicks(h, taskId)).toEqual(["anthropic-claude/acct-claude"]);
  expect(pool.markSelected).toHaveBeenCalledWith("acct-claude");
  expect(reroutedNotes(h, taskId)).toHaveLength(1);
});

it("opens nothing and records no account pick when the task stops while its account is picked", async () => {
  const routing = realRouting();
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const taskId = await startedOnSol(h, crewmate);
  routing.takeSolOffEveryLevel();

  const paused = pausedAccounts("acct-codex", () => {
    h.tasks.close(taskId, { status: "dropped", reason: "cancelled", actor: "captain" });
  });
  const reopening = relaunchAndSteer(h, taskId, terra, paused.accounts);
  await tick();
  paused.release();
  const reopened = await reopening;

  expect(reopened).toBeUndefined();
  expect(routedModels(h, taskId)).toEqual([sol.id]);
  expect(paused.recorded).not.toHaveBeenCalled();
  expect(reroutedNotes(h, taskId)).toEqual([]);
});

it("takes the replacement routing picks now when the first leaves its level while the account is picked", async () => {
  const routing = realRouting([sol, terra, luna]);
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const taskId = await startedOnSol(h, crewmate);
  routing.takeSolOffEveryLevel();

  // While the account for Terra is picked, Terra leaves every level and Luna takes high.
  const paused = pausedAccounts("acct-codex", () => {
    routing.takeOffEveryLevel(terra);
    routing.placeHigh(luna);
  });
  const reopening = relaunchAndSteer(h, taskId, luna, paused.accounts);
  await tick();
  paused.release();
  const reopened = await reopening;

  expect(reopened?.model).toEqual(luna);
  expect(routedModels(h, taskId)).toEqual([sol.id, luna.id]);
  // Only the pick for the model committed is recorded.
  expect(paused.recorded).toHaveBeenCalledTimes(1);
  expect(reroutedNotes(h, taskId)).toEqual([
    englishOf(
      said("crewmateRoutedAgain", {
        left: h.router?.modelLabel(sol) ?? "",
        model: h.router?.modelLabel(luna) ?? "",
      }),
    ),
  ]);
});

it("opens nothing and records no pick when the task stops while a pick that finds no account waits", async () => {
  const routing = realRouting();
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const taskId = await startedOnSol(h, crewmate);
  routing.takeSolOffEveryLevel();

  const paused = pausedAccounts(undefined, () => {
    h.tasks.close(taskId, { status: "dropped", reason: "cancelled", actor: "captain" });
  });
  const reopening = relaunchAndSteer(h, taskId, terra, paused.accounts);
  await tick();
  paused.release();

  expect(await reopening).toBeUndefined();
  expect(routedModels(h, taskId)).toEqual([sol.id]);
  expect(paused.recorded).not.toHaveBeenCalled();
  expect(waitNotes(h, taskId)).toEqual([]);
});

it("waits and says so once when no other model can take the task, and its lane holds meanwhile", async () => {
  const routing = realRouting();
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const taskId = await startedOnSol(h, crewmate);
  routing.takeSolOffEveryLevel();

  // No account serves Terra: nothing on the levels can take the task.
  const noAccount = pausedAccounts(undefined, () => {});
  noAccount.release();
  const specs: CrewmateSpec[] = [];
  const relaunched = reboot(
    h,
    vi.fn(async () => fakeCrewmate({ model: terra })),
    { specs, router: h.router as unknown as Router, accounts: noAccount.accounts },
  );
  expect(await relaunched.steer.steerCrewmate(taskId, "carry on")).toBe("recorded-retrying");
  await tick();
  expect(specs).toEqual([]);
  expect(routedModels(h, taskId)).toEqual([sol.id]);
  const words = englishOf(said("crewmateWaitsForModel", { left: h.router?.modelLabel(sol) ?? "" }));
  expect(waitNotes(h, taskId)).toEqual([words]);
  // While nothing changed, the lane holds: the next message is kept, not tried.
  expect(await relaunched.steer.steerCrewmate(taskId, "and the logs")).toBe("recorded-held");
  // The first mate hears the hold and its way out.
  expect(heldSteerText(taskId, relaunched.facts.laneHold(taskId))).toContain(
    softHoldWords("model-levels", "firstmate"),
  );
  await relaunched.disposeAll();

  // The next launch's inbox sweep meets the same wait: the messages go back
  // undelivered, their delivery attempts unspent.
  const swept = reboot(
    h,
    vi.fn(async () => fakeCrewmate({ model: terra })),
    { specs, router: h.router as unknown as Router, accounts: noAccount.accounts },
  );
  await swept.watch.sweepInbox(Date.now() + 60_000);
  await tick();
  expect(specs).toEqual([]);
  expect(
    h.db
      .prepare("SELECT attempts, delivered_at FROM inbox WHERE recipient = ? ORDER BY id")
      .all(taskId),
  ).toEqual([
    { attempts: 0, delivered_at: null },
    { attempts: 0, delivered_at: null },
  ]);
  await swept.disposeAll();

  expect(await relaunchAndSteer(h, taskId, terra, noAccount.accounts)).toBeUndefined();
  expect(waitNotes(h, taskId)).toEqual([words]);
});

// The captain's ask after #1784, "check other hasNoteWith guards for the same
// fault": past the cap the wait's line folded as it was written, so each later
// launch said it again, in the feed too.
it("says a wait for a model once across launches on a timeline past the compaction cap", async () => {
  const routing = realRouting();
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const taskId = await startedOnSol(h, crewmate);
  for (let pass = 1; pass <= TIMELINE_CAP + 1; pass += 1)
    h.tasks.turns.recordReport(taskId, { text: `Pass ${pass} of the nightly build is green.` });
  routing.takeSolOffEveryLevel();
  const noAccount = pausedAccounts(undefined, () => {});
  noAccount.release();
  expect(await relaunchAndSteer(h, taskId, terra, noAccount.accounts)).toBeUndefined();
  expect(await relaunchAndSteer(h, taskId, terra, noAccount.accounts)).toBeUndefined();
  const words = englishOf(said("crewmateWaitsForModel", { left: h.router?.modelLabel(sol) ?? "" }));
  expect(waitNotes(h, taskId)).toEqual([words]);
});

it("keeps the latest model the captain named by a move, whatever the levels hold", async () => {
  const routing = realRouting();
  const crewmate = fakeCrewmate({ model: sol });
  const moved = fakeCrewmate({ model: terra, sessionId: "s2" });
  const h = setup(crewmate, { realRouter: routing.make, crewmates: [moved] });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Read the project",
    intent: intentOf("read the project and report"),
  });
  await tick();
  crewmate.finishPrompt();
  await tick();
  await h.supervisor.moves.runMove(taskId, { by: "captain", model: offeringKey(terra) });
  await vi.waitFor(() => expect(h.specs.at(-1)?.model).toEqual(terra));
  await h.supervisor.disposeAll();

  routing.takeOffEveryLevel(terra);

  const reopened = await relaunchAndSteer(h, taskId);
  expect(reopened?.model).toEqual(terra);
  expect(routedModels(h, taskId)).toEqual([sol.id, terra.id]);
  expect(reroutedNotes(h, taskId)).toEqual([]);
});

it("routes again when the defaults standing in for levels leave the model out", async () => {
  const routing = realRouting([sol, terra, luna]);
  const crewmate = fakeCrewmate({ model: luna });
  const h = setup(crewmate, { realRouter: routing.make });
  routing.takeOffEveryLevel(sol);
  routing.placeHigh(luna);
  const { taskId } = await h.supervisor.intake.commission({
    title: "Read the project",
    intent: intentOf("read the project and report"),
  });
  await tick();
  expect(h.specs[0]?.model).toEqual(luna);
  crewmate.finishPrompt();
  await tick();
  await h.supervisor.disposeAll();

  // Every level emptied: the starter map's Sol and Terra stand in, without Luna.
  routing.takeOffEveryLevel(luna);
  routing.takeOffEveryLevel(terra);

  const reopened = await relaunchAndSteer(h, taskId, sol);
  expect(reopened?.model).toEqual(sol);
  expect(routedModels(h, taskId)).toEqual([luna.id, sol.id]);
  expect(reroutedNotes(h, taskId)).toHaveLength(1);
});

it("routes a custom connection's task only among that connection's models, on its account", async () => {
  const routing = realRouting([sol, terra, dawn, dusk]);
  const accounts: AccountAttachment = {
    selectForSpawn: vi.fn(async (_task: string, provider: string) =>
      provider === served ? "acct-custom" : "acct-codex",
    ),
    reselectForResume: vi.fn(async (_taskId: string, held: string | null) => ({
      ...(held ? { accountId: held } : {}),
      changed: false,
    })),
    labelOf: () => "personal",
  };
  const crewmate = fakeCrewmate({ model: dawn });
  const h = setup(crewmate, { realRouter: routing.make, accounts });
  routing.takeOffEveryLevel(sol);
  routing.placeHigh(dawn);
  const { taskId } = await h.supervisor.intake.commission({
    title: "Read the project",
    intent: intentOf("read the project and report"),
  });
  await tick();
  expect(h.specs[0]?.model).toEqual(dawn);
  expect(h.tasks.get(taskId)?.accountId).toBe("acct-custom");
  crewmate.finishPrompt();
  await tick();
  await h.supervisor.disposeAll();

  routing.takeOffEveryLevel(dawn);
  routing.placeHigh(sol);
  routing.placeHigh(dusk);

  const reopened = await relaunchAndSteer(h, taskId, dusk, accounts);
  expect(reopened?.model).toEqual(dusk);
  expect(routedModels(h, taskId)).toEqual([dawn.id, dusk.id]);
  expect(h.tasks.get(taskId)?.accountId).toBe("acct-custom");
  expect(reroutedNotes(h, taskId)).toHaveLength(1);
});

it("keeps the context-limit restart through a wait for a model, then opens it fresh", async () => {
  const routing = realRouting();
  let terraSignedIn = false;
  const accountFor = (crew?: { model?: string }) =>
    crew?.model === terra.id && !terraSignedIn ? undefined : "acct-codex";
  const accounts: AccountAttachment = {
    selectForSpawn: vi.fn(async (_task: string, _provider: string, crew?: { model?: string }) =>
      accountFor(crew),
    ),
    pickForSpawn: vi.fn(async (_task: string, _provider: string, crew?: { model?: string }) => {
      const accountId = accountFor(crew);
      return { ...(accountId ? { accountId } : {}), record: () => {}, selected: () => {} };
    }),
    reselectForResume: vi.fn(async (_taskId: string, held: string | null) => ({
      ...(held ? { accountId: held } : {}),
      changed: false,
    })),
    labelOf: () => "personal",
  };
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make, accounts });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Read the big logs",
    intent: intentOf("read every log part and report"),
  });
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));

  // While the task runs, Sol leaves every level, and Terra has no account.
  routing.takeSolOffEveryLevel();
  crewmate.emit({
    type: "turn_failed",
    taskId,
    error: "This request exceeds the context window. Shorten it before trying again.",
    contextOverflow: true,
  });
  crewmate.emit({ type: "turn_end", taskId });
  crewmate.finishPrompt();
  await tick();
  await tick();
  // The restart meets the wait: nothing opens, and it says so once.
  expect(h.sessionSpecs).toHaveLength(1);
  expect(waitNotes(h, taskId)).toHaveLength(1);
  await h.supervisor.disposeAll();

  // A later launch where Terra is signed in opens the kept restart fresh on Terra.
  terraSignedIn = true;
  const opened = await relaunchAndSteer(h, taskId, terra, accounts);
  expect(opened?.model).toEqual(terra);
  // A new conversation, not the one the context limit filled.
  expect(opened?.resumeToken).toBeUndefined();
  expect(routedModels(h, taskId)).toEqual([sol.id, terra.id]);
});

it("waits rather than let the starter map stand in when the only model on the levels has no account", async () => {
  const routing = realRouting([sol, terra, luna, opus]);
  const accountFor = (provider: string) => (provider === opus.provider ? undefined : "acct-codex");
  const accounts: AccountAttachment = {
    selectForSpawn: vi.fn(async (_task: string, provider: string) => accountFor(provider)),
    pickForSpawn: vi.fn(async (_task: string, provider: string) => {
      const accountId = accountFor(provider);
      return { ...(accountId ? { accountId } : {}), record: () => {}, selected: () => {} };
    }),
    reselectForResume: vi.fn(async (_taskId: string, held: string | null) => ({
      ...(held ? { accountId: held } : {}),
      changed: false,
    })),
    labelOf: () => "personal",
  };
  const crewmate = fakeCrewmate({ model: luna });
  const h = setup(crewmate, { realRouter: routing.make, accounts });
  routing.takeOffEveryLevel(sol);
  routing.takeOffEveryLevel(terra);
  routing.placeHigh(luna);
  const { taskId } = await h.supervisor.intake.commission({
    title: "Read the project",
    intent: intentOf("read the project and report"),
  });
  await tick();
  expect(h.specs[0]?.model).toEqual(luna);
  crewmate.finishPrompt();
  await tick();
  await h.supervisor.disposeAll();

  // Luna leaves every level, and Opus, with no account here, takes high alone.
  routing.takeOffEveryLevel(luna);
  routing.placeHigh(opus);

  // Passing over Opus leaves no level model: the starter map's Sol does not stand in.
  expect(await relaunchAndSteer(h, taskId, sol, accounts)).toBeUndefined();
  expect(routedModels(h, taskId)).toEqual([luna.id]);
  expect(waitNotes(h, taskId)).toHaveLength(1);
});

// INF-5438 finding 3 and 4: a context-limit restart that waited for a model
// opens fresh by itself once an account can serve one - with no new message
// and no relaunch - its brief served on its first turn. Outside request
// #1523: after that brief comes the yes the captain gave during the task.
it("opens a restart that waited for a model once an account serves one, with no message or relaunch", async () => {
  const routing = realRouting();
  let terraSignedIn = false;
  const accountFor = (crew?: { model?: string }) =>
    crew?.model === terra.id && !terraSignedIn ? undefined : "acct-codex";
  const accounts: AccountAttachment = {
    selectForSpawn: vi.fn(async (_task: string, _provider: string, crew?: { model?: string }) =>
      accountFor(crew),
    ),
    pickForSpawn: vi.fn(async (_task: string, _provider: string, crew?: { model?: string }) => {
      const accountId = accountFor(crew);
      return { ...(accountId ? { accountId } : {}), record: () => {}, selected: () => {} };
    }),
    reselectForResume: vi.fn(async (_taskId: string, held: string | null) => ({
      ...(held ? { accountId: held } : {}),
      changed: false,
    })),
    labelOf: () => "personal",
    // What a pick reads of the accounts: Terra's sign-in is part of it.
    servingState: () => `terra:${terraSignedIn}`,
  };
  const crewmate = fakeCrewmate({ model: sol });
  const fresh = fakeCrewmate({ model: terra, sessionId: "s2" });
  const h = setup(crewmate, { realRouter: routing.make, accounts, crewmates: [fresh] });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Read the big logs",
    intent: intentOf("read every log part and report"),
  });
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
  h.tasks.delivery.recordAllowance(taskId, {
    words: 'You chose "Allow for this task" on "May I read the archived logs?"',
    covers: "read the archived log parts on the shared drive, for the rest of this task",
    card: "card-archived-logs",
    at: Date.now(),
  });
  routing.takeSolOffEveryLevel();
  crewmate.emit({
    type: "turn_failed",
    taskId,
    error: "This request exceeds the context window. Shorten it before trying again.",
    contextOverflow: true,
  });
  crewmate.emit({ type: "turn_end", taskId });
  crewmate.finishPrompt();
  await tick();
  await tick();
  expect(h.sessionSpecs).toHaveLength(1);
  expect(waitNotes(h, taskId)).toHaveLength(1);

  terraSignedIn = true;
  await h.supervisor.watch.sweepInbox(Date.now() + 60_000);
  await vi.waitFor(() => expect(h.sessionSpecs).toHaveLength(2));
  expect(h.sessionSpecs[1]?.model).toEqual(terra);
  // A new conversation, not the one that ran out of room.
  const reopened = h.sessionSpecs[1]?.shape;
  expect(reopened?.turns === "rolling" && reopened.record.resume).toBeUndefined();
  expect(routedModels(h, taskId)).toEqual([sol.id, terra.id]);
  await vi.waitFor(() => expect(fresh.promptCalls).toHaveLength(1));
  const first = fresh.promptCalls[0] ?? "";
  expect(first).toContain("read every log part and report");
  expect(first.slice(first.lastIndexOf("read every log part and report"))).toContain(
    "read the archived log parts on the shared drive, for the rest of this task",
  );
  await tick();
  expect(fresh.promptCalls).toHaveLength(1);
  await h.supervisor.disposeAll();
});

// INF-5438 finding 4: a wait on a computer that runs work ends when a model
// only that computer serves takes a level, though nothing here changed.
it("waits rather than announce a model the account picked does not list", async () => {
  const routing = realRouting();
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const taskId = await startedOnSol(h, crewmate);
  routing.takeSolOffEveryLevel();
  // The Codex account is picked for Terra but lists only Sol.
  const accounts: AccountAttachment = {
    selectForSpawn: vi.fn(async () => "acct-codex"),
    pickForSpawn: vi.fn(async () => ({
      accountId: "acct-codex",
      record: () => {},
      selected: () => {},
    })),
    reselectForResume: vi.fn(async (_taskId: string, held: string | null) => ({
      ...(held ? { accountId: held } : {}),
      changed: false,
    })),
    labelOf: () => "personal",
    serves: (_accountId, model) => model.id === sol.id,
  };
  expect(await relaunchAndSteer(h, taskId, terra, accounts)).toBeUndefined();
  expect(routedModels(h, taskId)).toEqual([sol.id]);
  expect(reroutedNotes(h, taskId)).toEqual([]);
  expect(waitNotes(h, taskId)).toHaveLength(1);
});

// INF-5438 finding 6: the move is recorded only once the conversation opened
// on the model routing chose; one that opened on another records nothing.
it("records no move when the conversation opens on another model than routing chose", async () => {
  const routing = realRouting();
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const taskId = await startedOnSol(h, crewmate);
  routing.takeSolOffEveryLevel();
  // The runtime could not resolve Terra and opened on Sol.
  const asked = await relaunchAndSteer(h, taskId, sol);
  expect(asked?.model).toEqual(terra);
  expect(routedModels(h, taskId)).toEqual([sol.id]);
  expect(reroutedNotes(h, taskId)).toEqual([]);
});

// INF-5438 round 6 finding 1: a conversation created on another model than
// routing chose takes no words - the steer stays undelivered for the next
// open - and the task waits, saying so once.
it("sends no words to a conversation created on another model than routing chose, and waits", async () => {
  const routing = realRouting();
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const taskId = await startedOnSol(h, crewmate);
  routing.takeSolOffEveryLevel();
  const specs: CrewmateSpec[] = [];
  // The runtime could not resolve Terra and created the conversation on Sol.
  const wrong = fakeCrewmate({ model: sol });
  const relaunched = reboot(
    h,
    vi.fn(async () => wrong),
    { specs, router: h.router as unknown as Router },
  );
  await relaunched.steer.steerCrewmate(taskId, "carry on").catch(() => undefined);
  await tick();
  expect(specs[0]?.model).toEqual(terra);
  expect(wrong.promptCalls).toEqual([]);
  // The words wait in the task's inbox for a conversation that can take them.
  expect(h.inbox.allFor(taskId).map((row) => JSON.stringify(row))).toEqual([
    expect.stringContaining("carry on"),
  ]);
  expect(relaunched.moves.waitsForModel(taskId)).toBe(true);
  expect(waitNotes(h, taskId)).toHaveLength(1);
  expect(routedModels(h, taskId)).toEqual([sol.id]);
  await relaunched.disposeAll();
});

// INF-5438 round 6 finding 3: routing that changes while the conversation
// opens discards the obsolete pick - a model back on a level is kept, and a
// replacement that left takes the current choice - and the conversation
// opened on the obsolete pick takes no words.
it("takes routing's current choice when the levels change while the conversation opens", async () => {
  const routing = realRouting([sol, terra, luna]);
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const taskId = await startedOnSol(h, crewmate);
  routing.takeSolOffEveryLevel();
  const specs: CrewmateSpec[] = [];
  const opened: ReturnType<typeof fakeCrewmate>[] = [];
  const relaunched = reboot(
    h,
    vi.fn(async () => {
      const model = specs.at(-1)?.model ?? sol;
      // While Terra opens, the person takes it off every level and places Luna.
      if (opened.length === 0) {
        routing.takeOffEveryLevel(terra);
        routing.placeHigh(luna);
      }
      const session = fakeCrewmate({ model });
      opened.push(session);
      return session;
    }),
    { specs, router: h.router as unknown as Router },
  );
  await relaunched.steer.steerCrewmate(taskId, "carry on").catch(() => undefined);
  await tick();
  expect(specs.map((spec) => spec.model)).toEqual([terra, luna]);
  expect(opened[0]?.promptCalls).toEqual([]);
  expect(opened[1]?.promptCalls).toEqual(["carry on"]);
  expect(routedModels(h, taskId)).toEqual([sol.id, luna.id]);
  expect(reroutedNotes(h, taskId)).toHaveLength(1);
  await relaunched.disposeAll();
});

it("keeps the routed model when it is back on a level by the time the conversation opens", async () => {
  const routing = realRouting();
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const taskId = await startedOnSol(h, crewmate);
  routing.takeSolOffEveryLevel();
  const specs: CrewmateSpec[] = [];
  const opened: ReturnType<typeof fakeCrewmate>[] = [];
  const relaunched = reboot(
    h,
    vi.fn(async () => {
      // While Terra opens, the person puts Sol back on high.
      if (opened.length === 0) routing.placeHigh(sol);
      const session = fakeCrewmate({ model: specs.at(-1)?.model ?? sol });
      opened.push(session);
      return session;
    }),
    { specs, router: h.router as unknown as Router },
  );
  await relaunched.steer.steerCrewmate(taskId, "carry on").catch(() => undefined);
  await tick();
  expect(specs.map((spec) => spec.model)).toEqual([terra, sol]);
  expect(opened[0]?.promptCalls).toEqual([]);
  expect(opened[1]?.promptCalls).toEqual(["carry on"]);
  expect(routedModels(h, taskId)).toEqual([sol.id]);
  expect(reroutedNotes(h, taskId)).toEqual([]);
  await relaunched.disposeAll();
});

// INF-5438 round 6 finding 4, round 7 finding 5: the move on a computer that
// runs work records the account that computer answers it bound, only when
// that account serves the model there; a conversation bound to any other
// passes that model over, and the task waits once nothing else can take it.
it("opens nothing and says nothing while this Mac's accounts have not said what they serve", async () => {
  const models: Ref[] = [sol, terra];
  const routing = realRouting(models);
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const taskId = await startedOnSol(h, crewmate);
  routing.takeSolOffEveryLevel();
  // The next launch has not read its accounts yet.
  models.length = 0;
  const specs: CrewmateSpec[] = [];
  const relaunched = reboot(
    h,
    vi.fn(async () => fakeCrewmate({ model: specs.at(-1)?.model ?? sol })),
    { specs, router: h.router as unknown as Router },
  );
  await relaunched.steer.steerCrewmate(taskId, "carry on").catch(() => undefined);
  await tick();
  expect(specs).toEqual([]);
  expect(relaunched.moves.waitsForModel(taskId)).toBe(true);
  expect(waitNotes(h, taskId)).toEqual([]);
  expect(routedModels(h, taskId)).toEqual([sol.id]);

  // The accounts answer: Sol left every level, so the task routes to Terra.
  models.push(sol, terra);
  expect(relaunched.moves.waitsForModel(taskId)).toBe(false);
  await relaunched.disposeAll();
  expect((await relaunchAndSteer(h, taskId))?.model).toEqual(terra);
  expect(routedModels(h, taskId)).toEqual([sol.id, terra.id]);
  expect(waitNotes(h, taskId)).toEqual([]);
});

// INF-5438 round 7 finding 5: a replacement that opened on another model is
// passed over, and the task tries the other models routing would pick before
// it waits; the one that opens on its model takes the words.
it("tries the next model routing picks when a replacement opens on another model", async () => {
  const routing = realRouting([sol, terra, luna]);
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const taskId = await startedOnSol(h, crewmate);
  // Terra and Luna both take high in Sol's place.
  routing.takeSolOffEveryLevel();
  routing.placeHigh(luna);
  const specs: CrewmateSpec[] = [];
  const opened: ReturnType<typeof fakeCrewmate>[] = [];
  const relaunched = reboot(
    h,
    vi.fn(async () => {
      // The first replacement's runtime could not resolve it and opened on Sol.
      const session = fakeCrewmate({
        model: opened.length === 0 ? sol : (specs.at(-1)?.model ?? sol),
      });
      opened.push(session);
      return session;
    }),
    { specs, router: h.router as unknown as Router },
  );
  await relaunched.steer.steerCrewmate(taskId, "carry on").catch(() => undefined);
  await tick();
  const [first, second] = specs.map((spec) => spec.model?.id);
  expect(specs).toHaveLength(2);
  expect([first, second].sort()).toEqual([luna.id, terra.id].sort());
  expect(opened[0]?.promptCalls).toEqual([]);
  expect(opened[1]?.promptCalls).toEqual(["carry on"]);
  expect(routedModels(h, taskId)).toEqual([sol.id, second]);
  expect(reroutedNotes(h, taskId)).toHaveLength(1);
  expect(waitNotes(h, taskId)).toEqual([]);
  await relaunched.disposeAll();
});

// INF-5438 round 7 finding 2: the account picked here is read again once the
// conversation opened; one that no longer serves the model takes no words.
it("sends no words to a replacement whose account stopped serving it while it opened", async () => {
  const routing = realRouting();
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const taskId = await startedOnSol(h, crewmate);
  routing.takeSolOffEveryLevel();
  let servesTerra = true;
  const accounts: AccountAttachment = {
    selectForSpawn: vi.fn(async () => "acct-codex"),
    pickForSpawn: vi.fn(async () => ({
      accountId: "acct-codex",
      record: () => {},
      selected: () => {},
    })),
    reselectForResume: vi.fn(async (_taskId: string, held: string | null) => ({
      ...(held ? { accountId: held } : {}),
      changed: false,
    })),
    labelOf: () => "personal",
    serves: (_accountId, model) => model.id === sol.id || servesTerra,
  };
  const specs: CrewmateSpec[] = [];
  const opened: ReturnType<typeof fakeCrewmate>[] = [];
  const relaunched = reboot(
    h,
    vi.fn(async () => {
      // While Terra opens, its account signs out of it.
      servesTerra = false;
      const session = fakeCrewmate({ model: specs.at(-1)?.model ?? sol });
      opened.push(session);
      return session;
    }),
    { specs, router: h.router as unknown as Router, accounts },
  );
  await relaunched.steer.steerCrewmate(taskId, "carry on").catch(() => undefined);
  await tick();
  expect(specs.map((spec) => spec.model)).toEqual([terra]);
  expect(opened[0]?.promptCalls).toEqual([]);
  expect(routedModels(h, taskId)).toEqual([sol.id]);
  expect(relaunched.moves.waitsForModel(taskId)).toBe(true);
  expect(waitNotes(h, taskId)).toHaveLength(1);
  await relaunched.disposeAll();
});

// INF-5438 round 7 findings 3 and 4: a conversation opened anew on the model
// the task kept takes no words when that model left every level while it
// opened, and writes nothing of its own - no renewal line or restart - before
// the task routes again and the replacement takes the words.
it("routes again when the kept model leaves every level while its conversation opens, writing nothing for the one let go", async () => {
  const routing = realRouting();
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const taskId = await startedOnSol(h, crewmate);
  const specs: CrewmateSpec[] = [];
  const opened: ReturnType<typeof fakeCrewmate>[] = [];
  const relaunched = reboot(
    h,
    vi.fn(async () => {
      // While Sol reopens - renewing its instructions as it opens - the
      // person takes it off every level and places Terra.
      const first = opened.length === 0;
      if (first) routing.takeSolOffEveryLevel();
      const session = fakeCrewmate({
        model: specs.at(-1)?.model ?? sol,
        ...(first ? { renewal: { from: "s0", changed: ["instructions"] as const } } : {}),
      });
      opened.push(session);
      return session;
    }),
    { specs, router: h.router as unknown as Router },
  );
  await relaunched.steer.steerCrewmate(taskId, "carry on").catch(() => undefined);
  await tick();
  expect(specs.map((spec) => spec.model)).toEqual([sol, terra]);
  expect(opened[0]?.promptCalls).toEqual([]);
  expect(opened[1]?.promptCalls).toEqual(["carry on"]);
  expect(routedModels(h, taskId)).toEqual([sol.id, terra.id]);
  expect(
    h.tasks.timeline(taskId).filter((entry) => entry.data && "conversation" in entry.data),
  ).toEqual([]);
  await relaunched.disposeAll();
});

// INF-5438 round 7 finding 1: on a computer that runs work, the move commits
// only for an account that computer bound and that lists the model there -
// not its provider's pinned account that does not, and not none.
it("sends no words to a conversation created for a named model that opens on another", async () => {
  const routing = realRouting();
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Read the project",
    intent: intentOf("read the project on sol"),
    shape: { override_model_id: offeringKey(sol) },
  });
  await tick();
  crewmate.finishPrompt();
  await tick();
  await h.supervisor.disposeAll();
  routing.takeSolOffEveryLevel();
  const specs: CrewmateSpec[] = [];
  // The runtime could not resolve Sol and created the conversation on Terra.
  const wrong = fakeCrewmate({ model: terra });
  const relaunched = reboot(
    h,
    vi.fn(async () => wrong),
    { specs, router: h.router as unknown as Router },
  );
  await relaunched.steer.steerCrewmate(taskId, "carry on").catch(() => undefined);
  await tick();
  expect(specs[0]?.model).toEqual(sol);
  expect(wrong.promptCalls).toEqual([]);
  expect(routedModels(h, taskId)).toEqual([sol.id]);
  expect(reroutedNotes(h, taskId)).toEqual([]);
  expect(h.tasks.get(taskId)?.model).toBe(offeringKey(sol));
  await relaunched.disposeAll();
});

// INF-5438 round 9 finding 3: a conversation created for a named model that
// says no model at all is not taken as the one asked, and takes no words.
it("sends no words to a conversation created for a named model that says no model", async () => {
  const routing = realRouting();
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Read the project",
    intent: intentOf("read the project on sol"),
    shape: { override_model_id: offeringKey(sol) },
  });
  await tick();
  crewmate.finishPrompt();
  await tick();
  await h.supervisor.disposeAll();
  const specs: CrewmateSpec[] = [];
  const unsaid = fakeCrewmate({ model: undefined });
  expect(unsaid.modelRef()).toBeUndefined();
  const relaunched = reboot(
    h,
    vi.fn(async () => unsaid),
    { specs, router: h.router as unknown as Router },
  );
  await relaunched.steer.steerCrewmate(taskId, "carry on").catch(() => undefined);
  await tick();
  expect(specs[0]?.model).toEqual(sol);
  expect(unsaid.promptCalls).toEqual([]);
  await relaunched.disposeAll();
});

// INF-5438 round 8 finding 6: a replacement whose conversation could not be
// created there passes that model over, unspent, and the next model routing
// picks takes the words once.
it("opens the next model routing picks when a replacement's conversation cannot be created", async () => {
  const routing = realRouting([sol, terra, luna]);
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const taskId = await startedOnSol(h, crewmate);
  routing.takeSolOffEveryLevel();
  routing.placeHigh(luna);
  const specs: CrewmateSpec[] = [];
  const opened: ReturnType<typeof fakeCrewmate>[] = [];
  const relaunched = reboot(
    h,
    vi.fn(async () => {
      const model = specs.at(-1)?.model ?? sol;
      if (specs.length === 1) throw new Error(`Unknown model ${model.provider}/${model.id}`);
      const session = fakeCrewmate({ model });
      opened.push(session);
      return session;
    }),
    { specs, router: h.router as unknown as Router },
  );
  await relaunched.steer.steerCrewmate(taskId, "carry on").catch(() => undefined);
  await tick();
  const [first, second] = specs.map((spec) => spec.model?.id);
  expect(specs).toHaveLength(2);
  expect([first, second].sort()).toEqual([luna.id, terra.id].sort());
  expect(opened.map((session) => session.promptCalls)).toEqual([["carry on"]]);
  expect(routedModels(h, taskId)).toEqual([sol.id, second]);
  expect(reroutedNotes(h, taskId)).toHaveLength(1);
  await relaunched.disposeAll();
});

// INF-5438 round 9 finding 5: a replacement whose conversation cannot be
// created on one account here is tried on a sibling account on the same model.
it("tries a sibling account on the same model when a replacement cannot open on the first", async () => {
  const routing = realRouting();
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const taskId = await startedOnSol(h, crewmate);
  routing.takeSolOffEveryLevel();
  const pool: AccountPool = {
    list: (providerId) =>
      [
        { id: "acct-codex", providerId: "openai-codex", label: "personal", enabled: true },
        { id: "acct-codex-work", providerId: "openai-codex", label: "work", enabled: true },
      ].filter((account) => !providerId || account.providerId === providerId),
    pinnedAccount: () => undefined,
    connectedSync: () => true,
    withheldReason: () => undefined,
    markSelected: vi.fn(),
  };
  const selector = new AccountSelector({
    pool,
    quota: { latest: () => undefined },
    flagshipAccountId: () => null,
    decisions: new DecisionStore(h.db),
  });
  const accounts: AccountAttachment = {
    selectForSpawn: (task, provider, crew) => selector.selectForSpawn(task, provider, crew),
    pickForSpawn: (task, provider, crew) => selector.pickForSpawn(task, provider, crew),
    reselectForResume: (task, held) => selector.reselectForResume(task, held),
    labelOf: (id) => selector.labelOf(id),
  };
  const specs: CrewmateSpec[] = [];
  const tried: (string | undefined)[] = [];
  const opened: ReturnType<typeof fakeCrewmate>[] = [];
  const relaunched = reboot(
    h,
    vi.fn(async (spec) => {
      tried.push(spec.binding.accountId);
      if (tried.length === 1) throw new Error("This account cannot open that model.");
      const session = fakeCrewmate({ model: terra });
      opened.push(session);
      return session;
    }),
    { specs, router: h.router as unknown as Router, accounts },
  );
  await relaunched.steer.steerCrewmate(taskId, "carry on").catch(() => undefined);
  await tick();
  expect(specs.map((spec) => spec.model?.id)).toEqual([terra.id, terra.id]);
  expect(tried).toHaveLength(2);
  expect(new Set(tried)).toEqual(new Set(["acct-codex", "acct-codex-work"]));
  expect(opened.map((session) => session.promptCalls)).toEqual([["carry on"]]);
  expect(h.tasks.get(taskId)?.accountId).toBe(tried[1]);
  expect(routedModels(h, taskId)).toEqual([sol.id, terra.id]);
  expect(reroutedNotes(h, taskId)).toHaveLength(1);
  await relaunched.disposeAll();
});

// INF-5438 round 8 finding 11: the sibling account a resume would move to is
// written and said only once its conversation is accepted.
it("writes and says no account change for a reopen whose conversation is refused", async () => {
  const routing = realRouting();
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const taskId = await startedOnSol(h, crewmate);
  const before = h.tasks.get(taskId)?.accountId ?? null;
  const record = vi.fn();
  const selected = vi.fn();
  const accounts: AccountAttachment = {
    selectForSpawn: vi.fn(async () => "acct-codex"),
    pickForSpawn: vi.fn(async () => ({
      accountId: "acct-codex",
      record: () => {},
      selected: () => {},
    })),
    reselectForResume: vi.fn(async () => ({
      accountId: "acct-codex-sibling",
      changed: true,
      record,
      selected,
    })),
    labelOf: () => "work",
  };
  const specs: CrewmateSpec[] = [];
  // Sol is still on its level and kept; the conversation came back on Terra.
  const wrong = fakeCrewmate({ model: terra });
  const relaunched = reboot(
    h,
    vi.fn(async () => wrong),
    {
      specs,
      router: h.router as unknown as Router,
      accounts,
      broadcastEvent: (event) => h.events.push(event),
    },
  );
  await relaunched.steer.steerCrewmate(taskId, "carry on").catch(() => undefined);
  await tick();
  const notes = h.events.flatMap((event) =>
    event.type === "firstmate_note" && event.taskId === taskId ? [event.text] : [],
  );
  expect(specs[0]?.model).toEqual(sol);
  expect(wrong.promptCalls).toEqual([]);
  expect(accounts.reselectForResume).toHaveBeenCalled();
  expect(record).not.toHaveBeenCalled();
  expect(selected).not.toHaveBeenCalled();
  expect(h.tasks.get(taskId)?.accountId ?? null).toBe(before);
  expect(notes.filter((note) => note.includes("previous account"))).toEqual([]);
  await relaunched.disposeAll();
});

// INF-5438 round 8 finding 12: an order held for a model says why it waits.
it("says why an order waits for a model, for each reason it waits", () => {
  expect(heldSteerText("INF-1", { kind: "model", cause: "unread" })).toContain(
    "have not said yet which models they serve",
  );
  expect(heldSteerText("INF-1", { kind: "model", cause: "update" })).toContain("must be updated");
  const none = heldSteerText("INF-1", { kind: "model", cause: "none" });
  expect(none).toContain("no other model there can take it");
  expect(none).not.toContain("updated");
});

// INF-5438 round 10 finding 2: a context restart whose new conversation is
// not accepted (it came back on another model) keeps the restart on the
// lane, so the next open starts fresh instead of resuming the conversation
// the context limit filled.
it("keeps a context-limit restart whose new conversation was not accepted, and opens it fresh next", async () => {
  const routing = realRouting();
  const crewmate = fakeCrewmate({ model: sol });
  // Sol is still held, but the restart's conversation comes back on Luna.
  const drifted = fakeCrewmate({ model: luna, sessionId: "s2" });
  const h = setup(crewmate, { realRouter: routing.make, crewmates: [drifted] });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Read the big logs",
    intent: intentOf("read every log part and report"),
  });
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
  crewmate.emit({
    type: "turn_failed",
    taskId,
    error: "This request exceeds the context window. Shorten it before trying again.",
    contextOverflow: true,
  });
  crewmate.emit({ type: "turn_end", taskId });
  crewmate.finishPrompt();
  await tick();
  await tick();
  expect(h.sessionSpecs).toHaveLength(2);
  expect(drifted.promptCalls).toEqual([]);
  expect(
    h.tasks.timeline(taskId).some((entry) => entry.text?.includes("could not open") === true),
  ).toBe(false);
  await h.supervisor.disposeAll();

  const opened = await relaunchAndSteer(h, taskId, sol);
  expect(opened?.model).toEqual(sol);
  // A new conversation, not the one the context limit filled.
  expect(opened?.resumeToken).toBeUndefined();
});

// INF-5438 round 11 finding 3: a context restart is kept on its lane before
// its new conversation is asked for, so one whose open fails outright on the
// model it keeps still opens fresh next, never resuming the conversation the
// context limit filled.
it("keeps a context-limit restart whose new conversation failed to open, and opens it fresh next", async () => {
  const routing = realRouting();
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Read the big logs",
    intent: intentOf("read every log part and report"),
  });
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
  const open = h.sessions.open as unknown as ReturnType<typeof vi.fn>;
  open.mockImplementationOnce(async () => {
    throw new Error("This model is not served here right now.");
  });
  crewmate.emit({
    type: "turn_failed",
    taskId,
    error: "This request exceeds the context window. Shorten it before trying again.",
    contextOverflow: true,
  });
  crewmate.emit({ type: "turn_end", taskId });
  crewmate.finishPrompt();
  await tick();
  await tick();
  expect(
    h.tasks.timeline(taskId).some((entry) => entry.text?.includes("could not open") === true),
  ).toBe(true);
  await h.supervisor.disposeAll();

  // The next launch's sweep meets the same failure: the restart goes back
  // with its delivery attempt unspent, so unattended recovery keeps it.
  const failing = reboot(
    h,
    vi.fn(async () => {
      throw new Error("This model is not served here right now.");
    }),
    { router: h.router as unknown as Router },
  );
  await failing.watch.sweepInbox(Date.now() + 60_000);
  await tick();
  expect(
    h.db
      .prepare("SELECT attempts, delivered_at FROM inbox WHERE recipient = ? ORDER BY id")
      .all(taskId),
  ).toEqual([{ attempts: 0, delivered_at: null }]);
  await failing.disposeAll();

  const opened = await relaunchAndSteer(h, taskId, sol);
  expect(opened?.model).toEqual(sol);
  // A new conversation, not the one the context limit filled.
  expect(opened?.resumeToken).toBeUndefined();
});

// INF-5438 round 10 finding 6: a move the captain named opens on its model
// or takes no words; the next words go to a conversation on that model.
it("sends no words to a moved task's conversation that opened on another model than the move named", async () => {
  const routing = realRouting();
  const crewmate = fakeCrewmate({ model: sol });
  const drifted = fakeCrewmate({ model: luna, sessionId: "s2" });
  const moved = fakeCrewmate({ model: terra, sessionId: "s3" });
  const h = setup(crewmate, { realRouter: routing.make, crewmates: [drifted, moved] });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Read the project",
    intent: intentOf("read the project and report"),
  });
  await tick();
  crewmate.finishPrompt();
  await tick();
  await h.supervisor.moves.runMove(taskId, { by: "captain", model: offeringKey(terra) });
  await tick();
  await h.supervisor.steer.steerCrewmate(taskId, "carry on").catch(() => undefined);
  await tick();
  expect(drifted.promptCalls).toEqual([]);
  expect(moved.promptCalls).toEqual(["carry on"]);
  expect(h.specs.slice(1).map((spec) => spec.model)).toEqual([terra, terra]);
  await h.supervisor.disposeAll();
});

// INF-5438 round 10 findings 1 and 9: on a computer that runs work, a model
// two accounts there list is bound to the one with allowance left, never its
// pinned account whose allowance is spent; and an account that opened it on
// another model is passed over for its sibling on the same model.
