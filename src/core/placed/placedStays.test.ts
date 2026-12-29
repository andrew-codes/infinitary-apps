import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { describe, expect, it, vi } from "vitest";
import type { StubRequest } from "../../../tests/helpers/anthropicDialect";
import type { PlacedHome } from "../../../tests/helpers/placedHome";
import {
  adoptHere,
  computerAccount,
  gitProject,
  MODEL,
  model,
  PROVIDER,
  placeAtHome,
  placedWorldHooks,
  type Step,
  savedPlaceAtHome,
  world,
} from "../../../tests/helpers/placedWorld";
import { changesWithout } from "../connection/contractChanges";
import { PlacedTasks } from "../helper/placedTasks";
import { crewmatePlacedDir } from "../paths";
import { seedTask } from "../tasks/seedTask";
import { PlacedLedger } from "./placedLedger";

// Intent: the stay number (INF-15979, part "stay-number" of INF-15289's approved plan;
// docs/helper.md, "A task's stay"). What an earlier stay left behind is never read as the
// task's current state: an order, event or report naming a stay that is not current is
// refused or dropped with a reason that says which stay passes, and what a computer holds
// of an ended stay is that stay's to clear, never a reason to refuse the next. It replays
// INF-14980 (the home kept an earlier conversation's place in a computer's events) and
// INF-14936 (a leftover of the task's own on that computer stopped its move back) against
// the number. Real home, computer, connection, git and Pi over the stub model.

// Integration budget (docs/test-cohorts.md): moves with real git on both sides.
vi.setConfig({ testTimeout: 30_000 });

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

placedWorldHooks({ now: () => Date.now(), reset: () => vi.restoreAllMocks() });

const TASK = "t-moved";

/** A project here, a computer that runs work, and the task started here. */
async function startedHere(
  options: { changes?: readonly string[]; computerLog?: (line: string) => void } = {},
) {
  const project = await gitProject();
  const at = await world(() => project.forge(Buffer.from("")), {
    runsHere: true,
    ...(options.computerLog ? { computerLog: options.computerLog } : {}),
    signedInTo: [computerAccount("acct_placed_there", PROVIDER)],
    served: [{ accountId: "acct_placed_there", models: [{ provider: PROVIDER, id: MODEL }] }],
    ...(options.changes ? { changes: options.changes } : {}),
  });
  const home = at.home();
  const { repo } = await adoptHere(home.repos, project.home);
  return { at, home, repo };
}

/** Moves the task and waits until the move's record is gone. */
async function moveTo(home: PlacedHome, to: string): Promise<void> {
  expect(await home.supervisor.moves.requestComputerMove(TASK, to, "captain")).toMatchObject({
    ok: true,
  });
  await expect
    .poll(() => home.tasks.get(TASK)?.shape?.computer_move, { timeout: 20_000 })
    .toBeUndefined();
}

/**
 * The model answers each thing the test says to the task by its words, and
 * anything else, such as a start's brief or the first prompt of the
 * conversation a move opens, with "Picked up the work."
 */
const ANSWERS: Record<string, string> = {
  "Make the footer blue there.": "Made the footer blue there.",
  "Make the header blue here.": "Made the header blue here.",
  "Make the border blue there.": "Made the border blue there.",
};
function answering(request: StubRequest): Step {
  const content = request.body.messages?.at(-1)?.content;
  const said = Array.isArray(content) && content.length === 1 ? content[0]?.text : undefined;
  return { text: (typeof said === "string" && ANSWERS[said]) || "Picked up the work." };
}

/** Says `text` to the task and waits for its turn's outcome. */
async function turn(home: PlacedHome, text: string, outcome: string): Promise<void> {
  await home.supervisor.steer.steerCrewmate(TASK, text);
  await expect.poll(() => home.tasks.get(TASK)?.outcome, { timeout: 20_000 }).toBe(outcome);
}

