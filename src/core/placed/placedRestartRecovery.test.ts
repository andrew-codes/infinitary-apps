import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { QuotaSnapshotView } from "@shared/quota";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  codexThere,
  rerouted,
  SOL,
  STARTER,
  starterLeft,
} from "../../../tests/helpers/placedCodex";
import type { PlacedHome } from "../../../tests/helpers/placedHome";
import { row, snapshot } from "../../../tests/helpers/placedWorkRecord";
import {
  adoptHere,
  api,
  commit,
  gate,
  gitProject,
  MODEL,
  model,
  OTHER_MODEL,
  PROVIDER,
  placedWorldHooks,
  type Step,
  said,
  world,
} from "../../../tests/helpers/placedWorld";
import { DeviceOutOfReachError } from "../connection/connection";
import { CONTRACT_CHANGES } from "../connection/contractChanges";
import { backlogLeftLine } from "../orchestrator/hostOps";
import { restartStanding, rowsWithStanding } from "../orchestrator/restartStanding";
import { Reviews } from "../orchestrator/reviews";
import { renderWake } from "../orchestrator/wakes";
import { crewmatePlacedDir } from "../paths";
import { AppendLog } from "../storage/appendLog";
import { PlacedLedger } from "./placedLedger";

// Captain's lost-turn regression: after a work computer quits mid-turn,
// steers, interrupts and a backlog restart must reach its crewmate again.
// Real supervisor, database, persisted event ledger, paired connection and Pi;
// only the model endpoint stands in. The report and tool-result boundary are
// the real protocol readings that the incident's simpler restart test omitted.
// Integration: real git and loopback transport. The reproduction took 1.2 s;
// use the placed world's 10 s budget for the complete two-computer recovery.
vi.setConfig({ testTimeout: 10_000 });
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);
placedWorldHooks({ now: Date.now, reset: () => {} });

describe("recovery after a work computer quits mid-turn", () => {
  it.each(["steer", "interrupt", "backlog restart"] as const)(
    "releases a report-only restored turn before a subsequent %s",
    async (action) => {
      const at = await world();
      const held = gate();
      const resumed = gate();
      const taskId = "t-recovery";
      const reported = "The footer checks passed.";
      const requests = api.requests.length;
      const steps: Step[] = [
        { tools: [{ name: "report", args: { text: reported } }] },
        { held: held.held, text: "Never finished." },
        { held: resumed.held, text: "The footer is fixed." },
        { text: "The header is fixed." },
      ];
      model(steps);
      try {
        await at.start(taskId);
        // The tool result ended one model message, not the whole prompt.
        // Its kept checkpoint no longer contains that prompt's start event.
        await expect.poll(() => api.requests.length).toBe(requests + 2);
        const ledger = new PlacedLedger(crewmatePlacedDir(at.home().paths, taskId));
        const endedBefore = ledger.place().ended;
        // The work computer asks the model again without waiting for the home
        // to take in that message's end, so the home keeps its place after.
        await expect.poll(() => ledger.place().kept).toBeGreaterThan(endedBefore);
        expect((await ledger.lines()).some((line) => line.report?.text === reported)).toBe(true);
        await at.home().drop();
        await at.stopComputer();
        // Both sides return only after the worker has written its interrupted
        // end: the roster has no running turn whose start could be adopted.
        await at.restartHome();
        await at.restartComputer();
        await at.inReach(taskId);
        const home = at.home();
        const caughtUp = new PlacedLedger(crewmatePlacedDir(home.paths, taskId));
        await expect.poll(() => caughtUp.place().ended).toBeGreaterThan(endedBefore);
        // Ending the interrupted restored turn releases its original brief.
        // The real inbox starts that undelivered work again, rather than
        // steering words forever into a turn that no longer exists.
        await expect.poll(() => api.requests.length).toBe(requests + 3);
        expect(said(api.requests.at(-1))).toContain("Fix the footer.");

        if (action === "interrupt") {
          await home.supervisor.sessions.interruptCrewmate(taskId, "interrupt");
          await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
        } else if (action === "backlog restart") {
          const result = home.supervisor.hostOps.moveToBacklog(taskId, {
            actor: "captain",
            via: "task-card",
            decision: null,
          });
          expect(result.ok).toBe(true);
          await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
          await home.supervisor.starts.startQueuedNow(taskId);
        }
        if (action !== "backlog restart")
          await home.supervisor.steer.steerCrewmate(taskId, "Fix the header too.", "captain");
        resumed.open();
        await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("The header is fixed.");
        if (action !== "backlog restart")
          expect(said(api.requests.at(-1))).toContain("Fix the header too.");
        else expect(said(api.requests.at(-1))).toContain(backlogLeftLine("firstmate"));
        expect(api.requests.length - requests).toBe(steps.length);
        expect(home.inbox.allFor(taskId)).toEqual([]);
        console.info(
          "Recovery exchange",
          JSON.stringify({
            action,
            checkpoint: caughtUp.place(),
            requestCount: api.requests.length - requests,
            received: api.requests.at(-1)?.body.messages?.at(-1),
            activity: home.tasks.get(taskId)?.activity,
            outcome: home.tasks.get(taskId)?.outcome,
            waiting: home.inbox.allFor(taskId),
          }),
        );
      } finally {
        held.open();
        resumed.open();
      }
    },
  );
});

