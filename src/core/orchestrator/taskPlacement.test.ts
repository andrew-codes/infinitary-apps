/**
 * Where a task runs, as the crew's placement reads and says it (docs/helper.md,
 * "Runs on" and "A task's own Runs on"; `TaskPlacement`). These cases pin the
 * behaviour no other test reaches: the wait for a computer on an older
 * version, the wait of a task with no project for a computer too old to take
 * one, a lost start's reconciliation, whether a placed task's turn is
 * running, and the refusals and Details words of a task's own Runs on. Each
 * drives a public door of the supervisor or its placement and reads the
 * record, the feed and the words.
 */

import { HERE } from "@shared/deviceNames";
import {
  deviceForgeGateRef,
  deviceForgeWaitLine,
  deviceSetupCardId,
  updateWaitLine,
} from "@shared/deviceSetup";
import {
  noNewWorkDayLine,
  noNewWorkStartRefusal,
  noNewWorkWaitLine,
} from "@shared/deviceUpdateNudge";
import type { FmEvent } from "@shared/events";
import { forgeSignInCardId } from "@shared/forges";
import { inLanguage } from "@shared/i18n/current";
import {
  AUTOMATIC_COMPUTER,
  AUTOMATIC_WORD,
  placementSnapshotSchema,
  UNCOMPARED_WAIT,
} from "@shared/placement";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { type ComputerSignIns, signInPlace } from "@shared/signIns";
import { RUNS_ON_SOURCE_WORDS } from "@shared/taskPolicies";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { deferred } from "../../../tests/helpers/deferred";
import { DeviceSetup } from "../devices/deviceSetup";
import { crewmateComputersNote } from "../pi/piResources";
import type { CrewMachines } from "../placed/crewMachines";
import { LOCAL_MACHINE_ID } from "../session/session";
import { seedTask } from "../tasks/seedTask";
import { UNCONFIRMED_START_RETURNED } from "../tasks/taskStarts";
import { seedProject } from "../workspace/seedProject";
import { QUIT_SETTLE_MS } from "./crewRuntime";
import { PLACED_WAIT_DAY_MS } from "./taskPlacement";

fakeCrewTimersEachTest();

const MINI = "mini";
const MINI_NAME = "Mac mini";

/** One computer that runs work, as the crew reads it; `reach.now` says whether it is in reach. */
function oneComputer(options: { takesRepoless?: boolean } = {}) {
  const reach = { now: false };
  const machines = {
    computers: () => [MINI],
    ready: () => reach.now,
    nameOf: () => MINI_NAME,
    placeOf: () => signInPlace({ name: MINI_NAME, onThisMac: false }),
    signInWait: () => undefined,
    signInsOf: async () => undefined,
    takesRepoless: () => options.takesRepoless ?? true,
    served: async () => undefined,
    accountOf: () => undefined,
    cutOffOf: () => undefined,
  } as unknown as CrewMachines;
  return { machines, reach };
}

function feed(events: FmEvent[]): string[] {
  return events.flatMap((event) => (event.type === "firstmate_note" ? [event.text] : []));
}

