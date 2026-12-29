import { copyFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  api,
  gate,
  model,
  placeAtHome,
  placedWorldHooks,
  savedPlaceAtHome,
  world,
} from "../../../tests/helpers/placedWorld";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { PlacedTasks } from "../helper/placedTasks";
import { JOB_ASK_MS } from "../orchestrator/jobBound";
import { crewmatePlacedDir } from "../paths";
import { PlacedLedger } from "./placedLedger";
import { WorkDevices } from "./workDevices";

// Intent (INF-18772): after the home fails to save its place in a task's events, or loses the
// save to a power cut, and restarts, the task's next message still starts a turn there and is
// heard, with nothing repaired by hand (docs/helper/place-the-home-lost.md). Real home,
// computer, connection and Pi over the stub model (`placedWorld.ts`).

// Integration budget (docs/test-cohorts/place-the-home-lost.md): two computers and a restart of the home.
vi.setConfig({ testTimeout: 15_000 });

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/** The home's one clock: the wall clock, moved on when a case waits out the question about a job. */
let ahead = 0;
const now = () => Date.now() + ahead;
placedWorldHooks({
  now,
  reset: () => {
    ahead = 0;
    vi.restoreAllMocks();
  },
});

const TASK = "t-placed";

type World = Awaited<ReturnType<typeof world>>;

/** A model message that reports `text`; the turn goes on to the next one. */
const reports = (text: string) => ({ tools: [{ name: "report", args: { text } }] });

/** What the computer counts and has let go of, as its own folder keeps it. */
const there = (at: World) => new PlacedTasks(at.dataDir).state(TASK);

const placeFile = (at: World) => join(crewmatePlacedDir(at.home().paths, TASK), "state.json");

const outcome = (at: World) => at.home().tasks.get(TASK)?.outcome;

/** How often an outcome or a progress note was heard here, across the home's restarts. */
const heard = (at: World, words: string) =>
  at
    .home()
    .tasks.eventsOfKinds(TASK, ["report", "progress"])
    .filter((event) => event.text === words).length;

/** Says `text` to the task and waits until its turn's outcome is heard here and it ended. */
async function turn(at: World, text: string, words: string): Promise<void> {
  await at.home().supervisor.steer.steerCrewmate(TASK, text);
  await expect.poll(() => outcome(at)).toBe(words);
  await expect.poll(() => at.home().tasks.get(TASK)?.activity).toBe("idle");
}

/** The first turn heard, its place in the file and its events let go of there. */
async function firstTurn(at: World): Promise<number> {
  await at.start(TASK);
  await expect.poll(() => outcome(at)).toBe("Made the footer blue.");
  const { kept } = await savedPlaceAtHome(at.home(), at.deviceId, TASK);
  expect(kept).toBeGreaterThan(0);
  await expect.poll(() => there(at).kept).toBe(kept);
  return kept;
}

/** A computer built before its roster named the events it let go of (`roster-kept.md`). */
function olderComputer(): void {
  const ask = WorkDevices.prototype.ask;
  vi.spyOn(WorkDevices.prototype, "ask").mockImplementation(async function (
    this: WorkDevices,
    ...asked
  ) {
    const answer = await ask.apply(this, asked);
    if (asked[1] !== "inf:session:roster") return answer;
    const roster = answer as { tasks: Record<string, unknown>[] };
    return { ...roster, tasks: roster.tasks.map(({ kept: _kept, ...row }) => row) };
  });
}