// A model that left every level (docs/helper.md, "A model that left every
// level"): the conversation a computer's restart opens again opens on the
// model the task routed to, and the move is recorded only once that
// computer answers it open on that model; a wait opens nothing there.
describe("reopening after a work computer restarts, when the task's model left every level", () => {
  it("records the move only once that computer answers the conversation open on the new model", async () => {
    const at = await world();
    const taskId = "t-rerouted";
    model([{ text: "Started on it." }, { text: "On the other model." }]);
    await at.start(taskId);
    const home = at.home();
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    const commit = vi.fn(async () => "committed" as const);
    const asked = vi.spyOn(home.supervisor, "reopenModel").mockResolvedValue({
      model: { provider: PROVIDER, id: OTHER_MODEL },
      thinking: { level: "off" },
      commit,
      passOver: vi.fn(),
    });

    await at.restartComputer();
    await at.inReach(taskId);
    await expect.poll(() => commit.mock.calls.length).toBe(1);
    // A conversation opened anew, not one reattached to.
    expect(asked).toHaveBeenCalledWith(taskId, expect.any(String), false);
    const requests = api.requests.length;
    await home.supervisor.steer.steerCrewmate(taskId, "Carry on.", "captain");
    await expect.poll(() => api.requests.length).toBeGreaterThan(requests);
    expect(api.requests.at(-1)?.body.model).toBe(OTHER_MODEL);
  });

  // INF-5438 round 11 finding 4: the reopen after that computer restarts asks
  // it to say when an open left nothing new there; a routed pick it could not
  // open there is passed over - never committed - before the session is let
  // go, so the task's next open routes among the rest.
  it("passes a routed pick over when that computer answers its reopen opened nothing", async () => {
    const at = await world();
    const taskId = "t-not-opened";
    model([{ text: "Started on it." }]);
    await at.start(taskId);
    const home = at.home();
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    const commit = vi.fn(async () => "committed" as const);
    const passOver = vi.fn();
    vi.spyOn(home.supervisor, "reopenModel").mockResolvedValue({
      model: { provider: PROVIDER, id: OTHER_MODEL },
      thinking: { level: "off" },
      commit,
      passOver,
    });
    const letGo = vi.spyOn(home.supervisor, "placedLetGo");
    at.refuseOpens(true);

    await at.restartComputer();
    await at.inReach(taskId);
    await expect.poll(() => passOver.mock.calls.length).toBe(1);
    await expect.poll(() => letGo.mock.calls.length).toBeGreaterThan(0);
    expect(commit).not.toHaveBeenCalled();
    expect(at.bound.at(-1)?.provider).toBe(PROVIDER);
  });

  // INF-5438 round 12 finding 4: a notOpened answer that arrives after this
  // Mac let the session go changes nothing in the next selection.
  it("passes nothing over for a reopen's notOpened answer that arrives after its session went", async () => {
    const at = await world();
    const taskId = "t-late-not-opened";
    model([{ text: "Started on it." }]);
    await at.start(taskId);
    const home = at.home();
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    const passOver = vi.fn();
    vi.spyOn(home.supervisor, "reopenModel").mockResolvedValue({
      model: { provider: PROVIDER, id: OTHER_MODEL },
      thinking: { level: "off" },
      commit: vi.fn(async () => "committed" as const),
      passOver,
    });
    const ask = home.devices.ask.bind(home.devices);
    const answered = vi.fn();
    vi.spyOn(home.devices, "ask").mockImplementation(async (device, channel, args) => {
      const answer = await ask(device, channel, args);
      if (
        channel === "inf:session:open" &&
        (args as [{ spec: { reattach?: boolean } }])[0].spec.reattach !== true
      ) {
        home.supervisor.placedLetGo(taskId);
        answered();
      }
      return answer;
    });
    at.refuseOpens(true);

    await at.restartComputer();
    await at.inReach(taskId);
    await expect.poll(() => answered.mock.calls.length).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(passOver).not.toHaveBeenCalled();
  });

  // INF-5438 round 11 finding 1: a context restart asks that computer for a
  // fresh conversation, and it replaces the idle one it holds - opened with
  // the same model and contract - instead of answering it.
  it("opens a context restart's new conversation there in place of the one it holds", async () => {
    const at = await world();
    const taskId = "t-fresh";
    model([{ text: "Started on it." }, { text: "In the new conversation." }]);
    await at.start(taskId);
    const home = at.home();
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    const from = home.tasks.get(taskId)?.sessionFile as string;
    home.supervisor.placedLetGo(taskId);

    await home.supervisor.sessions.resumeTask(taskId, "lane-resume", undefined, {
      from,
      changed: "context",
    });
    const now = home.tasks.get(taskId)?.sessionFile;
    expect(now).toBeTruthy();
    expect(now).not.toBe(from);
  });

  // INF-5438 round 11 finding 2: an older computer, which does not know a
  // fresh open, answers a context restart with the conversation it still
  // holds; the home confirms the conversation is another before any branch
  // accepts it, so that one takes no words and the restart stays on its lane.
  it("takes no words from a context restart an older computer answers on the conversation it replaces", async () => {
    const older = CONTRACT_CHANGES.names.filter((name) => name !== "fresh-open");
    const at = await world(undefined, { changes: older });
    const taskId = "t-fresh-older";
    model([{ text: "Started on it." }]);
    await at.start(taskId);
    const home = at.home();
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    const from = home.tasks.get(taskId)?.sessionFile;
    expect(from).toBeTruthy();
    home.supervisor.placedLetGo(taskId);
    const requests = api.requests.length;

    await expect(
      home.supervisor.sessions.resumeTask(taskId, "lane-resume", undefined, {
        from: from as string,
        changed: "context",
      }),
    ).rejects.toThrow("opened on another model or conversation");
    expect(api.requests.length).toBe(requests);
    // The restart is still on its lane, so the next open starts fresh.
    expect(
      home.inbox.allFor(taskId).some((row) => row.facts?.kind === "conversation-restart"),
    ).toBe(true);
    // A rerouted one is confirmed the same way, before its move commits.
    const commit = vi.fn(async () => "committed" as const);
    vi.spyOn(home.supervisor.moves, "routeAgainIfLeft").mockResolvedValueOnce({
      model: { provider: PROVIDER, id: MODEL },
      thinkingLevel: "low",
      providerName: "Stub",
      commit,
      passOver: vi.fn(),
    });
    await expect(
      home.supervisor.sessions.resumeTask(taskId, "lane-resume", undefined, {
        from: from as string,
        changed: "context",
      }),
    ).rejects.toThrow("opened on another model or conversation");
    expect(commit).not.toHaveBeenCalled();
    expect(api.requests.length).toBe(requests);
  });

  // INF-5438 round 7 finding 12: the real router, the home's read of that
  // computer's subscriptions and the computer's own sign-ins, joined. The
  // task's model leaves every level while it idles; after that computer
  // restarts, the next words reach the model a level holds, on an account
  // there that serves it, and the move records that account.
  it("sends the next words to the model a level holds, on an account there that serves it", async () => {
    const at = await codexThere();
    const taskId = "t-left";
    model([{ text: "Started on it." }, { text: "On GPT-6 Sol." }]);
    await at.start(taskId);
    const home = at.home();
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    expect(api.requests.at(-1)?.body.model).toBe(STARTER.id);
    expect(at.bound.map((binding) => binding.accountId)).toEqual(["acct_codex_other"]);
    starterLeft(home);

    await at.restartComputer();
    await at.inReach(taskId);
    await expect.poll(() => home.decisions.latestRouting(taskId)?.model).toBe(SOL.id);
    await home.supervisor.steer.steerCrewmate(taskId, "Carry on.", "captain");
    await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("On GPT-6 Sol.");
    expect(api.requests.at(-1)?.body.model).toBe(SOL.id);
    expect(said(api.requests.at(-1))).toContain("Carry on.");
    expect(at.bound.map((binding) => binding.accountId)).toEqual([
      "acct_codex_other",
      "acct_codex_sol",
    ]);
    const routed = home.decisions.latestRouting(taskId);
    expect(routed).toMatchObject({ provider: SOL.provider, model: SOL.id });
    expect(routed && home.decisions.routingFacts(routed.id)).toMatchObject({
      accountId: "acct_codex_sol",
    });
    expect(rerouted(home, taskId)).toHaveLength(1);
  });

  // INF-5438 round 11 finding 5, joined: that computer reads the starter's
  // account as spent and has no reading yet for the account bound to serve
  // GPT-6 Sol. The real router ranks GPT-6 Sol on its bound account alone, so
  // its allowance stays unknown and the next words reach it, never dropped on
  // the spent sibling's reading.
  it("sends the next words to a model whose bound account there has no reading while a sibling's is spent", async () => {
    let reading: QuotaSnapshotView | null = null;
    const at = await codexThere(undefined, () => reading);
    const taskId = "t-unread";
    model([{ text: "Started on it." }, { text: "On GPT-6 Sol." }]);
    await at.start(taskId);
    const home = at.home();
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    expect(api.requests.at(-1)?.body.model).toBe(STARTER.id);
    starterLeft(home);
    // Only the starter's account has a reading there, and it is spent.
    reading = snapshot(Date.now(), [row("codex", "acct_codex_other", 0)]);

    await at.restartComputer();
    await at.inReach(taskId);
    await home.supervisor.steer.steerCrewmate(taskId, "Carry on.", "captain");
    await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("On GPT-6 Sol.");
    expect(api.requests.at(-1)?.body.model).toBe(SOL.id);
    expect(said(api.requests.at(-1))).toContain("Carry on.");
    const routed = home.decisions.latestRouting(taskId);
    expect(routed).toMatchObject({ provider: SOL.provider, model: SOL.id });
    expect(routed && home.decisions.routingFacts(routed.id)).toMatchObject({
      accountId: "acct_codex_sol",
    });
    expect(rerouted(home, taskId)).toHaveLength(1);
  });

  // INF-5438 round 12 findings 2 and 5, joined: a turn there ends at the
  // context limit and the restart's fresh open there fails on the model it
  // keeps. The failure is said once; after this Mac restarts, a lane sweep
  // that meets the same failure gives the restart back with its attempt
  // unspent; the next sweep opens a new conversation and delivers it once.
  it("keeps a context-limit restart whose fresh open there fails, and opens it fresh on a later sweep", async () => {
    const at = await world();
    const taskId = "t-fresh-fails";
    model([
      { text: "Started on it." },
      { refuse: "prompt is too long: 250000 tokens > 200000 maximum" },
      { text: "In the new conversation." },
    ]);
    await at.start(taskId);
    let home = at.home();
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    const from = home.tasks.get(taskId)?.sessionFile;
    let failing = true;
    let refused = 0;
    const failFresh = (target: PlacedHome) => {
      const ask = target.devices.ask.bind(target.devices);
      vi.spyOn(target.devices, "ask").mockImplementation(async (device, channel, args) => {
        const [open] = args as [{ spec?: { fresh?: boolean; notOpened?: boolean } }];
        if (channel === "inf:session:open" && open.spec?.fresh === true && failing) {
          expect(open.spec.notOpened).toBe(true);
          refused += 1;
          return { notOpened: "This model is not served here right now." };
        }
        return ask(device, channel, args);
      });
    };
    failFresh(home);
    await home.supervisor.steer.steerCrewmate(taskId, "Read the next part.", "captain");
    await expect.poll(() => refused).toBeGreaterThanOrEqual(1);
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    const couldNotOpen = () =>
      home.tasks
        .timeline(taskId)
        .filter((entry) => entry.text?.includes("could not open") === true);
    await expect.poll(() => couldNotOpen().length).toBe(1);
    const restart = () =>
      home.inbox.allFor(taskId).filter((row) => row.facts?.kind === "conversation-restart");
    expect(restart()).toHaveLength(1);

    await at.restartHome();
    home = at.home();
    failFresh(home);
    await at.inReach(taskId);
    const requests = api.requests.length;
    const before = refused;
    await home.supervisor.watch.sweepTaskLane(taskId, Date.now());
    expect(refused).toBeGreaterThan(before);
    expect(restart()).toMatchObject([{ deliveredAt: null, attempts: 0 }]);
    expect(api.requests.length).toBe(requests);

    const [saved] = restart();
    if (!saved) throw new Error("The restart is not on the lane.");
    const claimed: number[] = [];
    const handled: number[] = [];
    const markDelivered = home.inbox.markDelivered.bind(home.inbox);
    vi.spyOn(home.inbox, "markDelivered").mockImplementation((ids) => {
      claimed.push(...ids);
      markDelivered(ids);
    });
    const ack = home.inbox.ack.bind(home.inbox);
    vi.spyOn(home.inbox, "ack").mockImplementation((ids) => {
      handled.push(...ids);
      ack(ids);
    });

    failing = false;
    await home.supervisor.watch.sweepTaskLane(taskId, Date.now());
    await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("In the new conversation.");
    await expect.poll(() => handled.filter((id) => id === saved.id)).toHaveLength(1);
    expect(claimed.filter((id) => id === saved.id)).toHaveLength(1);
    expect(home.inbox.get(saved.id)).toBeUndefined();
    const sent = api.requests.slice(requests);
    expect(sent).toHaveLength(1);
    // The new conversation carries the saved restart guidance exactly once,
    // with the task's Already allowed list and policies as they stand (#1523).
    const [served] = rowsWithStanding([saved], restartStanding(home.tasks, home.tasks.get(taskId)));
    if (!served) throw new Error("The restart has no served form.");
    const guidance = JSON.stringify(renderWake(served)).slice(1, -1);
    expect(guidance.length).toBeGreaterThan(0);
    expect(said(sent[0]).split(guidance)).toHaveLength(2);
    // A new conversation: the filled one's words are not carried.
    expect(said(sent[0])).not.toContain("Started on it.");
    expect(home.tasks.get(taskId)?.sessionFile).not.toBe(from);
    expect(couldNotOpen()).toHaveLength(1);
  });

  /** Two quiet tasks there, each one's first ledger read after a home restart held until its gate opens. */
  async function heldReads() {
    const at = await world();
    const [task, other] = ["t-ledger-first", "t-ledger-later"];
    model([
      { text: "Started on it." },
      { text: "Started on the other." },
      { text: "Read the next part." },
      { text: "Read the other part." },
    ]);
    for (const id of [task, other]) {
      await at.start(id);
      await expect.poll(() => at.home().tasks.get(id)?.activity).toBe("idle");
    }
    const disks = { [task]: gate(), [other]: gate() };
    const asked = new Set<string>();
    const { outlines } = AppendLog.prototype;
    const reads = vi.spyOn(AppendLog.prototype, "outlines").mockImplementation(async function (
      this: AppendLog,
      ...how
    ) {
      const id = [task, other].find((each) => this.file.includes(each));
      if (id) {
        asked.add(id);
        await disks[id]?.held;
      }
      return outlines.apply(this, how);
    });
    onTestFinished(() => {
      for (const disk of Object.values(disks)) disk.open();
      reads.mockRestore();
    });
    const words = (id: string) => at.home().inbox.allFor(id);
    const outcome = (id: string) =>
      expect.poll(() => at.home().tasks.get(id)?.outcome, { timeout: 4_000 });
    return { at, task, other, disks, asked, words, outcome };
  }
  const unclaimed = [{ deliveredAt: null, attempts: 0 }];

  // The case above failed once the ledger's first read left the main thread: words
  // claimed for an open that waited for it hid from the next sweep
  // (docs/helper/kept-answers-off-the-main-thread.md, "Read on a thread").
  it("sends a quiet task's waiting words after a home restart once its own ledger is read, never before and never held by another task's", async () => {
    const { at, task, other, disks, asked, words, outcome } = await heldReads();
    await at.restartHome();
    const home = at.home();
    await expect.poll(() => asked.size).toBe(2);
    const requests = api.requests.length;
    // Counted, not awaited: a send or sweep that took the words for an open held here
    // answers only once that open ends.
    let answered = 0;
    const sending = [
      home.supervisor.steer.steerCrewmate(task, "Read the next part.", "captain"),
      home.supervisor.steer.steerCrewmate(other, "Read the other part.", "captain"),
      home.supervisor.watch.sweepTaskLane(task, Date.now()),
    ].map((each) => Promise.resolve(each).finally(() => answered++));
    await expect.poll(() => answered, { timeout: 2_000 }).toBe(sending.length);
    expect(words(task)).toMatchObject(unclaimed);
    expect(words(other)).toMatchObject(unclaimed);
    expect(api.requests).toHaveLength(requests);

    disks[task]?.open();
    await outcome(task).toBe("Read the next part.");
    expect(words(other)).toMatchObject(unclaimed);
    disks[other]?.open();
    await outcome(other).toBe("Read the other part.");
    await Promise.all(sending);
    expect(api.requests).toHaveLength(requests + 2);
  });

  // The same page's rule in the other order: a call that computer asks again loads the
  // task and reads its ledger before the roster that finds the task quiet.
  it("sends a quiet task's waiting words when its ledger was read before that computer's roster, never held by another task's", async () => {
    const { at, task, other, disks, asked, words, outcome } = await heldReads();
    const kept = { task, callId: "progress-kept", text: "Kept before the restart." };
    const answer = await at.home().placed.answer(at.deviceId, "inf:work:progress", kept);
    disks[task]?.open();
    await at.restartHome(undefined, async (home) => {
      await expect(home.placed.answer(at.deviceId, "inf:work:progress", kept)).resolves.toEqual(
        answer,
      );
      await home.supervisor.steer.steerCrewmate(task, "Read the next part.", "captain");
      await home.supervisor.steer.steerCrewmate(other, "Read the other part.", "captain");
      expect(words(task)).toMatchObject(unclaimed);
      expect([...asked]).toEqual([task]);
    });
    await outcome(task).toBe("Read the next part.");
    expect([...asked]).toEqual([task, other]);
    expect(words(other)).toMatchObject(unclaimed);
    disks[other]?.open();
    await outcome(other).toBe("Read the other part.");
  });

  // INF-5438 round 7 findings 6 and 12: this Mac reattaches to the live
  // conversation its computer holds on another model than its newest routing
  // names, so no open is confirmed; when that computer restarts, nothing
  // reopens on the model it held, and the next words open a conversation on
  // the model a level holds.
  it("reopens nothing on a model it adopted live once that computer restarts", async () => {
    const at = await codexThere();
    const taskId = "t-adopted";
    model([{ text: "Started on it." }, { text: "Still live." }, { text: "On GPT-6 Sol." }]);
    await at.start(taskId);
    await expect.poll(() => at.home().tasks.get(taskId)?.activity).toBe("idle");
    await at.restartHome();
    await at.inReach(taskId);
    const home = at.home();
    starterLeft(home);
    home.decisions.recordRouting({
      taskId,
      provider: SOL.provider,
      model: SOL.id,
      bucket: "medium",
      rule: "R1",
      served: "medium",
      reasons: ["routed again"],
      facts: { kind: "routing-candidates", candidates: [], accountId: "acct_codex_sol" },
    });
    await home.supervisor.steer.steerCrewmate(taskId, "Carry on.", "captain");
    await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("Still live.");
    expect(api.requests.at(-1)?.body.model).toBe(STARTER.id);

    await at.restartComputer();
    await at.inReach(taskId);
    const requests = api.requests.length;
    await home.supervisor.steer.steerCrewmate(taskId, "And the header.", "captain");
    await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("On GPT-6 Sol.");
    expect(api.requests.slice(requests).map((request) => request.body.model)).toEqual([SOL.id]);
  });

  // INF-5438 round 7 findings 2, 4, 5 and 12: GPT-6 Sol leaves its level
  // while that computer opens the conversation on it, and the starter is put
  // back. The open is refused: no move, routing row or note is written for
  // it, and the next words reach the starter, which a level holds again.
  it("writes nothing for an open refused because its model left the level meanwhile", async () => {
    const at = await codexThere();
    const taskId = "t-refused";
    model([{ text: "Started on it." }, { text: "Back on the starter." }]);
    await at.start(taskId);
    const home = at.home();
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    starterLeft(home);
    const rows = home.decisions.routing({ taskIds: [taskId] }).length;
    const opened: string[] = [];
    const ask = home.devices.ask.bind(home.devices);
    vi.spyOn(home.devices, "ask").mockImplementation(async (device, channel, args) => {
      const [open] = args as [{ spec?: { reattach?: boolean; model?: { id: string } } }];
      const answer = await ask(device, channel, args);
      if (channel === "inf:session:open" && open.spec?.reattach !== true && open.spec?.model) {
        opened.push(open.spec.model.id);
        if (open.spec.model.id === SOL.id) {
          const slots = home.slots;
          slots?.setSlotMembership(`${SOL.provider}/${SOL.id}`, "medium", false);
          slots?.setSlotMembership(`${STARTER.provider}/${STARTER.id}`, "medium", true);
        }
      }
      return answer;
    });

    await at.restartComputer();
    await at.inReach(taskId);
    await expect.poll(() => opened).toContain(SOL.id);
    const requests = api.requests.length;
    await home.supervisor.steer.steerCrewmate(taskId, "Carry on.", "captain");
    await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("Back on the starter.");
    expect(api.requests.slice(requests).map((request) => request.body.model)).toEqual([STARTER.id]);
    expect(rerouted(home, taskId)).toEqual([]);
    expect(home.decisions.routing({ taskIds: [taskId] }).slice(rows)).toEqual([]);
    expect(home.tasks.get(taskId)?.model ?? null).not.toBe(`${SOL.provider}/${SOL.id}`);
  });

  // INF-5438 round 8 findings 1 and 13: the real router routes a resumed
  // task off the starter after both computers restart; while the move to
  // GPT-6 Sol waits to commit, a second order arrives. Neither reaches any
  // model until the move commits, both then reach GPT-6 Sol, bound to the
  // account that serves it, and the move is recorded and said once.
  it("sends no order to a reopened conversation before its move commits", async () => {
    const at = await codexThere();
    const taskId = "t-before-commit";
    model([{ text: "Started on it." }, { text: "On GPT-6 Sol." }, { text: "Header done." }]);
    await at.start(taskId);
    await expect.poll(() => at.home().tasks.get(taskId)?.activity).toBe("idle");
    await at.stopComputer();
    await at.restartHome();
    await at.restartComputer();
    await at.inReach(taskId);
    const home = at.home();
    starterLeft(home);
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const committing = vi.fn();
    const moves = home.supervisor.moves;
    const route = moves.routeAgainIfLeft.bind(moves);
    vi.spyOn(moves, "routeAgainIfLeft").mockImplementation(async (...asked) => {
      const routed = await route(...asked);
      if (typeof routed !== "object") return routed;
      return {
        ...routed,
        commit: async (opened) => {
          committing();
          await gate;
          return routed.commit(opened);
        },
      };
    });
    const requests = api.requests.length;

    const first = home.supervisor.steer.steerCrewmate(taskId, "Carry on.", "captain");
    await expect.poll(() => committing.mock.calls.length).toBe(1);
    // Neither waits on the move: each order takes its place behind it.
    const second = home.supervisor.steer.steerCrewmate(taskId, "And the header.", "captain");
    const swept = home.supervisor.watch.sweepTaskLane(taskId, Date.now());
    try {
      await expect
        .poll(() =>
          home.inbox
            .allFor(taskId)
            .some((order) => order.text === "And the header." && order.deliveredAt === null),
        )
        .toBe(true);
      expect(api.requests.length).toBe(requests);
    } finally {
      release();
    }
    await Promise.all([first, second, swept]);
    await expect.poll(() => said(api.requests.at(-1))).toContain("And the header.");
    const sent = api.requests.slice(requests);
    expect(sent.map((request) => request.body.model)).toEqual(sent.map(() => SOL.id));
    expect(said(sent[0])).toContain("Carry on.");
    expect(at.bound.at(-1)?.accountId).toBe("acct_codex_sol");
    const routed = home.decisions.latestRouting(taskId);
    expect(routed && home.decisions.routingFacts(routed.id)).toMatchObject({
      accountId: "acct_codex_sol",
    });
    expect(rerouted(home, taskId)).toHaveLength(1);
  });

  // INF-5438 round 8 finding 5: a conversation that computer opened and this
  // Mac refused stays refused after this Mac restarts: the next open there
  // asks for a new conversation, never reattaching to the refused one, and
  // the next words reach the model a level holds.
  it("never reattaches to a refused conversation after this Mac restarts", async () => {
    const at = await codexThere();
    const taskId = "t-refused-restart";
    model([{ text: "Started on it." }, { text: "Back on the starter." }]);
    await at.start(taskId);
    const first = at.home();
    await expect.poll(() => first.tasks.get(taskId)?.activity).toBe("idle");
    starterLeft(first);
    const ask = first.devices.ask.bind(first.devices);
    let solOpened = false;
    vi.spyOn(first.devices, "ask").mockImplementation(async (device, channel, args) => {
      const [open] = args as [{ spec?: { reattach?: boolean; model?: { id: string } } }];
      const answer = await ask(device, channel, args);
      if (channel === "inf:session:open" && open.spec?.model?.id === SOL.id) {
        first.slots?.setSlotMembership(`${SOL.provider}/${SOL.id}`, "medium", false);
        first.slots?.setSlotMembership(`${STARTER.provider}/${STARTER.id}`, "medium", true);
        solOpened = true;
      }
      return answer;
    });
    // The check of the conversation opened on GPT-6 Sol refuses it: a
    // refusal after that open, not the mark set before it was asked.
    let refusedAfterOpen = 0;
    const refuseOpened = first.supervisor.moves.refuseOpened.bind(first.supervisor.moves);
    vi.spyOn(first.supervisor.moves, "refuseOpened").mockImplementation((task, machine) => {
      if (solOpened) refusedAfterOpen += 1;
      refuseOpened(task, machine);
    });
    await at.restartComputer();
    await at.inReach(taskId);
    await expect.poll(() => refusedAfterOpen).toBeGreaterThan(0);
    expect(first.supervisor.moves.refusedThere(taskId)).toBe(true);

    await at.restartHome();
    await at.inReach(taskId);
    const home = at.home();
    expect(home.supervisor.moves.refusedThere(taskId)).toBe(true);
    const opens: boolean[] = [];
    const again = home.devices.ask.bind(home.devices);
    vi.spyOn(home.devices, "ask").mockImplementation((device, channel, args) => {
      if (channel === "inf:session:open") {
        const [open] = args as [{ spec: { reattach?: boolean } }];
        opens.push(open.spec.reattach === true);
      }
      return again(device, channel, args);
    });
    const requests = api.requests.length;
    await home.supervisor.steer.steerCrewmate(taskId, "Carry on.", "captain");
    await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("Back on the starter.");
    expect(opens).not.toContain(true);
    expect(api.requests.slice(requests).map((request) => request.body.model)).toEqual([STARTER.id]);
    expect(home.supervisor.moves.refusedThere(taskId)).toBe(false);
  });

  // INF-5438 round 9 findings 1 and 9: this Mac quits while the move to
  // GPT-6 Sol waits to commit, after that computer opened the conversation.
  // The open was marked refused before it was asked, so the next open there
  // never reattaches to it unchecked: it opens anew, is accepted, and only
  // then takes words.
  it("never reattaches to a conversation opened before this Mac quit, until an open there is accepted", async () => {
    const at = await codexThere();
    const taskId = "t-quit-before-accept";
    model([{ text: "Started on it." }, { text: "On GPT-6 Sol." }]);
    await at.start(taskId);
    await expect.poll(() => at.home().tasks.get(taskId)?.activity).toBe("idle");
    await at.stopComputer();
    await at.restartHome();
    await at.restartComputer();
    await at.inReach(taskId);
    const first = at.home();
    starterLeft(first);
    const committing = vi.fn();
    const moves = first.supervisor.moves;
    const route = moves.routeAgainIfLeft.bind(moves);
    // The first move's check never finishes before this Mac quits.
    vi.spyOn(moves, "routeAgainIfLeft").mockImplementation(async (...asked) => {
      const routed = await route(...asked);
      if (typeof routed !== "object") return routed;
      return {
        ...routed,
        commit: async () => {
          committing();
          return new Promise<never>(() => {});
        },
      };
    });
    const requests = api.requests.length;
    void first.supervisor.steer.steerCrewmate(taskId, "Carry on.", "captain");
    await expect.poll(() => committing.mock.calls.length).toBe(1);
    expect(first.supervisor.moves.refusedThere(taskId)).toBe(true);

    // Every open the next start of this Mac asks there, from before it listens.
    const opens: boolean[] = [];
    let refusedAtStart: boolean | undefined;
    await at.restartHome(undefined, (next) => {
      refusedAtStart = next.supervisor.moves.refusedThere(taskId);
      const ask = next.devices.ask.bind(next.devices);
      vi.spyOn(next.devices, "ask").mockImplementation((device, channel, args) => {
        if (channel === "inf:session:open") {
          const [open] = args as [{ spec: { reattach?: boolean } }];
          opens.push(open.spec.reattach === true);
        }
        return ask(device, channel, args);
      });
    });
    expect(refusedAtStart).toBe(true);
    await at.inReach(taskId);
    const home = at.home();
    await home.supervisor.watch.sweepTaskLane(taskId, Date.now());
    await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("On GPT-6 Sol.");
    expect(opens.length).toBeGreaterThan(0);
    expect(opens).not.toContain(true);
    const sent = api.requests.slice(requests);
    expect(sent.map((request) => request.body.model)).toEqual([SOL.id]);
    expect(said(sent[0])).toContain("Carry on.");
    expect(home.supervisor.moves.refusedThere(taskId)).toBe(false);
  });

  // INF-5438 round 9 findings 4, 7 and 9: the move's check cannot read what
  // that computer serves now, because it goes out of reach as it is asked.
  // The conversation takes no words, the order goes back with no attempt
  // spent, and the next pass opens again and delivers it once.
  it("gives an order back unspent when the check of a reopened conversation cannot finish", async () => {
    const at = await codexThere();
    const taskId = "t-unchecked";
    model([{ text: "Started on it." }, { text: "On GPT-6 Sol." }]);
    await at.start(taskId);
    await expect.poll(() => at.home().tasks.get(taskId)?.activity).toBe("idle");
    await at.stopComputer();
    await at.restartHome();
    await at.restartComputer();
    await at.inReach(taskId);
    const home = at.home();
    starterLeft(home);
    let failing = true;
    let unread = 0;
    let armed = false;
    const ask = home.devices.ask.bind(home.devices);
    vi.spyOn(home.devices, "ask").mockImplementation(async (device, channel, args) => {
      // Asked what it serves once the conversation opened, it does not answer.
      if (channel === "inf:sign-ins:list" && armed) {
        armed = false;
        unread += 1;
        throw new DeviceOutOfReachError();
      }
      const answer = await ask(device, channel, args);
      const [open] = args as [{ spec?: { reattach?: boolean; model?: { id: string } } }];
      if (channel === "inf:session:open" && open.spec?.model?.id === SOL.id && failing)
        armed = open.spec.reattach !== true;
      return answer;
    });
    const requests = api.requests.length;
    await home.supervisor.steer.steerCrewmate(taskId, "Carry on.", "captain");
    await expect.poll(() => unread).toBeGreaterThanOrEqual(1);
    const order = () => home.inbox.allFor(taskId).find((row) => row.text === "Carry on.");
    await home.supervisor.watch.sweepTaskLane(taskId, Date.now());
    expect(unread).toBeGreaterThanOrEqual(2);
    expect(order()).toMatchObject({ deliveredAt: null, attempts: 0 });
    expect(api.requests.length).toBe(requests);

    failing = false;
    await home.supervisor.watch.sweepTaskLane(taskId, Date.now());
    await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("On GPT-6 Sol.");
    const sent = api.requests.slice(requests);
    expect(sent.map((request) => request.body.model)).toEqual([SOL.id]);
    expect(said(sent[0])).toContain("Carry on.");
    expect(rerouted(home, taskId)).toHaveLength(1);
  });

  // INF-5438 round 10 finding 3: that computer opens the conversation, but
  // its answer is lost on the way. Nothing was sent: the order goes back
  // with no attempt spent, what it may hold there stays refused, and the
  // next pass opens it, accepted, and delivers the words once.
  it("gives an order back unspent when the answer to its open is lost", async () => {
    const at = await codexThere();
    const taskId = "t-lost-answer";
    model([{ text: "Started on it." }, { text: "On GPT-6 Sol." }]);
    await at.start(taskId);
    await expect.poll(() => at.home().tasks.get(taskId)?.activity).toBe("idle");
    await at.stopComputer();
    await at.restartHome();
    await at.restartComputer();
    await at.inReach(taskId);
    const home = at.home();
    starterLeft(home);
    let losing = true;
    let lost = 0;
    const ask = home.devices.ask.bind(home.devices);
    vi.spyOn(home.devices, "ask").mockImplementation(async (device, channel, args) => {
      const answer = await ask(device, channel, args);
      const [open] = args as [{ spec?: { reattach?: boolean; model?: { id: string } } }];
      if (channel === "inf:session:open" && open.spec?.model?.id === SOL.id && losing) {
        if (open.spec.reattach !== true) {
          lost += 1;
          throw new DeviceOutOfReachError();
        }
      }
      return answer;
    });
    const requests = api.requests.length;
    await home.supervisor.steer.steerCrewmate(taskId, "Carry on.", "captain");
    await expect.poll(() => lost).toBeGreaterThanOrEqual(1);
    const order = () => home.inbox.allFor(taskId).find((row) => row.text === "Carry on.");
    await home.supervisor.watch.sweepTaskLane(taskId, Date.now());
    expect(lost).toBeGreaterThanOrEqual(2);
    expect(order()).toMatchObject({ deliveredAt: null, attempts: 0 });
    expect(home.supervisor.moves.refusedThere(taskId)).toBe(true);
    expect(home.supervisor.moves.waitsForModel(taskId)).toBe(false);
    expect(api.requests.length).toBe(requests);

    losing = false;
    await home.supervisor.watch.sweepTaskLane(taskId, Date.now());
    await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("On GPT-6 Sol.");
    const sent = api.requests.slice(requests);
    expect(sent.map((request) => request.body.model)).toEqual([SOL.id]);
    expect(said(sent[0])).toContain("Carry on.");
    expect(rerouted(home, taskId)).toHaveLength(1);
  });

  // INF-5438 round 10 finding 4: only that computer's typed answer that the
  // open left nothing there passes GPT-6 Sol on its one account over, so the
  // task waits, said once; nothing reached the model.
  it("passes a model over only on that computer's answer that its open left nothing there", async () => {
    const at = await codexThere();
    const taskId = "t-not-opened";
    model([{ text: "Started on it." }]);
    await at.start(taskId);
    await expect.poll(() => at.home().tasks.get(taskId)?.activity).toBe("idle");
    await at.stopComputer();
    await at.restartHome();
    await at.restartComputer();
    await at.inReach(taskId);
    const home = at.home();
    starterLeft(home);
    const notOpened: boolean[] = [];
    const ask = home.devices.ask.bind(home.devices);
    vi.spyOn(home.devices, "ask").mockImplementation(async (device, channel, args) => {
      const [open] = args as [
        { spec?: { reattach?: boolean; notOpened?: boolean; model?: { id: string } } },
      ];
      if (
        channel === "inf:session:open" &&
        open.spec?.model?.id === SOL.id &&
        !open.spec.reattach
      ) {
        notOpened.push(open.spec.notOpened === true);
        return { notOpened: "No sign-in here could open GPT-6 Sol." };
      }
      return ask(device, channel, args);
    });
    const requests = api.requests.length;
    await home.supervisor.steer.steerCrewmate(taskId, "Carry on.", "captain");
    await expect.poll(() => home.supervisor.moves.waitsForModel(taskId)).toBe(true);
    // It asked for that answer, once, and waits rather than open GPT-6 Sol again.
    expect(notOpened).toEqual([true]);
    expect(api.requests.length).toBe(requests);
    expect(rerouted(home, taskId)).toEqual([]);
  });

  // INF-5438 round 7 findings 8 and 12: a reopen whose open is not accepted
  // keeps orders from the conversation it opened; the next order after it
  // waits for the conversation the next turn opens, and reaches the model once.
  it("sends an order after a reopen that did not open only to the conversation opened next", async () => {
    const at = await world();
    const taskId = "t-after";
    model([{ text: "Started." }, { text: "Carrying on." }]);
    await at.start(taskId);
    const home = at.home();
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    vi.spyOn(home.supervisor, "reopenModel").mockResolvedValueOnce({
      model: { provider: PROVIDER, id: OTHER_MODEL },
      thinking: { level: "low" },
      commit: async () => "again" as const,
      passOver: vi.fn(),
    });
    const letGo = vi.spyOn(home.supervisor, "placedLetGo");
    const requests = api.requests.length;

    await at.restartComputer();
    await expect.poll(() => letGo.mock.calls.length).toBe(1);
    expect(api.requests.length).toBe(requests);
    await home.supervisor.steer.steerCrewmate(taskId, "Carry on.", "captain");
    await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("Carrying on.");
    expect(
      api.requests.slice(requests).map((request) => said(request).includes("Carry on.")),
    ).toEqual([true]);
    expect(home.inbox.allFor(taskId)).toEqual([]);
  });

  it("opens nothing there and lets the task go when no model can take it", async () => {
    const at = await world();
    const taskId = "t-waiting";
    model([{ text: "Started." }]);
    await at.start(taskId);
    const home = at.home();
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    vi.spyOn(home.supervisor, "reopenModel").mockResolvedValue("wait");
    const letGo = vi.spyOn(home.supervisor, "placedLetGo");
    const requests = api.requests.length;

    await at.restartComputer();
    await expect.poll(() => letGo.mock.calls.length).toBe(1);
    expect(letGo).toHaveBeenCalledWith(taskId);
    expect(api.requests.length).toBe(requests);
  });

  // INF-5438 finding 7: a conversation let go of while its turn is still out
  // there lets that turn end through its own end first, so its words are
  // answered once and none is lost with the session.
  it("lets a task go only once the turn it is in has ended", async () => {
    const at = await world();
    const taskId = "t-cut";
    const answer = gate();
    model([{ held: answer.held, text: "The footer is fixed." }]);
    try {
      await at.start(taskId);
      await expect.poll(() => api.openRequests()).toBe(1);
      const home = at.home();
      const released = vi.spyOn(home.supervisor.sessions, "releaseSession");

      home.supervisor.placedLetGo(taskId);
      expect(released).not.toHaveBeenCalled();
      answer.open();
      await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("The footer is fixed.");
      await expect.poll(() => released.mock.calls.length).toBe(1);
      expect(home.inbox.allFor(taskId)).toEqual([]);
    } finally {
      answer.open();
    }
  });

  // INF-5438 finding 1: a resume asks the computer only to reattach first,
  // and routes only once it answers that no conversation is held there, so
  // nothing new opens on a model that left every level.
  it("routes a resumed task only after its computer answers that it holds no conversation", async () => {
    const at = await world();
    const taskId = "t-resumed";
    model([{ text: "Started on it." }, { text: "On the other model." }]);
    await at.start(taskId);
    await expect.poll(() => at.home().tasks.get(taskId)?.activity).toBe("idle");
    await at.stopComputer();
    await at.restartHome();
    await at.restartComputer();
    await at.inReach(taskId);
    const home = at.home();
    const opens: { reattach: boolean; model?: string }[] = [];
    const ask = home.devices.ask.bind(home.devices);
    vi.spyOn(home.devices, "ask").mockImplementation((device, channel, args) => {
      if (channel === "inf:session:open") {
        const [open] = args as [{ spec: { reattach?: boolean; model?: { id: string } } }];
        opens.push({
          reattach: open.spec.reattach === true,
          ...(open.spec.model ? { model: open.spec.model.id } : {}),
        });
      }
      return ask(device, channel, args);
    });
    const commit = vi.fn(async () => "committed" as const);
    const routed = vi
      .spyOn(home.supervisor.moves, "routeAgainIfLeft")
      .mockImplementation(async () => {
        // Asked only once the computer said it holds nothing to reattach to.
        expect(opens).toEqual([{ reattach: true }]);
        return {
          model: { provider: PROVIDER, id: OTHER_MODEL },
          thinkingLevel: "low",
          providerName: "Stub",
          commit,
          passOver: () => {},
        };
      });

    await home.supervisor.steer.steerCrewmate(taskId, "Carry on.", "captain");
    await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("On the other model.");
    expect(routed).toHaveBeenCalledTimes(1);
    expect(opens).toEqual([{ reattach: true }, { reattach: false, model: OTHER_MODEL }]);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(api.requests.at(-1)?.body.model).toBe(OTHER_MODEL);
  });

  it("reattaches a resumed task to the conversation its computer holds, routing nothing", async () => {
    const at = await world();
    const taskId = "t-held";
    model([{ text: "Started on it." }, { text: "Still on the first model." }]);
    await at.start(taskId);
    await expect.poll(() => at.home().tasks.get(taskId)?.activity).toBe("idle");
    await at.restartHome();
    await at.inReach(taskId);
    const home = at.home();
    const routed = vi.spyOn(home.supervisor.moves, "routeAgainIfLeft").mockResolvedValue({
      model: { provider: PROVIDER, id: OTHER_MODEL },
      thinkingLevel: "low",
      providerName: "Stub",
      commit: async () => "committed" as const,
      passOver: () => {},
    });

    await home.supervisor.steer.steerCrewmate(taskId, "Carry on.", "captain");
    await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("Still on the first model.");
    expect(routed).not.toHaveBeenCalled();
    expect(api.requests.at(-1)?.body.model).toBe(MODEL);
  });

  // INF-5438 round 6 finding 6: words sent while a reopen routes wait for
  // that open; one that does not open sends them nowhere, and they reach the
  // model once, in the conversation the next turn opens after the let-go.
  it("holds words sent while a reopen routes, and sends them only once a conversation opens", async () => {
    const at = await world();
    const taskId = "t-unready";
    model([{ text: "Started." }, { text: "Carrying on." }]);
    await at.start(taskId);
    const home = at.home();
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    const routing = gate();
    const asked = vi.spyOn(home.supervisor, "reopenModel").mockImplementation(async () => {
      await routing.held;
      // It opened, but routing changed meanwhile and picks again.
      return {
        model: { provider: PROVIDER, id: OTHER_MODEL },
        thinking: { level: "low" },
        commit: async () => "again" as const,
        passOver: vi.fn(),
      };
    });
    const requests = api.requests.length;
    const atLetGo: number[] = [];
    const letGo = home.supervisor.placedLetGo.bind(home.supervisor);
    vi.spyOn(home.supervisor, "placedLetGo").mockImplementation((id) => {
      atLetGo.push(api.requests.length);
      return letGo(id);
    });
    try {
      await at.restartComputer();
      await expect.poll(() => asked.mock.calls.length).toBe(1);
      await home.supervisor.steer.steerCrewmate(taskId, "Carry on.", "captain");
      routing.open();
      await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("Carrying on.");
      // Nothing reached the model before the conversation that did not open was let go.
      expect(atLetGo[0]).toBe(requests);
      expect(
        api.requests.slice(requests).map((request) => said(request).includes("Carry on.")),
      ).toEqual([true]);
      expect(home.inbox.allFor(taskId)).toEqual([]);
    } finally {
      routing.open();
    }
  });

  // INF-5438 round 6 finding 4: the move records the account that computer
  // says it bound, never the one the home guessed.
  it("hands the move what that computer answers it opened on, never the account the home guessed", async () => {
    const at = await world();
    const taskId = "t-bound";
    model([{ text: "Started on it." }]);
    await at.start(taskId);
    const home = at.home();
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    const opened: { model?: unknown; accountId?: unknown }[] = [];
    const ask = home.devices.ask.bind(home.devices);
    vi.spyOn(home.devices, "ask").mockImplementation(async (device, channel, args) => {
      const answer = await ask(device, channel, args);
      if (channel === "inf:session:open") {
        const state = (answer as { state?: { model?: unknown; accountId?: unknown } }).state;
        if (state) opened.push({ model: state.model, accountId: state.accountId });
      }
      return answer;
    });
    const commit = vi.fn(async () => "committed" as const);
    vi.spyOn(home.supervisor, "reopenModel").mockResolvedValue({
      model: { provider: PROVIDER, id: OTHER_MODEL },
      accountId: "a-guess-the-home-made",
      thinking: { level: "low" },
      commit,
      passOver: vi.fn(),
    });

    await at.restartComputer();
    await expect.poll(() => commit.mock.calls.length).toBe(1);
    const there = opened.at(-1);
    expect(there?.accountId).not.toBe("a-guess-the-home-made");
    expect(commit).toHaveBeenCalledWith({
      model: there?.model,
      ...(there?.accountId ? { account: there.accountId } : {}),
    });
  });
});