describe("where a task runs", () => {
  it("says once that a task waits for a computer on an older version, brings back its Update card, and says so again after a day", async () => {
    let at = 1_000_000;
    const recallUpdateCard = vi.fn();
    const { machines } = oneComputer();
    const { supervisor, tasks, events } = setup(fakeCrewmate(), {
      machines,
      now: () => at,
      takesNoWorkUntilUpdated: (device) => device === MINI,
      recallUpdateCard,
    });
    seedTask(tasks, {
      id: "t-older",
      title: "Footer",
      status: "queued",
      repoId: null,
      shape: { kind: "unclear", runs_on_ask: MINI },
    });

    await supervisor.starts.dispatchQueuedTask("t-older");
    await supervisor.starts.dispatchQueuedTask("t-older");
    expect(tasks.get("t-older")).toMatchObject({ status: "open", deviceId: MINI });
    expect(feed(events)).toEqual([noNewWorkWaitLine('"Footer"', MINI_NAME)]);
    expect(recallUpdateCard.mock.calls).toEqual([[MINI]]);
    const record = tasks.get("t-older");
    expect(record && supervisor.placement.taskPlace(record)).toEqual({
      name: MINI_NAME,
      where: `on ${MINI_NAME}`,
      said: { name: MINI_NAME, where: { m: "placeOn", a: { computer: MINI_NAME } } },
      reach: "out-of-reach",
      noNewWork: true,
    });

    at += PLACED_WAIT_DAY_MS;
    await supervisor.starts.dispatchQueuedTask("t-older");
    await supervisor.starts.dispatchQueuedTask("t-older");
    expect(feed(events).slice(1)).toEqual([
      noNewWorkDayLine(MINI_NAME, '"Footer"'),
      `To run it here instead, ask your first mate to run "Footer" on ${HERE.this}.`,
    ]);
    expect(recallUpdateCard).toHaveBeenCalledTimes(1);
  });

  // INF-5442 behavior 3: this Mac already knew its work computer had to be
  // updated before it could take a turn, and a new task still started there,
  // made its working copy and then waited. A computer in reach that takes no
  // new work until it is updated holds the task before it starts.
  it("holds a task for a computer in reach that takes no new work until it is updated, before it starts there", async () => {
    const recallUpdateCard = vi.fn();
    const { machines, reach } = oneComputer();
    reach.now = true;
    const crewmate = fakeCrewmate();
    const { supervisor, tasks, events } = setup(crewmate, {
      machines,
      takesNoWorkUntilUpdated: (device) => device === MINI,
      recallUpdateCard,
    });
    seedTask(tasks, {
      id: "t-behind",
      title: "Header",
      status: "queued",
      repoId: null,
      shape: { kind: "unclear", runs_on_ask: MINI },
    });

    const claimed = vi.spyOn(tasks.starts, "claimForDispatch");
    await supervisor.starts.dispatchQueuedTask("t-behind");
    await supervisor.starts.dispatchQueuedTask("t-behind");
    await tick();
    // It never claims its start there, so no working copy is made there.
    expect(claimed).not.toHaveBeenCalled();
    expect(tasks.get("t-behind")).toMatchObject({ status: "open", deviceId: MINI });
    expect(crewmate.promptCalls).toHaveLength(0);
    expect(feed(events)).toEqual([noNewWorkWaitLine('"Header"', MINI_NAME)]);
    expect(recallUpdateCard.mock.calls).toEqual([[MINI]]);
    const record = tasks.get("t-behind");
    expect(record && supervisor.placement.taskPlace(record)).toMatchObject({ noNewWork: true });
  });

  // Intent: INF-6917's goal - where a task runs reads in the reader's language
  // on the Tasks row, the Now panel, the crew summary and the phone's Tasks.
  // The core sends the place's facts beside its English, so each reader words
  // another user of this Mac, not only a computer's own name.
  it("sends where a task runs as facts beside its English, for another user of this Mac as for another computer", () => {
    const machines = {
      ...oneComputer().machines,
      placeOf: () => signInPlace({ name: "Mac Studio", user: "builder", onThisMac: true }),
    } as unknown as CrewMachines;
    const { supervisor, tasks } = setup(fakeCrewmate(), { machines });
    seedTask(tasks, {
      id: "t-there",
      title: "Footer",
      status: "queued",
      repoId: null,
      deviceId: MINI,
      shape: { kind: "unclear", runs_on_ask: MINI },
    });

    const record = tasks.get("t-there");
    expect(record && supervisor.placement.taskPlace(record)).toMatchObject({
      name: "Running as Builder",
      where: "as Builder",
      said: {
        name: { m: "placeRunningAs", a: { user: "Builder" } },
        where: { m: "placeAs", a: { user: "Builder" } },
      },
    });
  });

  // The captain's Start of a backlog task held there is a wait, never a failed start.
  it("keeps the captain's Start of a backlog task for a computer in reach that takes no new work as a wait, never a failed start", async () => {
    const { machines, reach } = oneComputer();
    reach.now = true;
    const crewmate = fakeCrewmate();
    const { supervisor, tasks } = setup(crewmate, {
      machines,
      takesNoWorkUntilUpdated: (device) => device === MINI,
    });
    seedTask(tasks, {
      id: "t-asked",
      title: "Header",
      status: "queued",
      repoId: null,
      shape: { kind: "unclear", runs_on_ask: MINI },
      startPolicy: "on-request",
    });

    const said = await supervisor.starts.startQueuedNow("t-asked", {
      audience: "captain",
      direct: true,
    });
    const key = tasks.get("t-asked")?.key;
    expect(said).toBe(noNewWorkStartRefusal(`${key} "Header"`, MINI_NAME, HERE.this));
    expect(crewmate.promptCalls).toHaveLength(0);
    // Not returned to Backlog with Could not start: it waits there for the update.
    expect(tasks.get("t-asked")?.startNotice).toBeFalsy();
    expect(tasks.starts.startAttemptOf("t-asked")).toBeUndefined();
    expect(tasks.get("t-asked")).toMatchObject({ status: "open", deviceId: MINI });
  });

  it("holds a task with no project for a computer too old to take one, and says so once", async () => {
    const { machines, reach } = oneComputer({ takesRepoless: false });
    reach.now = true;
    const crewmate = fakeCrewmate();
    const { supervisor, tasks, events } = setup(crewmate, { machines });
    seedTask(tasks, {
      id: "t-repoless",
      title: "Notes",
      status: "queued",
      repoId: null,
      shape: { kind: "unclear", runs_on_ask: MINI },
    });

    await supervisor.starts.dispatchQueuedTask("t-repoless");
    await supervisor.starts.dispatchQueuedTask("t-repoless");
    expect(tasks.get("t-repoless")).toMatchObject({ status: "open", deviceId: MINI });
    expect(feed(events)).toEqual([updateWaitLine(MINI_NAME, '"Notes"')]);
    expect(crewmate.promptCalls).toHaveLength(0);
  });

  it("settles each lost start once contact is back: a recorded session started, none returns it to the queue, and one on a computer still out of reach keeps waiting", async () => {
    const { machines, reach } = oneComputer();
    const { supervisor, tasks } = setup(fakeCrewmate(), { machines });
    /** A start accepted, claimed, then cut off before its session was confirmed. */
    const lost = (id: string, device?: string) => {
      seedTask(tasks, {
        id,
        title: id,
        status: "queued",
        repoId: null,
        ...(device ? { deviceId: device } : {}),
      });
      expect(tasks.starts.beginStartAttempt(id)).toBe(true);
      expect(tasks.starts.claimForDispatch(id)).toBe(true);
      tasks.starts.markStartChecking(id);
    };
    lost("t-here");
    lost("t-recorded");
    tasks.turns.setSessionFile("t-recorded", "session-1");
    lost("t-away", MINI);

    supervisor.reconcileCutOffs();
    // None recorded here: back to open work, with no failure, and Start is offered again.
    expect(tasks.get("t-here")).toMatchObject({ status: "open", startNotice: null });
    expect(tasks.starts.startAttemptOf("t-here")).toBeUndefined();
    expect(tasks.timeline("t-here").map((event) => event.text)).toContain(
      UNCONFIRMED_START_RETURNED,
    );
    expect(tasks.starts.startAttemptOf("t-recorded")).toBeUndefined();
    expect(tasks.get("t-recorded")?.status).toBe("active");
    expect(tasks.starts.startAttemptOf("t-away")?.phase).toBe("checking");
    expect(tasks.get("t-away")?.status).toBe("active");

    // That computer is back with no session recorded: it did not start.
    reach.now = true;
    supervisor.reconcileCutOffs();
    expect(tasks.starts.startAttemptOf("t-away")).toBeUndefined();
    expect(tasks.get("t-away")?.status).toBe("open");
  });

  it("calls a placed task's turn running only while it streams and its computer is in reach", async () => {
    const { machines, reach } = oneComputer();
    reach.now = true;
    const crewmate = fakeCrewmate();
    const { supervisor, tasks } = setup(crewmate, { machines });
    const { taskId } = await supervisor.intake.commission({
      title: "Fix the meter",
      intent: intentOf("Fix the meter's unit."),
    });
    await tick();
    const running = () => {
      const record = tasks.get(taskId);
      return record ? supervisor.placement.placementRunning(record) : undefined;
    };
    expect(running()).toBe(true);
    tasks.placement.setDevice(taskId, MINI);
    expect(running()).toBe(true);
    reach.now = false;
    expect(running()).toBe(false);
    reach.now = true;
    crewmate.finishPrompt();
    await tick();
    expect(running()).toBe(false);
  });

  it("refuses a task's own Runs on for closed work, a project the record lacks, and Automatic without a project", () => {
    const { machines } = oneComputer();
    const { supervisor, tasks } = setup(fakeCrewmate(), { machines });
    seedTask(tasks, { id: "t-closed", title: "Old", status: "cancelled", repoId: null });
    seedTask(tasks, { id: "t-lost", title: "Lost", status: "queued", repoId: "gone" });
    seedTask(tasks, { id: "t-free", title: "Free", status: "queued", repoId: null });
    const handle = (id: string) => `${tasks.get(id)?.key} "${tasks.get(id)?.title}"`;

    expect(supervisor.placement.runsOnRefusal("t-closed", MINI)).toBe(
      `${handle("t-closed")} is not open work, so where it runs cannot change.`,
    );
    expect(supervisor.placement.runsOnRefusal("t-lost", MINI)).toBe(
      `${handle("t-lost")} has no project, so it runs on ${HERE.this}.`,
    );
    expect(supervisor.placement.runsOnRefusal("t-free", AUTOMATIC_COMPUTER)).toBe(
      "Automatic needs a project that can run on another computer.",
    );
    expect(supervisor.placement.runsOnRefusal("t-free", MINI)).toBeUndefined();
    expect(supervisor.placement.runsOnRefusal("t-free", RUNS_ON_THIS_MAC)).toBeUndefined();
  });

  it("names where a task runs in Details only once a computer is listed and the task can follow one", () => {
    const listed = { now: false };
    const machines = {
      ...oneComputer().machines,
      computers: () => (listed.now ? [MINI] : []),
    } as unknown as CrewMachines;
    const { supervisor, tasks } = setup(fakeCrewmate(), { machines });
    seedTask(tasks, {
      id: "t-asked",
      title: "Asked",
      status: "queued",
      repoId: null,
      shape: { kind: "unclear", runs_on_ask: MINI },
    });
    seedTask(tasks, {
      id: "t-part",
      title: "Part",
      status: "queued",
      repoId: null,
      parentId: "t-asked",
    });
    seedTask(tasks, { id: "t-free", title: "Free", status: "queued", repoId: null });
    seedTask(tasks, { id: "t-lost", title: "Lost", status: "queued", repoId: "gone" });
    const fact = (id: string) => {
      const record = tasks.get(id);
      return record && supervisor.placement.runsOnFact(record);
    };

    // No computer that runs work is listed: nothing to say.
    expect(fact("t-asked")).toBeUndefined();
    listed.now = true;
    expect(fact("t-asked")).toEqual({ label: MINI_NAME, source: "task" });
    expect(fact("t-part")).toEqual({ label: MINI_NAME, source: "parent" });
    // A task with no project nobody asked about, and one whose project runs only here.
    expect(fact("t-free")).toBeUndefined();
    expect(fact("t-lost")).toBeUndefined();
    expect(supervisor.placement.runsOnWords("t-free", MINI)).toBe(
      `${MINI_NAME} (${RUNS_ON_SOURCE_WORDS.task})`,
    );
    expect(supervisor.placement.runsOnWords("t-free", null)).toBe(HERE.This);
  });

  it("says why a task on Automatic has no computer yet, by how it starts", () => {
    const { machines } = oneComputer();
    const { supervisor, tasks } = setup(fakeCrewmate(), {
      automatic: { choose: async () => undefined },
      machines,
    });
    const shape = { kind: "unclear" as const, runs_on_ask: AUTOMATIC_COMPUTER };
    seedTask(tasks, { id: "t-ready", title: "Ready", status: "queued", repoId: null, shape });
    seedTask(tasks, {
      id: "t-asked",
      title: "Asked",
      status: "queued",
      repoId: null,
      shape,
      startPolicy: "on-request",
    });
    const fact = (id: string) => {
      const record = tasks.get(id);
      return record && supervisor.placement.runsOnFact(record);
    };

    expect(fact("t-ready")).toEqual({
      label: AUTOMATIC_WORD,
      source: "task",
      reason: UNCOMPARED_WAIT.words,
    });
    expect(fact("t-asked")).toEqual({
      label: AUTOMATIC_WORD,
      source: "task",
      reason: "Your first mate chooses a computer when this task starts. It stays there.",
    });
  });

  // INF-16993: Details' Computer choice named the first mate's own computer
  // by its placement row's English name, "This computer", whatever language
  // the person chose.
  it("says in Details that Automatic chose this computer, in the person's chosen language", () => {
    const { machines } = oneComputer();
    const { supervisor, tasks } = setup(fakeCrewmate(), {
      automatic: { choose: async () => undefined },
      machines,
    });
    seedTask(tasks, {
      id: "t-home",
      title: "Fix the ledger footer",
      status: "queued",
      repoId: null,
      shape: { kind: "unclear", runs_on_ask: AUTOMATIC_COMPUTER },
    });
    tasks.placement.commitPlacement("t-home", () =>
      placementSnapshotSchema.parse({
        version: 1,
        at: Date.parse("2026-12-14T10:40:00Z"),
        computerId: null,
        computerName: HERE.This,
        physicalComputerId: "a".repeat(64),
        orderId: "order-1",
        demand: { cpu: 0.5, memoryBytes: 2 * 1024 ** 3 },
        model: { provider: "fm-mock", id: "mock-1" },
        acceptedFallback: false,
        requirements: { tools: [] },
        candidateCount: 1,
        candidates: [],
      }),
    );
    const details = () => {
      const record = tasks.get("t-home");
      return record && supervisor.placement.runsOnFact(record)?.reason;
    };

    expect(details()).toBe(
      "Automatic chose this computer: it can run this project and had room to start.",
    );
    expect(inLanguage("de", details)).toBe(
      "Automatisch hat die Aufgabe diesem Computer zugewiesen: Dort läuft dieses Projekt, und es gab Platz zum Starten.",
    );
  });

  it("tells a crewmate and the first mate to hand the captain files on a card only where that computer takes them (INF-3757)", () => {
    // An older computer's emit_card has no files: its crewmate keeps the old way.
    const takes = { now: false };
    const machines = {
      ...oneComputer().machines,
      takesCardFiles: () => takes.now,
    } as unknown as CrewMachines;
    const { supervisor } = setup(fakeCrewmate(), { machines });
    expect(supervisor.placement.computersFor(MINI).computers?.cardFiles).toBe(false);
    expect(supervisor.placement.everyComputerTakesCardFiles()).toBe(false);
    // A crewmate on the home always has them.
    expect(supervisor.placement.computersFor(LOCAL_MACHINE_ID).computers).not.toHaveProperty(
      "cardFiles",
    );
    takes.now = true;
    expect(supervisor.placement.computersFor(MINI).computers).not.toHaveProperty("cardFiles");
    expect(supervisor.placement.everyComputerTakesCardFiles()).toBe(true);
  });

  // Intent: INF-7554, piece 1 of the approved plan - a crewmate on the first
  // mate's computer learns which computers that computer reaches with the
  // captain's own SSH, so it carries out a brief that acts there instead of
  // refusing it; its stamped note never holds the address or the state.
  it("tells only a crewmate on the first mate's computer which computers it reaches over SSH (INF-7554)", () => {
    const machines = {
      ...oneComputer().machines,
      reachedBySsh: (device: string) => device === MINI,
    } as unknown as CrewMachines;
    const { supervisor } = setup(fakeCrewmate(), { machines });
    const home = supervisor.placement.computersFor(LOCAL_MACHINE_ID).computers;
    expect(home?.workers).toEqual([{ name: MINI_NAME, ssh: true }]);
    const note = crewmateComputersNote(home!);
    expect(note).toContain(
      `${MINI_NAME}, which runs work and which this computer reaches with the captain's own SSH`,
    );
    expect(note).toContain(
      "when your brief names its SSH address and the step, run that one step there with ssh at that address",
    );
    // The crewmate on the Mac mini itself is told nothing of this computer's SSH.
    const there = supervisor.placement.computersFor(MINI).computers;
    expect(there?.workers).toEqual([{ name: MINI_NAME }]);
    expect(crewmateComputersNote(there!)).not.toContain("SSH");
  });

  // Intent: INF-8443's approved plan, part 1 - the served text names a
  // renamed computer by its chosen name and once by its own, so either word
  // from the captain resolves.
  it("names a computer the captain renamed by that name and once by its own in a crewmate's list", () => {
    const machines = {
      ...oneComputer().machines,
      nameOf: () => "Build box",
      ownWordOf: () => MINI_NAME,
      placeOf: () => ({ label: "Build box", where: "on Build box", who: "Build box" }),
    } as unknown as CrewMachines;
    const { supervisor } = setup(fakeCrewmate(), { machines });
    const home = supervisor.placement.computersFor(LOCAL_MACHINE_ID).computers;
    expect(home?.workers).toEqual([{ name: "Build box", ownName: MINI_NAME }]);
    expect(crewmateComputersNote(home!)).toContain(
      `Build box (also called ${MINI_NAME}), which runs work`,
    );
  });

  // Intent: INF-8443's approved plan, part 1 - a renamed computer's own name
  // still selects it, so a task placed by that name lands where it did on
  // main, even for another user on this Mac, whose crew word is its user.
  it("places a task on a renamed computer by its chosen name or its own, never by its user word", () => {
    const machines = {
      ...oneComputer().machines,
      nameOf: () => "Studio box",
      ownNameOf: () => "Mac Studio",
      ownWordOf: () => "Builder",
    } as unknown as CrewMachines;
    const { supervisor } = setup(fakeCrewmate(), { machines });
    expect(supervisor.placement.resolveRunsOn("studio box")).toBe(MINI);
    expect(supervisor.placement.resolveRunsOn("Mac Studio")).toBe(MINI);
    expect(() => supervisor.placement.resolveRunsOn("Builder")).toThrow(
      "No computer that runs work has that deviceId",
    );
  });

  // Intent: outside request #341 and docs/devices.md, "What a computer can
  // do": a computer whose Can take work is off is offered no new task. The
  // first mate's Runs on is refused with the way to turn it on, and a task
  // whose own Runs on names it starts on this Mac instead.
  it("places no new task on a computer whose Can take work is off", () => {
    const machines = {
      ...oneComputer().machines,
      takesNewWork: (device: string) => device !== MINI,
    } as unknown as CrewMachines;
    const { supervisor, tasks } = setup(fakeCrewmate(), { machines });
    seedTask(tasks, {
      id: "t-asked",
      title: "Asked",
      status: "queued",
      repoId: null,
      shape: { kind: "unclear", runs_on_ask: MINI },
    });
    const refusal = `${MINI_NAME} takes no new work: its Can take work is off in Settings → Devices. Only the captain turns it on there.`;

    expect(() => supervisor.placement.resolveRunsOn(MINI_NAME)).toThrow(refusal);
    expect(supervisor.placement.runsOnRefusal("t-asked", MINI)).toBe(refusal);
    expect(supervisor.placement.resolveRunsOn(RUNS_ON_THIS_MAC)).toBe(RUNS_ON_THIS_MAC);
    const record = tasks.get("t-asked");
    expect(record && supervisor.placement.placementOf(record)).toBeNull();
    expect(record && supervisor.placement.runsOnFact(record)).toEqual({
      label: HERE.This,
      source: "task",
    });
  });

  // INF-11366's approved plan, part 3: an unsafe data reader runs, with the
  // same fence, on a computer that lists `fenced-reader`, and stays on this
  // Mac for any other, on Automatic, or with no project, whose empty
  // folder only this Mac gives it (docs/agents-reach.md).
  it("places an unsafe data reader only on a computer that builds its fence, never by Automatic or without a project", () => {
    const placeOf = (lists: boolean, runsOn: string, project = true) => {
      const machines = {
        ...oneComputer().machines,
        listsChange: (device: string, change: string) =>
          lists && device === MINI && change === "fenced-reader",
      } as unknown as CrewMachines;
      const { supervisor, tasks, db } = setup(fakeCrewmate(), { machines });
      seedProject(db, {
        id: "meter",
        name: "meter",
        path: "/code/meter",
        origin: "https://github.com/acme/meter.git",
        delivery: "queue-pr",
      });
      seedTask(tasks, {
        id: "t-reader",
        title: "Read the reported issue",
        status: "queued",
        repoId: project ? "meter" : null,
        shape: { kind: "research", unsafe_data_reader: true, runs_on_ask: runsOn },
      });
      const record = tasks.get("t-reader");
      return record && supervisor.placement.placementOf(record);
    };
    expect(placeOf(true, MINI)).toBe(MINI);
    expect(placeOf(false, MINI)).toBeNull();
    expect(placeOf(true, AUTOMATIC_COMPUTER)).toBeNull();
    expect(placeOf(true, MINI, false)).toBeNull();
  });

  // Intent: INF-4461, main's failing check - docs/helper.md, "A quit lifts no
  // more of these gates". A computer's new sign-in starts the tasks held for
  // it one after another; a quit during one of those starts, after which the
  // host closes its database, leaves the rest held for that computer's next
  // report instead of lifting a hold in the closed database, which reached
  // nobody and made an unheard rejection.
  it("lifts no more holds for a computer's own sign-in once a quit came during one held task's start", async () => {
    const reached = deferred<void>();
    const held = deferred<void>();
    const { supervisor, tasks, sessions, db } = setup(fakeCrewmate());
    vi.mocked(sessions.open).mockImplementationOnce(async () => {
      reached.resolve();
      await held.promise;
      throw new Error("This computer is stopping.");
    });
    const ref = deviceForgeGateRef("gitlab.com", MINI);
    for (const id of ["t-first", "t-second"])
      seedTask(tasks, {
        id,
        title: "website",
        prompt: "Fix the footer.",
        status: "queued",
        gate: { kind: "captain", ref },
      });
    const resuming = supervisor.placement.resumeDeviceForgeSignInTasks(MINI, "gitlab.com");
    await reached.promise;
    const quitting = supervisor.disposeAll();
    await vi.advanceTimersByTimeAsync(QUIT_SETTLE_MS);
    await quitting;
    expect(tasks.listOpen().filter((record) => record.gate?.ref === ref)).toHaveLength(1);
    db.close();
    held.resolve();
    await expect(resuming).resolves.toBeUndefined();
  });
  // INF-9012 review: an Automatic task held on the Mac mini's own GitHub
  // sign-in is not bound to it, so once it started on this computer its
  // wait stayed recorded and the next wait for that sign-in, after the
  // Mac mini signed in and its sign-in lapsed, raised no card.
  it("raises a computer's GitHub card for the next wait after a task held on it started on this computer", async () => {
    const { machines } = oneComputer();
    const { supervisor, tasks, cards } = setup(fakeCrewmate(), { machines });
    for (const id of ["t-first", "t-second"])
      seedTask(tasks, { id, title: "website", prompt: "Fix the footer.", status: "queued" });
    const first = tasks.get("t-first");
    if (!first) throw new Error("t-first is seeded");
    const forge = { kind: "forge", host: "github.com" } as const;
    const card = forgeSignInCardId("github.com", MINI);
    supervisor.placement.sayPlacedWait(supervisor.placement.waitSubject(first), MINI, forge);
    supervisor.placement.sayPlacedStarted("t-first");
    await supervisor.placement.resumeDeviceForgeSignInTasks(MINI, "github.com");
    await tick();
    expect(cards().map((shown) => shown.id)).not.toContain(card);

    // The next wait holds its task behind that sign-in, as an Automatic start does.
    supervisor.placement.waitForSetup("t-second", MINI, forge);
    await tick();
    expect(cards().map((shown) => shown.id)).toContain(card);
  });

  // INF-9012 review: the computer's sign-in resumes a task held on it, and
  // that task starting there still says the wait's last line.
  it("says a task held on a computer's own GitHub sign-in started there after that sign-in", async () => {
    const { machines } = oneComputer();
    const { supervisor, tasks, events } = setup(fakeCrewmate(), { machines });
    seedTask(tasks, {
      id: "t-held",
      title: "website",
      prompt: "Fix the footer.",
      status: "queued",
      deviceId: MINI,
    });
    const held = tasks.get("t-held");
    if (!held) throw new Error("t-held is seeded");
    supervisor.placement.sayPlacedWait(supervisor.placement.waitSubject(held), MINI, {
      kind: "forge",
      host: "github.com",
    });
    await supervisor.placement.resumeDeviceForgeSignInTasks(MINI, "github.com");
    supervisor.placement.sayPlacedStarted("t-held");
    expect(feed(events)).toEqual([
      deviceForgeWaitLine("website's next task", MINI_NAME),
      `website's next task started on ${MINI_NAME}.`,
    ]);
  });

  // #2089, for a computer's own sign-in: the card stays only while a task
  // waits for it there or a project on that host runs there, and a task
  // held again after it came down raises it again.
  it("takes a computer's GitHub card down once no task waits for that sign-in and no project runs there", async () => {
    const { machines } = oneComputer();
    const { supervisor, tasks, repos, db, cards } = setup(fakeCrewmate(), { machines });
    const forge = { kind: "forge", host: "github.com" } as const;
    const card = forgeSignInCardId("github.com", MINI);
    const shown = () => cards().some((one) => one.id === card);
    for (const id of ["t-first", "t-second"])
      seedTask(tasks, { id, title: "website", prompt: "Fix the footer.", status: "queued" });
    supervisor.placement.waitForSetup("t-first", MINI, forge);
    supervisor.placement.waitForSetup("t-second", MINI, forge);
    await tick();
    expect(shown()).toBe(true);
    supervisor.intake.dropTask("t-first", { reason: "done elsewhere" });
    await tick();
    expect(shown()).toBe(true);

    // The captain's Start lifts the wait first; refused again, it waits again.
    tasks.placement.setGate("t-second", null, "started on request");
    await tick();
    expect(shown()).toBe(false);
    supervisor.placement.waitForSetup("t-second", MINI, forge);
    await tick();
    expect(shown()).toBe(true);

    const meter = seedProject(db, {
      id: "meter",
      name: "meter",
      path: "/code/meter",
      origin: "https://github.com/acme/meter.git",
      delivery: "queue-pr",
    });
    repos.setRunsOn(meter.id, MINI);
    supervisor.intake.dropTask("t-second", { reason: "done elsewhere" });
    await tick();
    expect(shown()).toBe(true);
    repos.setRunsOn(meter.id, null);
    await tick();
    expect(shown()).toBe(false);
  });

  // #2834: signed in to one GitHub account, a computer still waits for the one a
  // project uses, and its setup card, up for its other steps, no longer asks for GitHub.
  it("asks a computer for a project's own account beside a setup card that asks for GitHub no more", async () => {
    const { machines } = oneComputer();
    const { supervisor, repos, db, cards } = setup(fakeCrewmate(), { machines });
    const meter = seedProject(db, {
      id: "meter",
      name: "meter",
      path: "/code/meter",
      origin: "https://github.com/acme/meter.git",
      delivery: "queue-pr",
    });
    const card = forgeSignInCardId("github.com", MINI);
    const setupCard = (asks: string[]) =>
      supervisor.cards.hostCards.raiseHostCard({
        id: deviceSetupCardId(MINI),
        title: "Finish setting up Mac mini",
        meta: "on Mac mini",
        body: "<p>Mac mini is almost ready.</p>",
        actions: asks.map((id) => ({
          id,
          label: id,
          effect: { kind: "open", target: "projects" },
        })),
      });
    const needed = async () => {
      supervisor.placement.projectForgeSignInNeeded(MINI, "github.com", meter);
      await tick();
      return cards().find((shown) => shown.id === card);
    };
    expect(repos.stampAccount("github.com", "583231")).toBe(1);
    repos.setRunsOn(meter.id, MINI);
    setupCard(["sign-in-github"]);
    expect(await needed()).toBeUndefined();
    setupCard(["choose-project"]);
    expect((await needed())?.actions[0]?.effect).toMatchObject({
      forgeSignInOn: { deviceId: MINI, host: "github.com", account: "583231" },
    });
  });

  it.each(DEVICE_OPENINGS)(
    "keeps a computer's GitHub card up exactly while a task waits there or a project runs there unsigned, over every order opening %s",
    async (first) => {
      const { machines } = oneComputer();
      const { supervisor, tasks, repos, db, cards } = setup(fakeCrewmate(), { machines });
      const card = forgeSignInCardId("github.com", MINI);
      const forge = { kind: "forge", host: "github.com" } as const;
      const meter = seedProject(db, {
        id: "meter",
        name: "meter",
        path: "/code/meter",
        origin: "https://github.com/acme/meter.git",
        delivery: "queue-pr",
      });
      // What that computer last said of its sign-ins, as the home reads it.
      let signedIn = false;
      const said = (): ComputerSignIns => ({
        providers: [],
        accounts: [],
        quota: null,
        forges: {
          hosts: [{ host: "github.com", name: "GitHub" }],
          signIns: signedIn
            ? [{ host: "github.com", name: "GitHub", login: "octo", state: "ok", since: 5 }]
            : [],
        },
      });
      // The home's own raise for a project set to run there (homeDevices).
      const deviceSetup = new DeviceSetup({
        devices: () => [],
        repos,
        signIns: {
          lastSaid: () => said(),
          didNotAnswer: () => false,
          signInsOf: async () => said(),
        },
        cards: {
          raise: (raised) => supervisor.cards.hostCards.raiseHostCard(raised),
          withdraw: (id, reason) => supervisor.cards.hostCards.withdrawHostCard(id, reason),
          has: (id) => supervisor.cards.has(id),
          stored: (id) => supervisor.cards.stored(id),
          chosenAction: (id) => supervisor.cards.chosenAction(id),
        },
        broadcastEvent: () => {},
        forgeNeeded: (deviceId, host, repo) =>
          supervisor.placement.projectForgeSignInNeeded(deviceId, host, repo),
        forgeReady: (deviceId, host, accounts) =>
          void supervisor.placement.resumeDeviceForgeSignInTasks(deviceId, host, accounts),
      });
      repos.onRunsOn((repo) => deviceSetup.runsOnChanged(repo));

      for (const [index, events] of DEVICE_ORDERS.filter(
        (events) => deviceOpening(events) === first,
      ).entries()) {
        const ids: Partial<Record<DeviceName, string>> = {};
        let state: DeviceModel = { A: "new", B: "new", runsOn: false, signedIn: false };
        for (const [step, event] of events.entries()) {
          if (event === "runsOn") repos.setRunsOn(meter.id, MINI);
          else if (event === "runsOff") repos.setRunsOn(meter.id, null);
          else if (event === "signIn") {
            signedIn = true;
            deviceSetup.signInsChanged(MINI);
          } else {
            const name = event.slice(-1) as DeviceName;
            const kind = event.slice(0, -1);
            if (kind === "hold") {
              // Held there for want of that computer's sign-in: none answers there now.
              signedIn = false;
              const id = `t-${first}-${index}-${step}`;
              ids[name] = id;
              seedTask(tasks, {
                id,
                title: "website",
                prompt: "Fix the footer.",
                status: "queued",
              });
              supervisor.placement.waitForSetup(id, MINI, forge);
            } else if (kind === "drop") {
              supervisor.intake.dropTask(ids[name] as string, { reason: "done elsewhere" });
            } else {
              await supervisor.starts.startQueuedNow(ids[name] as string, {
                audience: "captain",
                direct: true,
              });
            }
          }
          await tick();
          state = nextDevice(state, event) as DeviceModel;
          const waits = state.A === "held" || state.B === "held";
          expect(
            {
              events: events.slice(0, step + 1),
              up: cards().some((one) => one.id === card),
              held: Object.values(ids).map(
                (id) => tasks.get(id)?.gate?.ref === deviceForgeGateRef("github.com", MINI),
              ),
            },
            `after ${events.slice(0, step + 1).join(", ")}`,
          ).toEqual({
            events: events.slice(0, step + 1),
            up: waits || (state.runsOn && !state.signedIn),
            held: (["A", "B"] as const)
              .filter((name) => ids[name] !== undefined)
              .map((name) => state[name] === "held"),
          });
        }
        // The next order starts from nothing waiting, no Runs on and no card.
        for (const id of Object.values(ids))
          if (tasks.get(id)?.status === "open")
            supervisor.intake.dropTask(id, { reason: "next order" });
        repos.setRunsOn(meter.id, null);
        supervisor.cards.hostCards.clearAuthDecisionCard(card);
        signedIn = false;
        await tick();
        expect(cards().some((one) => one.id === card)).toBe(false);
      }
    },
  );

  // #2834: "signed in to one GitHub account" is not the account a project
  // records. The rule: a report of that computer's sign-ins starts a held task
  // exactly when it names the account its project records, when the project
  // records none, or when it leaves an account unnamed; and the card is up
  // exactly while a task still waits, asking for an account one waits for.
  // Every order of three reports, through `signInsChanged`.
  it.each([...ACCOUNT_REPORTS.keys()])(
    "starts only the tasks a computer's reported GitHub accounts serve, and keeps the card for the rest, over every order opening with report %i",
    async (first) => {
      const { machines } = oneComputer();
      const { supervisor, tasks, repos, db, cards } = setup(fakeCrewmate(), { machines });
      const cardId = forgeSignInCardId("github.com", MINI);
      repos.knowForgeAccounts(() => ["583231", "7310442"]);
      for (const [id, account] of ACCOUNT_PROJECTS) {
        seedProject(db, {
          id,
          name: id,
          path: `/code/${id}`,
          origin: `https://github.com/acme/${id}.git`,
          delivery: "queue-pr",
        });
        if (account) repos.configure(id, { forgeAccount: account });
      }
      let users: readonly (string | undefined)[] = [];
      const said = (): ComputerSignIns => ({
        providers: [],
        accounts: [],
        quota: null,
        forges: {
          hosts: [{ host: "github.com", name: "GitHub" }],
          signIns: users.map((user) => ({
            host: "github.com",
            name: "GitHub",
            login: null,
            state: "ok",
            since: 5,
            ...(user ? { user } : {}),
          })),
        },
      });
      const deviceSetup = new DeviceSetup({
        devices: () => [],
        repos,
        signIns: {
          lastSaid: said,
          didNotAnswer: () => false,
          signInsOf: async () => said(),
        },
        cards: {
          raise: (raised) => supervisor.cards.hostCards.raiseHostCard(raised),
          withdraw: (id, reason) => supervisor.cards.hostCards.withdrawHostCard(id, reason),
          has: (id) => supervisor.cards.has(id),
          stored: (id) => supervisor.cards.stored(id),
          chosenAction: (id) => supervisor.cards.chosenAction(id),
        },
        broadcastEvent: () => {},
        forgeReady: (deviceId, host, accounts) =>
          void supervisor.placement.resumeDeviceForgeSignInTasks(deviceId, host, accounts),
      });
      const isHeld = (id: string) =>
        tasks.get(id)?.gate?.ref === deviceForgeGateRef("github.com", MINI);

      const orders = ACCOUNT_REPORTS.flatMap((second) =>
        ACCOUNT_REPORTS.map((third) => [ACCOUNT_REPORTS[first] ?? [], second, third]),
      );
      // Whichever task is held first raises the card for its own account.
      const holds = [ACCOUNT_PROJECTS, [...ACCOUNT_PROJECTS].reverse()];
      for (const [run, order] of holds
        .flatMap((held) => orders.map((o) => [held, o] as const))
        .entries()) {
        const [held, reports] = order;
        const waiting = new Map<string, string | undefined>();
        for (const [repoId, account] of held) {
          const id = `t-${run}-${repoId}`;
          seedTask(tasks, { id, title: repoId, prompt: "Fix it.", status: "queued", repoId });
          supervisor.placement.waitForSetup(id, MINI, { kind: "forge", host: "github.com" });
          waiting.set(id, account);
        }
        await tick();
        const ids = [...waiting.keys()];
        for (const report of reports) {
          users = report;
          deviceSetup.signInsChanged(MINI);
          await tick();
          for (const [id, account] of waiting)
            if (!account || report.includes(account) || report.includes(undefined))
              waiting.delete(id);
          const where = `run ${run}: ${JSON.stringify(reports)} at ${JSON.stringify(report)}`;
          expect(ids.filter(isHeld), where).toEqual([...waiting.keys()]);
          const effect = cards().find((one) => one.id === cardId)?.actions[0]?.effect;
          const asks = effect?.kind === "open" ? effect.forgeSignInOn?.account : undefined;
          if (waiting.size === 0) expect(effect, where).toBeUndefined();
          else expect([...waiting.values()], where).toContain(asks);
        }
        for (const id of waiting.keys()) supervisor.intake.dropTask(id, { reason: "next order" });
        await tick();
        expect(cards().some((one) => one.id === cardId)).toBe(false);
      }
    },
  );

  it("walks every order of a computer's sign-in events up to the bound", () => {
    expect(DEVICE_ORDERS).toHaveLength(DEVICE_ORDERS_AT_BOUND);
  });
});