describe("a home that lost its place in a task's events (INF-18772)", () => {
  it.each(["this version", "an older version"])(
    "hears the next message after its saves failed and it restarted, with a computer on %s",
    async (version) => {
      if (version === "an older version") olderComputer();
      const at = await world();
      model([
        { text: "Made the footer blue." },
        { text: "Made the header blue." },
        { text: "Made the border blue." },
      ]);
      const kept = await firstTurn(at);
      const saves = vi
        .spyOn(PlacedLedger.prototype, "keepPlace")
        .mockRejectedValue(new Error("ENOSPC: no space left on device, write"));
      await turn(at, "Make the header blue.", "Made the header blue.");
      await expect.poll(() => saves.mock.calls.length).toBeGreaterThan(0);
      await at.restartHome(() => saves.mockRestore());
      // Nothing the file does not cover was let go of there, so none of it is lost to the restart.
      expect(placeAtHome(at.home(), TASK).kept).toBe(kept);
      await turn(at, "Make the border blue.", "Made the border blue.");
      await expect.poll(() => there(at).kept).toBe(there(at).seq);
      expect(placeAtHome(at.home(), TASK).kept).toBe(there(at).kept);
    },
  );

  // A power cut can leave the place the file held before, or a file nothing reads.
  it.each([
    {
      left: "the place before it",
      lose: (file: string, before: string) => writeFileSync(file, before),
    },
    { left: "a file it cannot read", lose: (file: string) => writeFileSync(file, "\0".repeat(64)) },
    { left: "no file", lose: (file: string) => rmSync(file) },
  ])("hears the next message after a power cut left $left", async ({ lose }) => {
    const lines: string[] = [];
    const at = await world(undefined, { homeLog: (line) => lines.push(line) });
    model([
      { text: "Made the footer blue." },
      reports("Made the header blue."),
      { text: "Reported." },
      { text: "Made the border blue." },
    ]);
    await firstTurn(at);
    const before = readFileSync(placeFile(at), "utf8");
    await turn(at, "Make the header blue.", "Made the header blue.");
    const { kept } = await savedPlaceAtHome(at.home(), at.deviceId, TASK);
    await expect.poll(() => there(at).kept).toBe(kept);
    await at.restartHome(() => lose(placeFile(at), before));
    // Caught up first: a report given again then would be a turn that never ends, and the
    // message after it would wait with it.
    await at.inReach(TASK);
    await turn(at, "Make the border blue.", "Made the border blue.");
    // Its report was that ended turn's, so the next one is not given it.
    expect(heard(at, "Made the header blue.")).toBe(1);
    expect(heard(at, "Made the border blue.")).toBe(1);
    expect(lines).toContainEqual(
      expect.stringMatching(
        new RegExp(`^${TASK}'s place here, \\d+, is behind .* takes its events after ${kept}$`),
      ),
    );
  });

  it("hears a job that ended there after its turn, and the next message, once a power cut lost the place", async () => {
    const at = await world(undefined, { jobs: true });
    const over = join(scratchDir("infinitary-lost-place-"), "over");
    const suite = `until [ -e '${over}' ]; do sleep 0.05; done`;
    model([
      { text: "Made the footer blue." },
      { tools: [{ name: "bash", args: { command: suite, background: true } }] },
      reports("Made the header blue."),
      { text: "Reported." },
      { text: "I pick the suite up when it ends." },
      { text: "The suite passed." },
      { text: "Made the border blue." },
    ]);
    await firstTurn(at);
    const before = readFileSync(placeFile(at), "utf8");
    await turn(at, "Make the header blue.", "Made the header blue.");
    ahead += JOB_ASK_MS;
    at.home().supervisor.watch.reconcileIdle(now());
    await expect.poll(() => outcome(at)).toBe("I pick the suite up when it ends.");
    await expect.poll(() => at.home().tasks.get(TASK)?.activity).toBe("idle");
    const { kept } = await savedPlaceAtHome(at.home(), at.deviceId, TASK);
    await expect.poll(() => there(at).kept).toBe(kept);
    await at.restartHome(async () => {
      writeFileSync(placeFile(at), before);
      writeFileSync(over, "");
      // That computer numbers the job's end, an event no turn's end follows.
      await expect.poll(() => at.runningJobs()).toBe(0);
    });
    await expect.poll(() => outcome(at)).toBe("The suite passed.");
    await turn(at, "Make the border blue.", "Made the border blue.");
  });

  // Neither the place nor the database is synced at each save, so a cut can take the newest
  // of either and leave the other's: the count of the task's tool completions with them.
  it.each([
    { lost: "the database's newest saves", place: false },
    { lost: "the place and the database's newest saves", place: true },
  ])("hears the next message's tools and end after a power cut lost $lost", async ({ place }) => {
    const at = await world();
    const note = (text: string) => ({ tools: [{ name: "note_progress", args: { text } }] });
    model([
      { text: "Made the footer blue." },
      note("Reading the header."),
      { text: "Made the header blue." },
      note("Reading the border."),
      { text: "Made the border blue." },
    ]);
    await firstTurn(at);
    const before = readFileSync(placeFile(at), "utf8");
    const file = at.home().db.name;
    const saved = `${file}-before-the-cut`;
    await at.home().db.backup(saved);
    await turn(at, "Make the header blue.", "Made the header blue.");
    const { kept } = await savedPlaceAtHome(at.home(), at.deviceId, TASK);
    await expect.poll(() => there(at).kept).toBe(kept);
    await at.restartHome(() => {
      for (const left of ["-wal", "-shm"]) rmSync(`${file}${left}`, { force: true });
      copyFileSync(saved, file);
      if (place) writeFileSync(placeFile(at), before);
    });
    expect(outcome(at)).toBe("Made the footer blue.");
    await turn(at, "Make the border blue.", "Made the border blue.");
    expect(heard(at, "Reading the border.")).toBe(1);
  });

  it.each([
    { ended: "once the home was back", away: false },
    { ended: "while the home was away", away: true },
  ])(
    "keeps the report of a turn that ended $ended, after a power cut lost the place",
    async ({ away }) => {
      const at = await world();
      const slow = gate();
      model([
        { text: "Made the footer blue." },
        { text: "Made the header blue." },
        reports("Made the border blue."),
        { held: slow.held, text: "Reported." },
        { text: "Made the title blue." },
      ]);
      await firstTurn(at);
      const before = readFileSync(placeFile(at), "utf8");
      await turn(at, "Make the header blue.", "Made the header blue.");
      const { kept } = await savedPlaceAtHome(at.home(), at.deviceId, TASK);
      await expect.poll(() => there(at).kept).toBe(kept);
      await at.home().supervisor.steer.steerCrewmate(TASK, "Make the border blue.");
      await expect.poll(() => api.openRequests()).toBe(1);
      await at.restartHome(async () => {
        writeFileSync(placeFile(at), before);
        if (!away) return;
        slow.open();
        await expect.poll(() => there(at).running).toBeUndefined();
      });
      await at.inReach(TASK);
      if (!away) slow.open();
      await expect.poll(() => outcome(at)).toBe("Made the border blue.");
      await turn(at, "Make the title blue.", "Made the title blue.");
      expect(heard(at, "Made the border blue.")).toBe(1);
    },
  );
});