// INF-18697: on Dec 25 a builder on a computer that runs work reported mid-turn, its reviewer
// recorded findings, and the builder began fixing them. The home then updated and restarted,
// replayed the report and returned it to the reviewer as the builder's answer to those findings,
// because the replay took the verdict the builder knew at the replay, not at the report.
describe("a report replayed after this Mac restarts", () => {
  // About 12 s on GitHub's hosted Linux runner, and five times that (docs/test-cohorts.md, "Budgets").
  it("keeps the verdict its builder knew when it reported, so the reviewer never reads it as an answer to later findings", async () => {
    const project = await gitProject();
    const at = await world(() => project.forge(Buffer.alloc(0)));
    let home = at.home();
    const { repo } = await adoptHere(home.repos, project.home);
    home.repos.configure(repo.id, { delivery: "direct-pr" });
    model([{ text: "Started on the footer." }]);
    await at.start("t-built", "Make the footer blue.", repo.id);
    await expect.poll(() => home.tasks.get("t-built")?.activity).toBe("idle");
    const work = at.folders("t-built").work;
    writeFileSync(join(work, "footer.html"), "<footer>blue</footer>\n");
    await commit(work, "feat: a blue footer");
    model([{ text: "Reading the footer change." }]);
    const review = await home.supervisor.intake.commission({
      title: "Review",
      intent: { goal: "Review the footer.", userWords: "make the footer blue" },
      shape: { review_of: "t-built" },
    });
    await review.started;
    const reviewId = review.taskId;
    await expect.poll(() => home.tasks.get(reviewId)?.activity).toBe("idle");

    // The builder reports mid-turn, before any verdict, and its turn goes on.
    const beforeVerdict = gate();
    const afterRestart = gate();
    const early = "The footer is blue; checking the dark theme next.";
    model([
      { tools: [{ name: "report", args: { text: early } }] },
      {
        held: beforeVerdict.held,
        tools: [{ name: "note_progress", args: { text: "Dark theme." } }],
      },
    ]);
    await home.supervisor.steer.steerCrewmate("t-built", "Say where the footer stands.");
    const calls = join(crewmatePlacedDir(home.paths, "t-built"), "calls.jsonl");
    await expect
      .poll(() => existsSync(calls) && readFileSync(calls, "utf8").includes(early), {
        timeout: 6_000,
        message: "wait 0",
      })
      .toBe(true);
    // Its next request waits at the gate, so the reviewer's steps below are the reviewer's alone.
    await expect.poll(() => api.openRequests()).toBe(1);

    // The reviewer records findings meanwhile, and the builder reads them before this Mac restarts.
    const assigned = home.tasks.get(reviewId)?.delivery;
    const finding = {
      id: "F1",
      severity: "warning",
      file: "footer.html",
      line: 1,
      text: "The footer has no dark theme colour.",
      action: "auto-fix",
    };
    model([
      {
        tools: [
          {
            name: "report",
            args: {
              text: "F1 needs a fix.",
              validation: {
                kind: "review",
                head: assigned?.headSha,
                revision: assigned?.validationAssignment?.revision,
                coverage: "complete",
                coverageReason: "A footer colour has no running surface here.",
                effects: [],
                omitted: [],
                verdict: "no-surface",
                reason: "Nothing runs a footer colour here.",
                code: "findings",
                findings: [finding],
              },
            },
          },
        ],
      },
      { text: "F1 needs a fix." },
      { held: afterRestart.held, text: "Fixing F1." },
    ]);
    await home.supervisor.steer.steerCrewmate(reviewId, "Record your verdict.");
    await expect.poll(() => home.tasks.get("t-built")?.delivery?.reviewedAt).toBeTypeOf("number");
    await expect.poll(() => home.tasks.get(reviewId)?.activity).toBe("idle");
    const reviewerRequests = () =>
      api.requests.filter((request) => said(request).includes("Record your verdict.")).length;
    const readByReviewer = reviewerRequests();
    beforeVerdict.open();
    await expect.poll(() => api.openRequests()).toBe(1);
    expect(said(api.requests.at(-1))).toContain(finding.text);

    const returned: string[] = [];
    const returnToReview = Reviews.prototype.returnToReview;
    const spy = vi.spyOn(Reviews.prototype, "returnToReview").mockImplementation(async function (
      this: Reviews,
      ...args
    ) {
      const answer = await returnToReview.apply(this, args);
      returned.push(answer);
      return answer;
    });
    onTestFinished(() => spy.mockRestore());
    await at.restartHome();
    home = at.home();
    await expect.poll(() => home.placed.ready(at.deviceId, "t-built")).toBe(true);
    afterRestart.open();
    await expect.poll(() => home.tasks.get("t-built")?.activity).toBe("idle");

    // The builder's turn end sorts the replayed report and asks its open review what to do with it.
    await expect.poll(() => returned.length).toBe(1);
    expect(returned).toEqual(["early"]);
    expect(
      home.inbox
        .allFor(reviewId)
        .filter((row) => row.facts?.kind === "review-handoff" && row.facts.stage === "reread"),
    ).toEqual([]);
    expect(reviewerRequests()).toBe(readByReviewer);
  }, 60_000);
});