describe("a task's stay (INF-15979)", () => {
  it("refuses a report and an order of the stay that ended, and drops its events, on both sides", async () => {
    const { at, home, repo } = await startedHere();
    model(answering);
    await at.start(TASK, "Make the footer blue.", repo.id, "here");
    await expect.poll(() => home.tasks.get(TASK)?.activity).toBe("idle");
    expect(home.tasks.placement.stayOf(TASK)).toEqual({ stay: 1, on: null });

    await moveTo(home, at.deviceId);
    await turn(home, "Make the footer blue there.", "Made the footer blue there.");
    expect(home.tasks.placement.stayOf(TASK)).toEqual({ stay: 2, on: at.deviceId });
    // The computer keeps the stay its home named with what it holds of the task.
    expect(new PlacedTasks(at.dataDir).state(TASK).stay).toBe(2);
    const place = await savedPlaceAtHome(home, at.deviceId, TASK);

    // A report from the conversation of the stay that ended is refused, saying which passes.
    await expect(
      home.placed.answer(at.deviceId, "inf:work:report", {
        task: TASK,
        callId: "stale-report",
        stay: 1,
        text: "I finished on my old copy.",
      }),
    ).rejects.toThrow(
      `Refused: this is stay 1 of task ${TASK}, which ended; the task is in stay 2 now.`,
    );
    // Its events are taken and dropped: answered as kept, so that computer lets them go,
    // and the home's place in the current stay's events does not move.
    await expect(
      home.placed.answer(at.deviceId, "inf:work:events", {
        task: TASK,
        stay: 1,
        events: [{ seq: 98_371, at: Date.now(), event: { type: "background_work_changed" } }],
      }),
    ).resolves.toEqual({ through: 98_371, kept: 98_371 });
    expect(placeAtHome(home, TASK)).toEqual(place);

    // The computer refuses an order of the stay that ended before doing anything.
    await expect(
      home.devices.ask(at.deviceId, "inf:session:close", [
        { orderId: "stale-close", task: TASK, stay: 1 },
      ]),
    ).rejects.toThrow(
      `Refused: this is stay 1 of task ${TASK}, which ended; the task is in stay 2 now.`,
    );
    const roster = (await home.devices.ask(at.deviceId, "inf:session:roster", [])) as {
      tasks: { task: string; open: boolean; closed: boolean; stay?: number }[];
    };
    expect(roster.tasks.find((row) => row.task === TASK)).toMatchObject({
      open: true,
      closed: false,
      stay: 2,
    });
  });

  it("moves back to a computer still holding what an earlier stay left there, clears it, and hears the new stay from its first event (INF-14980, INF-14936)", async () => {
    const computerLines: string[] = [];
    const { at, home, repo } = await startedHere({
      computerLog: (line) => computerLines.push(line),
    });
    model(answering);
    await at.start(TASK, "Make the footer blue.", repo.id, "here");
    await expect.poll(() => home.tasks.get(TASK)?.activity).toBe("idle");
    await moveTo(home, at.deviceId);
    await turn(home, "Make the footer blue there.", "Made the footer blue there.");
    await moveTo(home, RUNS_ON_THIS_MAC);
    await turn(home, "Make the header blue here.", "Made the header blue here.");
    expect(home.tasks.placement.stayOf(TASK)).toEqual({ stay: 3, on: null });

    // What a retire that closed stay 2's conversation there but could not remove its
    // folder leaves: its state, closed, counted past anything the new stay will send.
    const there = new PlacedTasks(at.dataDir);
    there.writeState(TASK, { turn: 7, seq: 98_371, kept: 98_371, closed: true, stay: 2 });
    // And the home's place of stay 2 there, past every event the new stay sends (INF-14980).
    const earlier = new PlacedLedger(crewmatePlacedDir(home.paths, TASK));
    earlier.keepStay(2);
    await earlier.keepPlace(98_371, 98_371);

    await moveTo(home, at.deviceId);
    await turn(home, "Make the border blue there.", "Made the border blue there.");
    expect(home.tasks.placement.stayOf(TASK)).toEqual({ stay: 4, on: at.deviceId });
    expect(computerLines).toContain(
      `${TASK} began stay 4 here; what its earlier stay held here ended`,
    );
    // The new stay counts its events from the start there, and the home heard them all.
    const state = new PlacedTasks(at.dataDir).state(TASK);
    expect(state.stay).toBe(4);
    expect(state.closed).toBe(false);
    expect(state.seq).toBeLessThan(1_000);
    const place = new PlacedLedger(crewmatePlacedDir(home.paths, TASK));
    expect(place.stay()).toBe(4);
    // Both sides are read on every try: that computer saves its state off its main
    // thread, so a count read once can trail the place the home then reaches.
    await vi.waitFor(() =>
      expect(place.place().kept).toBe(new PlacedTasks(at.dataDir).state(TASK).kept),
    );
  });

  it("begins the stay of a task numbered on another computer before its start there opens the conversation, and hears its first turn end", async () => {
    const { at, home, repo } = await startedHere();
    model(answering);
    // A queued task numbered on this Mac, as the upgrade numbers every task it
    // already holds, starts on the work computer.
    seedTask(home.tasks, {
      id: TASK,
      title: "website",
      prompt: "Make the footer blue.",
      status: "queued",
      deviceId: at.deviceId,
      repoId: repo.id,
    });
    home.tasks.starts.beginStay(TASK, null);
    expect(home.tasks.placement.stayOf(TASK)).toEqual({ stay: 1, on: null });

    await home.supervisor.starts.dispatchQueuedTask(TASK);
    await expect.poll(() => home.tasks.get(TASK)?.outcome).toBe("Picked up the work.");
    expect(home.tasks.placement.stayOf(TASK)).toEqual({ stay: 2, on: at.deviceId });
    expect(new PlacedTasks(at.dataDir).state(TASK).stay).toBe(2);
  });

  it("names no stay to a computer built before stays, which runs the task as before", async () => {
    const { at, home, repo } = await startedHere({
      changes: changesWithout("stay-numbers") ?? [],
    });
    model(answering);
    await at.start(TASK, "Make the footer blue.", repo.id, "here");
    await expect.poll(() => home.tasks.get(TASK)?.activity).toBe("idle");
    await moveTo(home, at.deviceId);
    await turn(home, "Make the footer blue there.", "Made the footer blue there.");
    // The home numbers the stay, and that computer is told none and keeps none.
    expect(home.tasks.placement.stayOf(TASK)).toEqual({ stay: 2, on: at.deviceId });
    expect(new PlacedTasks(at.dataDir).state(TASK).stay).toBeUndefined();
  });
});