/** Each project by its id, with the GitHub account it records: octo, octo-work, or none. */
const ACCOUNT_PROJECTS: (readonly [string, string | undefined])[] = [
  ["website", "583231"],
  ["atlas", "7310442"],
  ["notes", undefined],
];
/** What the computer may report: either account, both, one no project uses, or one with no number beside octo. */
const ACCOUNT_REPORTS: (readonly (string | undefined)[])[] = [
  ["583231"],
  ["7310442"],
  ["583231", "7310442"],
  ["99"],
  ["583231", undefined],
];

// #2089, another computer's GitHub card. The rule as one sentence: that
// card is up exactly while an open task waits for that computer's own
// sign-in, or a project on GitHub runs on that computer while it holds no
// GitHub sign-in. Checked on every order of up to DEVICE_BOUND events over
// two tasks and one project, each event one the home really sees. The walk
// loses that computer's sign-in only through a hold: one lost while no task
// is held there raises no card until a task is held there or Runs on is set
// again.
type DeviceName = "A" | "B";
type DeviceTaskState = "new" | "held" | "started" | "dropped";
type DeviceModel = { A: DeviceTaskState; B: DeviceTaskState; runsOn: boolean; signedIn: boolean };
/**
 * hold: a task is held there for want of that computer's sign-in. start: the
 * captain's Start. drop: the first mate drops it. runsOn and runsOff: the
 * project's Runs on names that computer, then no computer. signIn: that
 * computer reports its GitHub sign-in.
 */
