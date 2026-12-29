import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { describe, expect, it, vi } from "vitest";
import type { PlacedHome } from "../../../tests/helpers/placedHome";
import {
  adoptHere,
  computerAccount,
  gate,
  gitProject,
  holdingPlaces,
  MODEL,
  model,
  PROVIDER,
  placeAtHome,
  placedWorldHooks,
  savedPlaceAtHome,
  world,
} from "../../../tests/helpers/placedWorld";
import { changesWithout } from "../connection/contractChanges";
import { PlacedTasks } from "../helper/placedTasks";
import { crewmatePlacedDir } from "../paths";
import { PlacedLedger } from "./placedLedger";
import { PlacedRequests } from "./placedRequests";

/** A computer built before stays were numbered (`stay-numbers.md`). */
const OLDER = { changes: changesWithout("stay-numbers") ?? [] };

/**
 * A task whose home keeps a place in its events from an earlier conversation
 * (INF-14979): the home took INF-12258's conversation on a computer that runs
 * work as already heard, since it read the place 98,371 another computer's
 * conversation had reached, while the new one counted from 1. Real home,
 * computer, connection and Pi over the stub model (`placedWorld.ts`).
 *
 * The computer here is built before stays were numbered, which keeps this
 * check of the home's place (docs/helper.md, "A task's stay"); one that
 * numbers stays never sends an earlier conversation's count, which
 * `placedStays.test.ts` replays against the number.
 */

// Integration budget (docs/test-cohorts.md): two computers, a move with real
// git on both, and a restart of either.
vi.setConfig({ testTimeout: 15_000 });

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// The spy on every home's events handler is restored after its test.
placedWorldHooks({ now: () => Date.now(), reset: () => vi.restoreAllMocks() });

/** INF-12258's place at the home, kept from the conversation it had before a home move. */
const EARLIER = 98_371;

/** What the home kept of the task's events from an earlier conversation. */
async function keepEarlierPlace(home: PlacedHome, taskId: string): Promise<void> {
  await new PlacedLedger(crewmatePlacedDir(home.paths, taskId)).keepPlace(EARLIER, EARLIER);
}

/** Each place the home set aside for the task, read from the folder it left. */
function placesSetAside(home: PlacedHome, taskId: string) {
  const dir = crewmatePlacedDir(home.paths, taskId);
  const parent = dirname(dir);
  if (!existsSync(parent)) return [];
  return readdirSync(parent)
    .filter((name) => name.startsWith("placed-before-"))
    .map((name) => new PlacedLedger(join(parent, name)).place());
}

/**
 * A home built before this fix took a batch wholly at or below its place as
 * already heard and answered with that place (INF-14979, cause 3), which the
 * computer took as kept and let go of.
 */
function answerAsEarlierHome(home: PlacedHome) {
  const answer = home.placed.answer.bind(home.placed);
  return vi
    .spyOn(home.placed, "answer")
    .mockImplementation(((device, channel, request) =>
      channel === "inf:work:events"
        ? Promise.resolve({ through: EARLIER, kept: EARLIER })
        : answer(device, channel, request)) as typeof home.placed.answer);
}

