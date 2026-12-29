/**
 * Every failed start reaches the first mate (INF-13490, from INF-13480's
 * answer, which the captain chose to build): the inbox drops a wake that
 * repeats its lane's last one for five minutes (docs/inbox.md, "Dedupe by
 * what a wake says"), and a retry that failed as the start before it did
 * was dropped as one, so a restarted task sat unheard for two hours. So
 * does every start the first mate asks for that ends in a wait its tile
 * does not name (INF-14123): start_now's answer promised it that wake. Each
 * case drives a real CrewSupervisor through the crew harness and puts its
 * wakes through the first mate's real inbox.
 */
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
  type SetupExtras,
  setup,
  workComputer,
} from "../../../tests/helpers/crewHarness";
import { FIRSTMATE_RECIPIENT } from "../storage/inboxStore";
import { seedTask } from "../tasks/seedTask";
import { ForgeAuthRequiredError } from "../workspace/forgeAuth";
import { renderWake } from "./wakes";

fakeCrewTimersEachTest();

/** How many events follow the first failed start in each order checked; each one more is eight times the orders. */
const EVENTS_AFTER = 3;

/** What the start that stalled the captain's task said. */
const NO_REF = "The starting ref could not be bundled.";

/**
 * Every order of `EVENTS_AFTER` of `events`, in which the first mate reads
 * each wake as it comes, and every order of one event fewer, in which it
 * reads none.
 */
function runsOf<Event>(events: readonly Event[]): { order: Event[]; reads: boolean }[] {
  const ordersOf = (length: number): Event[][] =>
    length === 0
      ? [[]]
      : ordersOf(length - 1).flatMap((order) => events.map((event) => [...order, event]));
  return [
    ...ordersOf(EVENTS_AFTER).map((order) => ({ order, reads: true })),
    ...ordersOf(EVENTS_AFTER - 1).map((order) => ({ order, reads: false })),
  ];
}

/** `kind` names the wakes `read` and `unread` count; a restart keeps the computers `extras` name. */
function world(extras: SetupExtras = {}, kind = "queued-start-failed") {
  const harness = setup(fakeCrewmate(), extras);
  const { inbox, workspace, tasks } = harness;
  const wired = (supervisor: typeof harness.supervisor) => {
    supervisor.setFirstmateHooks({
      notifyOp: (wake, origin, ref) =>
        inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref) ?? undefined,
      notifyCaptainChoice: () => {},
      retryConverse: () => {},
    });
    return supervisor;
  };
  let supervisor = wired(harness.supervisor);
  const wakes = (taskId: string) =>
    inbox
      .allFor(FIRSTMATE_RECIPIENT)
      .filter((row) => row.ref === taskId && row.facts?.kind === kind);
  return {
    tasks,
    workspace,
    supervisor: () => supervisor,
    /** The first mate's turn on its lane: it reads every wake there, and each is acked. */
    read: (taskId: string) => {
      const rows = wakes(taskId);
      inbox.ack(rows.map((row) => row.id));
      return rows.map((row) => renderWake(row));
    },
    unread: (taskId: string) => wakes(taskId).length,
    /** The first mate's start_now, through the end of the start it asked for. */
    startNow: async (taskId: string) => {
      await supervisor.starts.startQueuedNow(taskId);
      await supervisor.starts.startingBehind(taskId);
    },
    /** The app quits and opens again over the same record and inbox. */
    restart: async () => {
      await supervisor.disposeAll();
      supervisor = wired(
        reboot(
          { ...harness, workspace: harness.realWorkspace ?? (workspace as never) },
          async () => fakeCrewmate(),
          extras.machines ? { machines: extras.machines } : {},
        ),
      );
    },
  };
}

