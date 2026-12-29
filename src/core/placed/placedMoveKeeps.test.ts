import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { describe, expect, it, vi } from "vitest";
import {
  adoptHere,
  api,
  computerAccount,
  gitProject,
  MODEL,
  model,
  PROVIDER,
  placedWorldHooks,
  said,
  world,
} from "../../../tests/helpers/placedWorld";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { takeStopsLeftHere } from "../homeMove/leavingStops";
import { MOVED_AWAY_DIR } from "../homeMove/record";
import { seedTask } from "../tasks/seedTask";
import { taskStopsCommand } from "../tasks/taskStops";

// Intent: INF-15290, from INF-15289's assessment: "when a started task moves off a computer
// that runs work, a job the captain asked to keep running stays running and stays listed
// under Kept running, and the task's registered stops are either handed on or their run is
// told to its crewmate". On main a move home ran the job's remove there and deleted its kept
// folder, and nothing told the crewmate its stop ran. Both sides are real here: the home, the
// computer, its close order, the stops file and the commands in it, and Kept running's remove
// order at the task's discard.

// Integration budget (docs/test-cohorts.md, "Budgets"): real git on both sides of a move and
// the stops' and keeps' commands there; Mac slowest case 3.4 s.
vi.setConfig({ testTimeout: 20_000 });

// As placedMoveLetGo.test.ts: git here runs at this run's own priority, since this file is
// about a placed task's move, not the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);
placedWorldHooks({ now: () => Date.now(), reset: () => {} });

const TASK = "t-keeps";

/**
 * A task started on Mac mini whose crewmate registered a stop for its dev
 * server and kept a nightly backup there, as `infinitary-stops-axi add` and
 * `keep` record them in its folder, then moved home by the captain.
 * `losing` loses that computer's first answer to the move's close on the
 * way, as a dropped link does, once the computer has run it.
 */
async function movedHome({ losing = false } = {}) {
  const project = await gitProject();
  const at = await world(() => project.forge(Buffer.from("")), {
    runsHere: true,
    leftovers: true,
    signedInTo: [computerAccount("acct_placed_there", PROVIDER)],
    served: [{ accountId: "acct_placed_there", models: [{ provider: PROVIDER, id: MODEL }] }],
  });
  const home = at.home();
  const { repo } = await adoptHere(home.repos, project.home);
  model([{ text: "Started the dev server and the nightly backup." }]);
  await at.start(TASK, "Serve the site and back it up nightly.", repo.id);
  await expect.poll(() => home.tasks.get(TASK)?.activity).toBe("idle");

  const root = at.folders(TASK).root;
  const server = join(root, "..", "..", "dev-server.pid");
  writeFileSync(server, "4242\n");
  // The job's entry in that computer's scheduler, outside every folder of the app's.
  const agents = join(root, "..", "..", "LaunchAgents");
  mkdirSync(agents, { recursive: true });
  const entry = join(agents, "com.example.nightly-backup.plist");
  writeFileSync(entry, "<plist><dict/></plist>\n");
  const check = `test -f '${entry}'`;
  const remove = `rm '${entry}'`;
  const stops = taskStopsCommand(root, Date.now);
  stops.add({ label: "the dev server", command: `rm '${server}'` });
  const kept = stops.keep({ label: "the nightly backup", check, remove });
  const job = kept.kept;
  if (!job) throw new Error(`The keep was refused: ${kept.text}`);
  writeFileSync(join(job.folder, "backup.log"), "backed up 112 files\n");

  const ask = home.devices.ask.bind(home.devices);
  const asked = vi.spyOn(home.devices, "ask").mockImplementation(async (device, channel, args) => {
    const answer = await ask(device, channel, args);
    if (losing && channel === "inf:session:close") {
      losing = false;
      throw new Error("The link to Mac mini dropped before its answer arrived.");
    }
    return answer;
  });
  const closes = () =>
    asked.mock.calls
      .filter(([, channel]) => channel === "inf:session:close")
      .map(([, , request]) => (request as [{ orderId: string }])[0].orderId);

  const before = api.requests.length;
  expect(
    await home.supervisor.moves.requestComputerMove(TASK, RUNS_ON_THIS_MAC, "captain"),
  ).toMatchObject({ ok: true });
  return { at, home, server, entry, check, remove, job, before, closes };
}

/** The move's old copy is gone from Mac mini, and the move is over. */
async function retired(home: Awaited<ReturnType<typeof movedHome>>["home"]) {
  await expect
    .poll(() => home.tasks.get(TASK)?.shape?.computer_move, { timeout: 20_000 })
    .toBeUndefined();
}