describe("a task whose home keeps a place from an earlier conversation (INF-14979)", () => {
  it("hears every event of a turn there, its tool call included, though the home's place is higher", async () => {
    const homeLines: string[] = [];
    const at = await world(undefined, { ...OLDER, homeLog: (line) => homeLines.push(line) });
    const home = at.home();
    await keepEarlierPlace(home, "t-placed");
    model([
      { tools: [{ name: "note_progress", args: { text: "Reading the footer." } }] },
      { text: "Made the footer blue." },
    ]);
    await at.start("t-placed");
    await expect.poll(() => home.tasks.get("t-placed")?.outcome).toBe("Made the footer blue.");
    expect(
      home.events.some((event) => event.type === "tool_start" && event.taskId === "t-placed"),
    ).toBe(true);
    // The home's place is that computer's count now, which it lets go of once the home's answer arrives.
    const kept = () => ({
      home: placeAtHome(home, "t-placed").kept,
      there: new PlacedTasks(at.dataDir).state("t-placed").kept,
    });
    await expect.poll(() => kept().home === kept().there).toBe(true);
    expect(kept().home).toBeLessThan(EARLIER);
    // The home's log names the place it set aside and the count it took up (INF-14979).
    expect(homeLines).toContainEqual(
      expect.stringMatching(
        /^t-placed's place here, 98371, was an earlier conversation's: Mac mini has counted \d+ of the one it holds, so this Mac takes its events after 0$/,
      ),
    );
  });

  it("hears the turn of a task moved there from this computer, whose home kept a place from an earlier conversation", async () => {
    const project = await gitProject();
    const at = await world(() => project.forge(Buffer.from("")), {
      ...OLDER,
      runsHere: true,
      signedInTo: [computerAccount("acct_placed_there", PROVIDER)],
      served: [{ accountId: "acct_placed_there", models: [{ provider: PROVIDER, id: MODEL }] }],
    });
    const home = at.home();
    const { repo } = await adoptHere(home.repos, project.home);
    model([{ text: "Started on the footer here." }, { text: "Made the footer blue there." }]);
    await at.start("t-moved", "Make the footer blue.", repo.id, "here");
    await expect.poll(() => home.tasks.get("t-moved")?.activity).toBe("idle");
    // What a home move's hand-over leaves for a task that ran on the arriving computer (INF-12258).
    await keepEarlierPlace(home, "t-moved");

    expect(
      await home.supervisor.moves.requestComputerMove("t-moved", at.deviceId, "captain"),
    ).toMatchObject({ ok: true });
    await expect.poll(() => home.tasks.get("t-moved")?.shape?.computer_move).toBeUndefined();
    expect(home.tasks.get("t-moved")?.deviceId).toBe(at.deviceId);
    // Set aside once the move's commit began the next stay, before the conversation there sends anything.
    expect(placesSetAside(home, "t-moved")).toEqual([{ kept: EARLIER, ended: EARLIER }]);
    await home.supervisor.steer.steerCrewmate("t-moved", "Make the footer blue there.");
    await expect.poll(() => home.tasks.get("t-moved")?.outcome).toBe("Made the footer blue there.");
    expect(placeAtHome(home, "t-moved").kept).toBeLessThan(EARLIER);
    expect(home.tasks.get("t-moved")?.deviceId).not.toBe(RUNS_ON_THIS_MAC);
  });

  it("keeps its place when an answer from that computer is older than events it took since (INF-14979)", async () => {
    const at = await world(undefined, OLDER);
    const home = at.home();
    model([{ text: "Made the footer blue." }, { text: "Made the header blue." }]);
    await at.start("t-placed");
    await expect.poll(() => home.tasks.get("t-placed")?.outcome).toBe("Made the footer blue.");
    const older = await home.devices.ask(at.deviceId, "inf:session:roster", []);
    await home.supervisor.steer.steerCrewmate("t-placed", "Make the header blue.");
    await expect.poll(() => home.tasks.get("t-placed")?.outcome).toBe("Made the header blue.");
    const place = await savedPlaceAtHome(home, at.deviceId, "t-placed");
    // The roster read before that turn's events arrives only after them.
    const ask = home.devices.ask.bind(home.devices);
    vi.spyOn(home.devices, "ask").mockImplementation(async (device, channel, args) =>
      channel === "inf:session:roster" ? older : ask(device, channel, args),
    );
    await home.placed.confirm("t-placed");
    expect(placesSetAside(home, "t-placed")).toEqual([]);
    expect(placeAtHome(home, "t-placed")).toEqual(place);
  });

  /**
   * A turn there that calls a tool and then waits at the model until
   * `answered` is opened, while its first events wait on their way to the
   * home: the home takes them once `delivered` is opened, or refuses them
   * when `refused` is, as it does when it quits before taking them.
   */
  function firstEventsOnTheirWay(home: PlacedHome) {
    const atModel = gate();
    const reply = gate();
    model((_request, index) => {
      // A tool that asks nothing of the home, so its events need not reach it first.
      if (index === 0)
        return {
          tools: [
            { name: "bash", args: { command: "echo footer", description: "Read the footer" } },
          ],
        };
      if (index !== 1) return { text: "Done." };
      atModel.open();
      return { text: "Made the footer blue.", held: reply.held };
    });
    const sent = gate();
    const delivered = gate();
    let refuse = false;
    let first = true;
    const answer = home.placed.answer.bind(home.placed);
    vi.spyOn(home.placed, "answer").mockImplementation(((device, channel, request) => {
      if (channel !== "inf:work:events" || !first) return answer(device, channel, request);
      first = false;
      sent.open();
      return delivered.held.then(() => {
        if (refuse) throw new Error("This Mac is quitting.");
        return answer(device, channel, request);
      });
    }) as typeof home.placed.answer);
    return {
      // The tool's events are counted there by the time it asks the model again.
      counted: Promise.all([sent.held, atModel.held]),
      delivered: delivered.open,
      refused: () => {
        refuse = true;
        delivered.open();
      },
      answered: reply.open,
    };
  }

  it("takes events that were on their way when it took up that computer's count from its roster (spec check)", async () => {
    const at = await world(undefined, OLDER);
    const home = at.home();
    await keepEarlierPlace(home, "t-placed");
    const turn = firstEventsOnTheirWay(home);
    await at.start("t-placed");
    await turn.counted;
    // The quiet watchdog's roster read finds the place an earlier conversation's.
    await home.placed.confirm("t-placed");
    expect(placesSetAside(home, "t-placed")).toEqual([{ kept: EARLIER, ended: EARLIER }]);
    turn.delivered();
    turn.answered();
    await expect.poll(() => home.tasks.get("t-placed")?.outcome).toBe("Made the footer blue.");
    expect(
      home.events.some((event) => event.type === "tool_start" && event.taskId === "t-placed"),
    ).toBe(true);
  });

  it("takes every event of that computer's count after a restart, its place taken up from that count before it (spec check)", async () => {
    const at = await world(undefined, OLDER);
    const earlierRun = at.home();
    await keepEarlierPlace(earlierRun, "t-placed");
    const turn = firstEventsOnTheirWay(earlierRun);
    await at.start("t-placed");
    await turn.counted;
    await earlierRun.placed.confirm("t-placed");
    turn.refused();
    await at.restartHome();
    const home = at.home();
    // That computer sends again from its first event, which this run takes.
    await expect
      .poll(() =>
        home.events.some((event) => event.type === "tool_start" && event.taskId === "t-placed"),
      )
      .toBe(true);
    turn.answered();
    await expect.poll(() => home.tasks.get("t-placed")?.outcome).toBe("Made the footer blue.");
    expect(placesSetAside(home, "t-placed")).toEqual([{ kept: EARLIER, ended: EARLIER }]);
  });

  it("hears a turn there whose first events are on hand when a roster read finds the place an earlier conversation's", async () => {
    const at = await world(undefined, OLDER);
    const home = at.home();
    await keepEarlierPlace(home, "t-placed");
    model([{ text: "Made the footer blue." }]);
    // The first batch waits here, at the home, before it is taken.
    const onHand = gate();
    const taken = gate();
    const requests = PlacedRequests.prototype as unknown as {
      events: (...args: unknown[]) => Promise<unknown>;
    };
    const events = requests.events;
    let first = true;
    vi.spyOn(requests, "events").mockImplementation(async function (this: unknown, ...args) {
      if (first) {
        first = false;
        onHand.open();
        await taken.held;
      }
      return events.apply(this, args);
    });
    await at.start("t-placed");
    await onHand.held;
    const there = () => new PlacedTasks(at.dataDir).state("t-placed");
    // Its turn ended there, with the rest of its events still counted there only.
    await expect
      .poll(() => ({ started: there().turn, running: there().running }))
      .toEqual({ started: 1, running: undefined });
    await home.placed.confirm("t-placed");
    taken.open();
    await expect.poll(() => home.tasks.get("t-placed")?.outcome).toBe("Made the footer blue.");
    // Heard whole: never ended here as a turn whose end did not arrive.
    expect(
      home.events.filter((event) => event.type === "turn_failed" && event.taskId === "t-placed"),
    ).toEqual([]);
    expect(placesSetAside(home, "t-placed")).toEqual([{ kept: EARLIER, ended: EARLIER }]);
  });

  /**
   * INF-12258 as the home found it: its turn there ended, that computer let
   * go of every event, and the home, which took them as already heard, still
   * shows the turn running with words waiting for its end.
   */
  async function stuckBehindEarlierPlace() {
    const computerLines: string[] = [];
    const at = await world(undefined, {
      ...OLDER,
      computerLog: (line) => computerLines.push(line),
    });
    const earlierHome = at.home();
    await keepEarlierPlace(earlierHome, "t-stuck");
    const skipped = answerAsEarlierHome(earlierHome);
    model([{ text: "Addressed the review." }, { text: "Made the header blue too." }]);
    await at.start("t-stuck");
    const there = () => new PlacedTasks(at.dataDir).state("t-stuck");
    // Its turn ended there, and that computer let go of every event it counted.
    await expect
      .poll(() => {
        const state = there();
        return { started: state.turn, running: state.running, letGo: state.kept === state.seq };
      })
      .toEqual({ started: 1, running: undefined, letGo: true });
    expect(earlierHome.tasks.get("t-stuck")?.activity).toBe("running");
    // That computer's log says, once, that the home answered past its count (INF-14979).
    expect(computerLines.filter((line) => line.startsWith("the home says"))).toEqual([
      expect.stringMatching(
        /^the home says it has t-stuck's events through 98371, past the \d+ counted here$/,
      ),
    ]);
    await earlierHome.supervisor.steer.steerCrewmate("t-stuck", "Make the header blue too.");
    return { at, skipped, counted: there().seq };
  }

  /**
   * The earlier place is set aside, not lost, and the home's place is that
   * computer's count past `counted`, kept once the turn's last batch is taken.
   */
  async function expectCountTakenUp(home: PlacedHome, counted: number): Promise<void> {
    expect(placesSetAside(home, "t-stuck")).toEqual([{ kept: EARLIER, ended: EARLIER }]);
    await expect.poll(() => placeAtHome(home, "t-stuck").kept).toBeGreaterThan(counted);
    expect(placeAtHome(home, "t-stuck").kept).toBeLessThan(EARLIER);
  }

  // INF-18729: the place is saved off the main thread. Until it is in the file, a restart
  // knows it was taken up from that computer's count by the `counted` file alone
  // (docs/helper.md, "A place of one conversation"): with neither, it would wait for
  // events that computer let go of.
  it("keeps a place known as taken up from that computer's count until the place itself is in its file", async () => {
    const { at, skipped, counted } = await stuckBehindEarlierPlace();
    const home = at.home();
    skipped.mockRestore();
    const known = () => ({
      counted: new PlacedLedger(crewmatePlacedDir(home.paths, "t-stuck")).counted(),
      place: placeAtHome(home, "t-stuck"),
    });
    const disk = holdingPlaces();
    const confirmed = home.placed.confirm("t-stuck");
    await expect.poll(known).toEqual({ counted: true, place: { kept: 0, ended: 0 } });
    // The turn there goes on: its next event arrives while the disk holds the place.
    const taken = home.placed.answer(at.deviceId, "inf:work:events", {
      task: "t-stuck",
      events: [{ seq: counted + 1, at: Date.now(), event: { type: "background_work_changed" } }],
    });
    // Time for the home to take it, were it not waiting for the place.
    for (let turn = 0; turn < 50; turn++) await new Promise((resolve) => setImmediate(resolve));
    expect(known().counted).toBe(true);
    disk.open();
    expect(await taken).toEqual({ through: counted + 1, kept: counted });
    expect(known()).toEqual({ counted: false, place: { kept: counted, ended: counted } });
    await confirmed;
  });

  it("gets a task going whose turn there an earlier home took as heard, once the home restarts with this fix, with no hand edit (INF-12258)", async () => {
    const { at, counted } = await stuckBehindEarlierPlace();
    await at.restartHome();
    const home = at.home();
    // The words that waited go again at the restart, and this time their turn is heard.
    await expect.poll(() => home.tasks.get("t-stuck")?.outcome).toBe("Made the header blue too.");
    await expectCountTakenUp(home, counted);
  });

  it("ends a turn there an earlier home took as heard once that computer is back, and the next words start a turn (INF-12258)", async () => {
    const { at, skipped, counted } = await stuckBehindEarlierPlace();
    const home = at.home();
    skipped.mockRestore();
    await at.stopComputer();
    await at.restartComputer();
    // Its end never arrived: it ends here as a turn whose words go again (INF-2332).
    await expect.poll(() => home.tasks.get("t-stuck")?.activity).toBe("idle");
    await home.supervisor.steer.steerCrewmate("t-stuck", "Make the header blue too.");
    await expect.poll(() => home.tasks.get("t-stuck")?.outcome).toBe("Made the header blue too.");
    await expectCountTakenUp(home, counted);
  });
});