describe("a failed start's wake", () => {
  it("reaches the first mate again when its retry fails the same way seconds later", async () => {
    const { supervisor, workspace, read, startNow } = world();
    vi.mocked(workspace.createTaskWorktree).mockRejectedValue(new Error(NO_REF));
    const { taskId, started } = await supervisor().intake.commission({
      title: "Redraft",
      intent: intentOf("redraft the application"),
    });
    await started;
    expect(read(taskId)).toEqual([
      `[fm-op] task ${taskId} "Redraft", which you started, could not start: The starting ref could not be bundled. It is still open with nothing running, so spawn no replacement: infinitary-task-axi update start_now tries it again, or infinitary-task-axi update drop removes it.`,
    ]);
    await vi.advanceTimersByTimeAsync(6_000);
    await startNow(taskId);
    expect(read(taskId)).toEqual([
      `[fm-op] task ${taskId} "Redraft", which you started, could not start again, for the same reason as its last failed start: The starting ref could not be bundled. It is still open with nothing running, so spawn no replacement: change what stopped it before infinitary-task-axi update start_now tries it again, or infinitary-task-axi update drop removes it.`,
    ]);
  });

  /**
   * The rule, over every order of `EVENTS_AFTER` events after a first
   * failed start whose wake the first mate reads as it comes, and of one
   * event fewer when it reads none: a failed start someone asked for is one
   * wake of its own, and the app's own tries of a task still in line are
   * one wake until a start someone asked for, or a restart, comes between.
   */
  it("is one wake for each start someone asked for, and one for the app's own tries in a row, in every order", async () => {
    const EVENTS = [
      "asked",
      "early",
      "sign-in",
      "captain",
      "waits",
      "own",
      "own-stops",
      "restart",
    ] as const;
    type Event = (typeof EVENTS)[number];
    const { tasks, workspace, supervisor, read, unread, startNow, restart } = world();
    const refuse = (error: Error) =>
      vi.mocked(workspace.createTaskWorktree).mockRejectedValue(error);
    const signIn = new ForgeAuthRequiredError(NO_REF);
    const routeFails = () =>
      vi.spyOn(supervisor().placement, "routeTask").mockRejectedValueOnce(new Error(NO_REF));
    const happen: Record<Event, (taskId: string) => Promise<void>> = {
      asked: async (taskId) => {
        refuse(new Error(NO_REF));
        await startNow(taskId);
      },
      early: async (taskId) => {
        routeFails();
        await startNow(taskId);
      },
      "sign-in": async (taskId) => {
        refuse(signIn);
        await startNow(taskId);
      },
      captain: async (taskId) => {
        refuse(new Error(NO_REF));
        await supervisor().starts.startQueuedNow(taskId, { audience: "captain" });
      },
      waits: async (taskId) => {
        vi.spyOn(supervisor().placement, "placeForStart").mockImplementationOnce(() => {
          tasks.placement.setPlacementWait(taskId, { kind: "other", words: "Waiting for room." });
          return true;
        });
        await startNow(taskId);
      },
      own: async (taskId) => {
        if (tasks.get(taskId)?.gate) {
          refuse(signIn);
          return supervisor().resumeForgeSignInTasks("github.com");
        }
        tasks.updateFields(taskId, { startPolicy: "when-ready" }, "captain");
        routeFails();
        await supervisor().watch.sweepGates(Date.now());
      },
      "own-stops": async (taskId) => {
        // It fails as it begins, once claimed and before its working copy,
        // in the very words of a try before its claim, as a full disk would.
        vi.spyOn(supervisor().starts, "startTask").mockRejectedValueOnce(new Error(NO_REF));
        tasks.placement.setGate(taskId, null, "lifted");
        tasks.updateFields(taskId, { startPolicy: "when-ready" }, "captain");
        await supervisor().watch.sweepGates(Date.now());
      },
      restart,
    };
    const runs = runsOf(EVENTS);
    const wrong: string[] = [];
    for (const [at, { order, reads }] of runs.entries()) {
      // A review's start, on a record born active.
      const taskId = `redraft-${at}`;
      tasks.create({ id: taskId, title: "Redraft", prompt: "p", repoId: null, status: "active" });
      refuse(new Error(NO_REF));
      await supervisor().starts.startTaskBehind(taskId, "Redraft", () =>
        supervisor().starts.startTask({
          taskId,
          title: "Redraft",
          brief: "p",
          repoId: null,
          routed: undefined,
          fresh: true,
          asked: true,
        }),
      );
      let owed = 1;
      let heard = 0;
      let ownTold = false;
      const look = (after: string) => {
        if (reads) heard += read(taskId).length;
        const got = reads ? heard : unread(taskId);
        if (got !== owed)
          wrong.push(
            `${after} of ${order.join(", ")}${reads ? ", read each time" : ""}: ${got} of ${owed}`,
          );
      };
      look("first");
      for (const event of order) {
        await vi.advanceTimersByTimeAsync(1_000);
        await happen[event](taskId);
        if (event === "own") owed += ownTold ? 0 : 1;
        else if (event !== "restart" && event !== "waits") owed += 1;
        ownTold = event === "own";
        look(event);
      }
      tasks.close(taskId, { status: "dropped", reason: "cancelled", actor: "host" });
    }
    expect(wrong).toEqual([]);
  }, 120_000);
});