type DeviceEvent = `${"hold" | "start" | "drop"}${DeviceName}` | "runsOn" | "runsOff" | "signIn";

const DEVICE_BOUND = 5;
/** Every order of DEVICE_BOUND events, A's first task event before B's: counted apart from the walk. */
const DEVICE_ORDERS_AT_BOUND = 409;

function nextDevice(state: DeviceModel, event: DeviceEvent): DeviceModel | undefined {
  if (event === "runsOn") return state.runsOn ? undefined : { ...state, runsOn: true };
  if (event === "runsOff") return state.runsOn ? { ...state, runsOn: false } : undefined;
  if (event === "signIn") {
    if (state.signedIn) return undefined;
    const started = (from: DeviceTaskState) => (from === "held" ? "started" : from);
    return { ...state, A: started(state.A), B: started(state.B), signedIn: true };
  }
  const name = event.slice(-1) as DeviceName;
  const kind = event.slice(0, -1) as "hold" | "start" | "drop";
  const from = state[name];
  const to =
    kind === "hold"
      ? from === "new"
        ? "held"
        : undefined
      : from === "held"
        ? kind === "start"
          ? "started"
          : "dropped"
        : undefined;
  if (!to) return undefined;
  return { ...state, [name]: to, ...(kind === "hold" ? { signedIn: false } : {}) };
}