describe("a started task moving off a computer that runs work", () => {
  it("keeps the job the captain asked to keep running there, lists it, and tells the crewmate what its stop did", async () => {
    const { at, home, server, entry, check, remove, job, before } = await movedHome();
    await retired(home);

    // The stop ran there; the job's remove did not, and its kept folder stays.
    expect(existsSync(server)).toBe(false);
    expect(existsSync(entry)).toBe(true);
    expect(existsSync(join(job.folder, "backup.log"))).toBe(true);
    // Kept running lists it, by that computer, until the task's own close decides it.
    expect(home.placed.keptJobs.list()).toEqual([
      {
        computer: at.deviceId,
        account: userInfo().username,
        label: "the nightly backup",
        check,
        remove,
        folder: job.folder,
        task: TASK,
        key: home.tasks.get(TASK)?.key,
        at: expect.any(Number),
        untilClose: true,
      },
    ]);
    expect(
      home.tasks
        .timeline(TASK)
        .filter((event) => event.text.includes("at close:"))
        .map((event) => event.text),
    ).toEqual([
      'Leftovers at close: job "the nightly backup" keeps running; stop "the dev server" ran.',
    ]);

    // The crewmate hears it on its next turn where it runs now.
    model([{ text: "Noted." }]);
    await home.supervisor.steer.steerCrewmate(TASK, "How is the backup?", "captain");
    await expect.poll(() => home.tasks.get(TASK)?.activity).toBe("idle");
    const heard = api.requests.slice(before).map((request) => said(request));
    expect(heard.at(-1)).toContain(
      'Your task no longer runs on Mac mini, and the app closed its conversation there: job \\"the nightly backup\\" keeps running; stop \\"the dev server\\" ran.',
    );
    expect(heard.at(-1)).toContain(
      "The job the captain asked you to keep keeps running on Mac mini and is listed under Kept running",
    );
    expect(home.placed.keptJobs.list()).toHaveLength(1);
  });

  it("removes that job there when the task is discarded", async () => {
    const { home, entry, job } = await movedHome();
    await retired(home);

    const dropped = await home.supervisor.settling.drops.drop(TASK, {
      actor: "captain",
      reason: "discarded",
    });
    expect(dropped.ok).toBe(true);
    await expect.poll(() => home.placed.keptJobs.list()).toEqual([]);
    expect(existsSync(entry)).toBe(false);
    expect(existsSync(job.folder)).toBe(false);
    expect(
      home.tasks
        .timeline(TASK)
        .filter((event) => event.text.includes("kept job"))
        .map((event) => event.text),
    ).toEqual(['Removed the kept job "the nightly backup" on Mac mini.']);
  });
  // Review INF-16058: the move's next try sent a new close order, which that
  // computer answered with nothing since its conversation was already closed,
  // and the task's folder there went with the job's keep in it.
  it("keeps and lists the job when that computer's answer to the move's close never arrived", async () => {
    const { at, home, entry, job, closes } = await movedHome({ losing: true });
    await expect
      .poll(() => home.tasks.get(TASK)?.shape?.computer_move?.problem, { timeout: 20_000 })
      .toContain("dropped before its answer arrived");
    await home.supervisor.moves.driveComputerMoves();
    await retired(home);

    const [first, again] = closes();
    expect(again).toBe(first);
    expect(existsSync(entry)).toBe(true);
    expect(existsSync(join(job.folder, "backup.log"))).toBe(true);
    expect(home.placed.keptJobs.list()).toEqual([
      expect.objectContaining({
        computer: at.deviceId,
        label: "the nightly backup",
        folder: job.folder,
        task: TASK,
        untilClose: true,
      }),
    ]);
    expect(
      home.tasks
        .timeline(TASK)
        .filter((event) => event.text.includes("at close:"))
        .map((event) => event.text),
    ).toEqual([
      'Leftovers at close: job "the nightly backup" keeps running; stop "the dev server" ran.',
    ]);
  });
});

// Outside request #2057: after the first mate moves to another computer, each task's
// registered stops and keeps are still run or decided on the computer that holds them.
// The computer it left keeps them (`takeStopsLeftHere`, at its first start after the move,
// before its work runs); the new home's close order for the task runs them there.
describe("the stops and keeps a first mate's move left on the computer it moved from", () => {
  it("run there once its work is back, and the job the captain asked to keep keeps running, listed there", async () => {
    const at = await world(undefined, { leftovers: true });
    const home = at.home();
    // A started task the move carried to the new home, still open there.
    seedTask(home.tasks, { id: TASK, title: "website", prompt: "Back it up.", status: "idle" });

    // The old home's record, set aside by the move, with the task's stops registered there.
    const aside = join(scratchDir("infinitary-moved-from-"), MOVED_AWAY_DIR, "move-1");
    const registered = join(aside, "crewmates", TASK);
    const server = join(aside, "dev-server.pid");
    mkdirSync(aside, { recursive: true });
    writeFileSync(server, "4242\n");
    const entry = join(aside, "com.example.nightly-backup.plist");
    writeFileSync(entry, "<plist><dict/></plist>\n");
    const check = `test -f '${entry}'`;
    const remove = `rm '${entry}'`;
    const stops = taskStopsCommand(registered, Date.now);
    stops.add({ label: "the dev server", command: `rm '${server}'` });
    const job = stops.keep({ label: "the nightly backup", check, remove }).kept;
    if (!job) throw new Error("The keep was refused.");
    writeFileSync(join(job.folder, "backup.log"), "backed up 112 files\n");

    await at.stopComputer();
    await expect(takeStopsLeftHere(aside, at.dataDir, () => {})).resolves.toEqual([TASK]);
    await at.restartComputer();

    await expect
      .poll(() => home.placed.keptJobs.list(), { timeout: 15_000 })
      .toEqual([
        {
          computer: at.deviceId,
          account: userInfo().username,
          label: "the nightly backup",
          check,
          remove,
          folder: job.folder,
          task: TASK,
          key: home.tasks.get(TASK)?.key,
          at: expect.any(Number),
          untilClose: true,
        },
      ]);
    expect(existsSync(server)).toBe(false);
    expect(existsSync(entry)).toBe(true);
    expect(existsSync(join(job.folder, "backup.log"))).toBe(true);
    expect(
      home.tasks
        .timeline(TASK)
        .filter((event) => event.text.includes("at close:"))
        .map((event) => event.text),
    ).toEqual([
      'Leftovers at close: job "the nightly backup" keeps running; stop "the dev server" ran.',
    ]);
    await expect.poll(() => at.holds().tasks).not.toContain(TASK);
  });
});