describe("an asked start's wait wake", () => {
  /**
   * The rule, over every order of `EVENTS_AFTER` events after a first
   * start_now that waits, whose wakes the first mate reads as they come,
   * and of one event fewer when it reads none: every start the first mate
   * asks for that ends in a wait its task's tile does not name is one
   * asked-start-waits wake of its own, and one whose wait the tile names,
   * or that fails, is none, whatever came before it.
   */
  it("is one wake for each start_now that ends in a wait the tile does not name, in every order", async () => {
    const EVENTS = ["out-of-reach", "update", "tile-named", "fails", "restart"] as const;
    type Event = (typeof EVENTS)[number];
    /** What the computer the task runs on says now. */
    const builder = { reach: false, takesRepoless: true };
    const machines = workComputer("builder", "Builder", {
      ready: () => builder.reach,
      takesRepoless: () => builder.takesRepoless,
      signInWait: () => undefined,
    });
    const { tasks, supervisor, read, unread, startNow, restart } = world(
      { machines },
      "asked-start-waits",
    );
    const computer = (reach: boolean, takesRepoless = true) => {
      builder.reach = reach;
      builder.takesRepoless = takesRepoless;
    };
    const wrong: string[] = [];
    const happen: Record<Event, (taskId: string) => Promise<void>> = {
      "out-of-reach": (taskId) => {
        computer(false);
        return startNow(taskId);
      },
      // Back in reach on a version too old to take a task with no project.
      update: (taskId) => {
        computer(true, false);
        return startNow(taskId);
      },
      "tile-named": async (taskId) => {
        computer(true);
        let placed = false;
        vi.spyOn(supervisor().placement, "placeForStart").mockImplementationOnce(() => {
          tasks.placement.setPlacementWait(taskId, { kind: "other", words: "Waiting for room." });
          placed = true;
          return true;
        });
        await startNow(taskId);
        if (!placed) wrong.push(`${taskId}'s start never reached its placement`);
      },
      fails: (taskId) => {
        computer(true);
        vi.spyOn(supervisor().placement, "routeTask").mockRejectedValueOnce(new Error(NO_REF));
        return startNow(taskId);
      },
      restart,
    };
    const owes: Record<Event, number> = {
      "out-of-reach": 1,
      update: 1,
      "tile-named": 0,
      fails: 0,
      restart: 0,
    };
    const runs = runsOf(EVENTS);
    for (const [at, { order, reads }] of runs.entries()) {
      // A backlog task with no project, which runs on Builder.
      const taskId = `footer-${at}`;
      seedTask(tasks, {
        id: taskId,
        title: "Footer",
        status: "queued",
        startPolicy: "on-request",
        deviceId: "builder",
      });
      await happen["out-of-reach"](taskId);
      let owed = 1;
      let heard = 0;
      const look = (after: string) => {
        if (reads) heard += read(taskId).length;
        const got = reads ? heard : unread(taskId);
        if (got !== owed)
          wrong.push(
            `${after} of ${order.join(", ")}${reads ? ", read each time" : ""}: ${got} of ${owed}`,
          );
      };
      look("first");
      for (const event of order) {
        await vi.advanceTimersByTimeAsync(1_000);
        await happen[event](taskId);
        owed += owes[event];
        look(event);
      }
      tasks.close(taskId, { status: "dropped", reason: "cancelled", actor: "host" });
    }
    expect(wrong).toEqual([]);
  }, 120_000);
});