const isTaskEvent = (event: DeviceEvent, name: DeviceName) =>
  event.endsWith(name) && !["runsOn", "signIn"].includes(event);

/** Every maximal order up to the bound; B is A's mirror, so only orders where A's task moves first. */
function deviceOrders(bound: number): DeviceEvent[][] {
  const all: DeviceEvent[] = [
    "holdA",
    "holdB",
    "startA",
    "startB",
    "dropA",
    "dropB",
    "runsOn",
    "runsOff",
    "signIn",
  ];
  const found: DeviceEvent[][] = [];
  const walk = (state: DeviceModel, done: DeviceEvent[]) => {
    const open = all.filter((event) => nextDevice(state, event));
    if (done.length === bound || open.length === 0) {
      const firstA = done.findIndex((event) => isTaskEvent(event, "A"));
      const firstB = done.findIndex((event) => isTaskEvent(event, "B"));
      if (firstB === -1 || (firstA !== -1 && firstA < firstB)) found.push(done);
      return;
    }
    for (const event of open) walk(nextDevice(state, event) as DeviceModel, [...done, event]);
  };
  walk({ A: "new", B: "new", runsOn: false, signedIn: false }, []);
  return found;
}

const DEVICE_ORDERS = deviceOrders(DEVICE_BOUND);
const deviceOpening = (events: DeviceEvent[]) => events.slice(0, 2).join(", ");
/** One case per opening two events, so no case nears Vitest's 5 s limit. */
const DEVICE_OPENINGS = [...new Set(DEVICE_ORDERS.map(deviceOpening))];
