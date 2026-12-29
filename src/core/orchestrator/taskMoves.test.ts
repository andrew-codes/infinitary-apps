/**
 * How a started task moves (docs/helper.md, "Moving a started task";
 * INF-849 for a move to another provider; `TaskMoves`): where a task
 * could move now and why each other computer cannot take it, the refusals
 * a move to a computer or a provider meets before anything is written, a
 * move cancelled before it crosses, and the move facts a task's record
 * shows. These cases pin the behaviour no other test reaches. The move
 * itself, carrying real work between computers, stays pinned by the
 * real-git journey in taskMoves.computer.test.ts. Each case drives a public
 * door of the supervisor's moves and reads its answer and the record.
 */

import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { HERE, PLACE_SAID } from "@shared/deviceNames";
import * as m from "@shared/i18n/messages.generated";
import type { ComputerMove } from "@shared/placement";
import { CLAUDE_PROVIDER_ID, COPILOT_PROVIDER_ID } from "@shared/providers";
import { moveOutOfReach } from "@shared/recordBar";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import type { WorkShape } from "@shared/routingPolicy";
import { describe, expect, it, vi } from "vitest";
import {
  catalogLessRouter,
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { pngImage } from "../../../tests/helpers/images";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { keepImages } from "../attachments";
import { seatTool } from "../axi/appToolWords";
import { PI_CONTROL_PROFILE } from "../pi/controlProfile";
import type { CrewMachines } from "../placed/crewMachines";
import type { SessionSpec } from "../session/session";
import type { TaskRecord } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import { seedProject } from "../workspace/seedProject";
import { moveTaskAsked } from "./cancelledOnCard";
import { describeStatus } from "./settleService";

fakeCrewTimersEachTest();

const MINI = "mini-device";
const AIR = "air-device";
const OLD = "old-device";
const AWAY = "away-device";
const NAMES: Record<string, string> = {
  [MINI]: "Studio Mac mini",
  [AIR]: "Travel MacBook Air",
  [OLD]: "Office iMac",
  [AWAY]: "Spare MacBook Pro",
};
const CODEX = { provider: "openai-codex", id: "gpt-6.1-sol" };

/**
 * Four computers that run work: the Mac mini takes the task, the MacBook
 * Air has no account that serves its model, the iMac runs a version that
 * cannot take a started task, and the MacBook Pro is out of reach, so its
 * version cannot be read either. Nothing here crosses: `moveIn` is never
 * reached by a refusal.
 */
function computers() {
  const moveIn = vi.fn(async () => {
    throw new Error("a refused move never crosses");
  });
  const machines = {
    computers: () => [MINI, AIR, OLD, AWAY],
    ready: (id: string) => id !== AWAY,
    takesMoves: (id: string) => id !== OLD && id !== AWAY,
    nameOf: (id: string) => NAMES[id],
    served: async (id: string) => ({
      accounts: { has: () => id === MINI },
      modelAccounts: { has: () => id === MINI },
    }),
    moveIn,
  } as unknown as CrewMachines;
  return { machines, moveIn };
}

async function withComputers() {
  const { machines, moveIn } = computers();
  const h = setup(fakeCrewmate(), { machines });
  const repo = seedProject(h.db, {
    id: "meter",
    name: "meter",
    path: join(h.paths.fleetDir, "meter"),
    setupKind: "init",
  });
  return { ...h, repo, moveIn };
}

/** A started task with a working copy of its own, idle between turns. */
function started(
  h: Awaited<ReturnType<typeof withComputers>>,
  id: string,
  fields: {
    title?: string;
    shape?: WorkShape;
    deviceId?: string;
    repoId?: string;
    status?: "completed" | "queued" | "cancelled";
  } = {},
): TaskRecord {
  return seedTask(h.tasks, {
    id,
    title: fields.title ?? "Fix the meter",
    repoId: fields.repoId ?? h.repo.id,
    branch: `fm/task-${id}`,
    worktreeDir: `/work/${id}`,
    sessionFile: `/sessions/${id}.jsonl`,
    model: CODEX,
    status: fields.status ?? "completed",
    ...(fields.shape ? { shape: fields.shape } : {}),
    ...(fields.deviceId ? { deviceId: fields.deviceId } : {}),
  });
}

/** The record's handle in the supervisor's refusals. */
function handle(record: TaskRecord | undefined): string {
  return `${record?.key || record?.id} "${record?.title}"`;
}

/** Another computer as a move's two ends fill a fact with it. */
function named(computer: string) {
  return { m: "recordMoveNamedComputer", a: { computer } };
}

function move(fields: Partial<ComputerMove>): ComputerMove {
  return { from: RUNS_ON_THIS_MAC, to: MINI, by: "captain", at: 1, phase: "waiting", ...fields };
}

describe("a started task's move", () => {
  it("lists every other computer a task could move to, each with why it cannot take it", async () => {
    const h = await withComputers();
    started(h, "t1");

    expect(await h.supervisor.moves.moveOptions("t1")).toEqual({
      ok: true,
      from: HERE.this,
      destinations: [
        { id: MINI, name: "Studio Mac mini" },
        {
          id: AIR,
          name: "Travel MacBook Air",
          unavailable: "Travel MacBook Air has no signed-in account that serves gpt-6.1-sol.",
          unavailableSaid: {
            m: "crewmateMoveNoAccountThere",
            a: { computer: "Travel MacBook Air", model: "gpt-6.1-sol" },
          },
        },
        {
          id: OLD,
          name: "Office iMac",
          unavailable: "Infinitary on Office iMac cannot take a started task yet. Update it first.",
          unavailableSaid: { m: "crewmateMoveNeedsUpdate", a: { computer: "Office iMac" } },
        },
        {
          id: AWAY,
          name: "Spare MacBook Pro",
          unavailable: "Spare MacBook Pro is out of reach.",
          unavailableSaid: { m: "recordMoveOutOfReach", a: { computer: "Spare MacBook Pro" } },
        },
      ],
    });
    expect(await h.supervisor.moves.moveOptions("nope")).toEqual({
      ok: false,
      text: 'Unknown task "nope".',
    });
  });

  // Intent: outside request #341 and docs/devices.md, "What a computer can
  // do": Move to offers no computer whose Can take work is off, and says how
  // to turn it on.
  it("refuses a move to a computer whose Can take work is off", async () => {
    const { machines } = computers();
    const h = setup(fakeCrewmate(), {
      machines: { ...machines, takesNewWork: (id: string) => id !== MINI } as CrewMachines,
    });
    seedProject(h.db, {
      id: "meter",
      name: "meter",
      path: join(h.paths.fleetDir, "meter"),
      setupKind: "init",
    });
    seedTask(h.tasks, {
      id: "t1",
      title: "Fix the meter",
      repoId: "meter",
      branch: "fm/task-t1",
      worktreeDir: "/work/t1",
      sessionFile: "/sessions/t1.jsonl",
      model: CODEX,
      status: "completed",
    });

    const read = await h.supervisor.moves.moveOptions("t1");
    expect(read.ok && read.destinations[0]).toEqual({
      id: MINI,
      name: "Studio Mac mini",
      unavailable:
        "Studio Mac mini takes no new work: its Can take work is off in Settings → Devices. Only the captain turns it on there.",
      unavailableSaid: { m: "crewmateMoveTakesNoNewWork", a: { computer: "Studio Mac mini" } },
    });
  });

  // INF-7295's plan, the captain's "why do we have tasks that can't be read?":
  // the home move's Ready list reads which refusal is a computer that did not
  // answer, while the window's list stays as it was.
  it("marks only the refusal of a computer out of reach as not answering", async () => {
    const h = await withComputers();
    started(h, "t1");

    const read = await h.supervisor.moves.readMoveOptions("t1");
    expect(read.ok && read.destinations.map(({ id, unanswered }) => [id, unanswered])).toEqual([
      [MINI, undefined],
      [AIR, undefined],
      [OLD, undefined],
      [AWAY, true],
    ]);
  });

  it("refuses to move a task with nothing of its own to carry, in each task's own words", async () => {
    const h = await withComputers();
    const personal = h.repos.ensurePersonal(scratchDir("infinitary-personal-"));
    const queued = started(h, "queued", { status: "queued" });
    const dropped = started(h, "dropped", { status: "cancelled" });
    // A conversation but no branch: nothing of its own to carry.
    const bare = seedTask(h.tasks, {
      id: "bare",
      title: "Read the meter",
      repoId: h.repo.id,
      sessionFile: "/sessions/bare.jsonl",
      status: "completed",
    });
    const mine = started(h, "mine", { repoId: personal.id });
    const folder = started(h, "folder", {
      shape: { kind: "implement", in_place: { folder: true } },
    });
    const review = started(h, "review", { shape: { kind: "review" } });
    const refusals: Record<string, string> = {
      queued: `${handle(queued)} has not started, so it starts where its Runs on says; change that with ${seatTool("update_task")} runs_on.`,
      dropped: `${handle(dropped)} is ${describeStatus(dropped)}; only started work moves to another computer.`,
      bare: `${handle(bare)} has no working copy of its own to move.`,
      mine: `${handle(mine)} builds in your personal workspace, which stays on ${HERE.this}.`,
      folder: `${handle(folder)} works in its project's own folder, which stays where it is.`,
      review: `${handle(review)} is a review and follows its builder's computer.`,
    };

    for (const [id, text] of Object.entries(refusals)) {
      // Only a task that stopped under its open picker is refused where a window shows it.
      const refused = {
        ok: false,
        text,
        ...(id === "dropped"
          ? { said: { m: "crewmateMoveNotUnderWay", a: { task: handle(dropped) } } }
          : {}),
      };
      expect(await h.supervisor.moves.moveOptions(id)).toEqual(refused);
      expect(await h.supervisor.moves.requestComputerMove(id, MINI, "captain")).toEqual(refused);
    }
    expect(h.tasks.list().some((record) => record.shape?.computer_move)).toBe(false);
    expect(h.moveIn).not.toHaveBeenCalled();
  });

  it("refuses to move a task that is moving, still finishing a move, or on a computer that cannot let it go", async () => {
    const h = await withComputers();
    const waiting = started(h, "waiting");
    h.tasks.placement.setComputerMove("waiting", move({ phase: "waiting" }), {
      text: "the captain asked to move it",
      actor: "captain",
    });
    const finishing = started(h, "finishing");
    h.tasks.placement.setComputerMove("finishing", move({ phase: "retiring" }), {
      text: "it moved",
      actor: "captain",
    });
    const onOld = started(h, "on-old", { deviceId: OLD });
    const onAway = started(h, "on-away", { deviceId: AWAY });

    expect(await h.supervisor.moves.moveOptions("waiting")).toEqual({
      ok: false,
      text: `${handle(waiting)} is already moving to Studio Mac mini.`,
      said: {
        m: "crewmateMoveUnderWay",
        a: { task: handle(waiting), to: named("Studio Mac mini") },
      },
    });
    expect(await h.supervisor.moves.moveOptions("finishing")).toEqual({
      ok: false,
      text: `${handle(finishing)} is still finishing its last move; try again once it has.`,
      said: { m: "crewmateMoveStillFinishing", a: { task: handle(finishing) } },
    });
    expect(await h.supervisor.moves.moveOptions("on-old")).toEqual({
      ok: false,
      text: "Infinitary on Office iMac cannot move a started task yet. Update it first.",
    });
    // Out of reach and holding none of its commits here, nothing could continue elsewhere
    // (docs/helper.md, "Moving a task off a computer that is out of reach").
    expect(await h.supervisor.moves.moveOptions("on-away")).toEqual({
      ok: false,
      text: `${handle(onAway)} stays on Spare MacBook Pro: ${moveOutOfReach("Spare MacBook Pro")} ${HERE.This} holds none of its commits, so nothing could continue elsewhere. Wait for Spare MacBook Pro to be back, or drop the task.`,
      said: {
        m: "crewmateMoveNoCommits",
        a: { task: handle(onAway), computer: "Spare MacBook Pro" },
      },
    });
    expect(h.supervisor.moves.computerMoveFacts(h.tasks.get("waiting") as TaskRecord)).toEqual({
      computerMove: {
        from: HERE.this,
        to: "Studio Mac mini",
        state: "waiting",
        waitingFor: [],
        messages: "reach",
      },
    });
    expect(h.supervisor.moves.computerMoveFacts(onOld)).toEqual({});
    expect(h.supervisor.moves.computerMoveFacts(onAway)).toEqual({});
  });

  it("refuses a move to a computer it cannot name, to Automatic, to where it runs, or that keeps files outside its copy", async () => {
    const h = await withComputers();
    const record = started(h, "t1");
    const ask = (to: string, keep: string[] = []) =>
      h.supervisor.moves.requestComputerMove("t1", to, "firstmate", keep);

    expect(await ask("Basement Mac")).toMatchObject({ ok: false });
    expect(await ask("automatic")).toEqual({
      ok: false,
      text: `Name the computer ${handle(record)} moves to.`,
    });
    expect(await ask(RUNS_ON_THIS_MAC)).toEqual({
      ok: false,
      text: `${handle(record)} already runs on ${HERE.this}.`,
      said: {
        m: "crewmateMoveAlreadyThere",
        a: { task: handle(record), computer: PLACE_SAID.this },
      },
    });
    for (const outside of ["/etc/hosts", "..", "../elsewhere/.env"])
      expect(await ask(MINI, [outside])).toEqual({
        ok: false,
        text: `${handle(record)} cannot move: ${outside} is outside its working copy; keep names files in it.`,
      });
    expect(await ask(AIR)).toEqual({
      ok: false,
      text: `${handle(record)} cannot move: Travel MacBook Air has no signed-in account that serves gpt-6.1-sol.`,
      said: {
        m: "crewmateMoveCannot",
        a: {
          task: handle(record),
          reason: {
            m: "crewmateMoveNoAccountThere",
            a: { computer: "Travel MacBook Air", model: "gpt-6.1-sol" },
          },
        },
      },
    });
    expect(await ask(AWAY)).toEqual({
      ok: false,
      text: `${handle(record)} cannot move: ${moveOutOfReach("Spare MacBook Pro")}`,
      said: {
        m: "crewmateMoveCannot",
        a: {
          task: handle(record),
          reason: { m: "recordMoveOutOfReach", a: { computer: "Spare MacBook Pro" } },
        },
      },
    });
    expect(await h.supervisor.moves.requestComputerMove("nope", MINI, "captain")).toEqual({
      ok: false,
      text: 'Unknown task "nope".',
    });
    expect(h.tasks.get("t1")?.shape?.computer_move).toBeUndefined();
    expect(h.supervisor.moves.computerMoveFacts(h.tasks.get("t1") as TaskRecord)).toEqual({
      movable: true,
    });
    expect(h.moveIn).not.toHaveBeenCalled();
  });

  it("cancels only a move still waiting for its pause, and says why it cannot cancel any other", async () => {
    const h = await withComputers();
    const record = started(h, "t1");
    expect(await h.supervisor.moves.cancelComputerMove("t1", "captain")).toEqual({
      ok: false,
      text: `${handle(record)} is not moving to another computer.`,
      said: { m: "crewmateMoveNone", a: { task: handle(record) } },
    });
    h.tasks.placement.setComputerMove("t1", move({ phase: "undoing" }), {
      text: "its move did not finish",
      actor: "host",
    });
    expect(await h.supervisor.moves.cancelComputerMove("t1", "captain")).toEqual({
      ok: false,
      text: `${handle(record)} is not moving to another computer.`,
      said: { m: "crewmateMoveNone", a: { task: handle(record) } },
    });
    // A move that did not finish shows nothing on the record while its copy goes.
    expect(h.supervisor.moves.computerMoveFacts(h.tasks.get("t1") as TaskRecord)).toEqual({});
    // A move takes the task's stay at its safe pause, before its work crosses.
    expect(h.tasks.stays.take("t1", "move")).toBe(true);
    h.tasks.placement.setComputerMove(
      "t1",
      move({ phase: "moving", problem: "the disk is full" }),
      {
        text: "it is moving",
        actor: "host",
      },
    );
    expect(await h.supervisor.moves.cancelComputerMove("t1", "firstmate")).toEqual({
      ok: false,
      text: `${handle(record)} is already moving to Studio Mac mini, so the move can no longer be cancelled.`,
      said: {
        m: "crewmateMoveTooLateToCancel",
        a: { task: handle(record), to: named("Studio Mac mini") },
      },
    });
    expect(h.supervisor.moves.computerMoveFacts(h.tasks.get("t1") as TaskRecord)).toEqual({
      computerMove: {
        from: HERE.this,
        to: "Studio Mac mini",
        state: "moving",
        waitingFor: [],
        problem: "the disk is full",
        messages: "wait",
      },
    });
    expect(h.tasks.placement.giveStayBack("t1", "move")).toBe(true);
    h.tasks.placement.setComputerMove("t1", move({ phase: "waiting" }), {
      text: "the first mate asked to move it",
      actor: "firstmate",
    });
    expect(await h.supervisor.moves.cancelComputerMove("t1", "firstmate")).toEqual({
      ok: true,
      text: `${handle(record)} stays on ${HERE.this}.`,
    });
    expect(h.tasks.get("t1")?.shape?.computer_move).toBeUndefined();
    expect(h.tasks.timeline("t1").at(-1)).toMatchObject({
      actor: "firstmate",
      text: m.crewmateMoveCancelled({ to: "Studio Mac mini", from: HERE.this }),
    });
    expect(await h.supervisor.moves.cancelComputerMove("nope", "captain")).toEqual({
      ok: false,
      text: 'Unknown task "nope".',
    });
  });

  // INF-10198 finding 1: the captain chose "Move INF-10094 to this computer" on a
  // card, the first mate cancelled the move later, and nothing in that card's
  // thread said so. A move asked from a card keeps it, and the first mate's
  // cancel says why there, as its own line.
  it("writes the first mate's why for cancelling a move the captain chose on a card in that card's thread", async () => {
    const h = await withComputers();
    const record = started(h, "t1");
    // Its open review holds the move at its safe pause, as INF-10165 held INF-10094's.
    seedTask(h.tasks, {
      id: "r1",
      title: "Review the meter fix",
      parentId: "t1",
      status: "running",
      shape: { kind: "review" },
    });
    const cardId = h.supervisor.cards.addFirstmateCard({
      title: "Move work out of the line on this computer",
      body: "<p>Fix the meter has waited 34 minutes for room.</p>",
      actions: [
        { id: "move", label: "Move it to Studio Mac mini", default: true },
        { id: "leave", label: "Leave it" },
      ],
    });
    const asked = { taskId: "t1", computer: MINI };
    expect(await moveTaskAsked(h.supervisor, h.tasks, asked, { fromCard: "no-such-card" })).toEqual(
      { ok: false, text: "Not moved: there is no card no-such-card." },
    );
    expect(h.tasks.get("t1")?.shape?.computer_move).toBeUndefined();
    expect(await moveTaskAsked(h.supervisor, h.tasks, asked, { fromCard: cardId })).toMatchObject({
      ok: true,
    });
    expect(h.tasks.get("t1")?.shape?.computer_move).toMatchObject({ to: MINI, card: cardId });
    const cancel = { taskId: "t1", computer: null };
    expect(await moveTaskAsked(h.supervisor, h.tasks, cancel)).toEqual({
      ok: false,
      text: `Not cancelled: the captain chose it on card ${cardId}; pass why, which the app writes in that card's thread as your line.`,
    });
    expect(h.tasks.get("t1")?.shape?.computer_move).toMatchObject({ card: cardId });
    const why =
      "I cancelled moving the meter fix to Studio Mac mini: its independent review needs its next turn here.";
    expect(await moveTaskAsked(h.supervisor, h.tasks, cancel, { why })).toEqual({
      ok: true,
      text: `${handle(record)} stays on ${HERE.this}. The app wrote your why as your line under card ${cardId}.`,
    });
    expect(h.tasks.get("t1")?.shape?.computer_move).toBeUndefined();
    expect(h.supervisor.cards.thread(cardId).messages.at(-1)).toMatchObject({
      who: "firstmate",
      text: why,
    });
  });

  // INF-16619: the captain chose "Move only this morning's ten" on card
  // card-fm-move-more-to-macbook, one first mate turn cancelled the moves of
  // the tasks the captain then left out with one why each, and the card's
  // thread held that why five times within half a second. The why lands once;
  // after another line it is the first mate's newest words again.
  it("writes one why line for several moves cancelled on one card with the same why", async () => {
    const h = await withComputers();
    const titles = [
      "Repo rule: score voice card lookups on a real-sized stack",
      "App change: Go to a card finds a card from looser words",
      "App change: the first mate brings up any card you ask for",
      "App change: commit as the signed-in account's private address",
      "Let Android journeys run through an adb drop",
      "App change: show a crewmate at work on a card with no thread",
    ];
    const records = titles.map((title, at) => {
      const id = `t${at + 1}`;
      const record = started(h, id, { title });
      // Its open review holds the move at its safe pause, so the move can still be cancelled.
      seedTask(h.tasks, {
        id: `r${at + 1}`,
        title: `Review ${title}`,
        parentId: id,
        status: "running",
        shape: { kind: "review" },
      });
      return record;
    });
    const cardId = h.supervisor.cards.addFirstmateCard({
      title: "Move 25 tasks waiting in the Mac mini's line to your MacBook",
      body: "<p>25 tasks wait for room in the Mac mini's line.</p>",
      actions: [
        { id: "move-ten", label: "Move only this morning's ten" },
        { id: "keep", label: "Keep them on the Mac mini", declines: true },
        { id: "move-all", label: "Move all 25", default: true },
      ],
    });
    const card = h.supervisor.cards.get(cardId);
    if (!card) throw new Error("the move card is not on the stack");
    h.supervisor.cards.resolve(card, "Move only this morning's ten", "move-ten");
    for (const record of records) {
      const asked = { taskId: record.id, computer: MINI };
      expect(await moveTaskAsked(h.supervisor, h.tasks, asked, { fromCard: cardId })).toMatchObject(
        { ok: true },
      );
    }
    const why = "You narrowed the move to the two line fixes only.";
    const cancel = (record: TaskRecord) =>
      moveTaskAsked(h.supervisor, h.tasks, { taskId: record.id, computer: null }, { why });
    const whyLines = () =>
      h.supervisor.cards
        .thread(cardId)
        .messages.filter((line) => line.who === "firstmate" && line.text === why);
    const [first, ...rest] = records.slice(0, 5);
    if (!first) throw new Error("no task to cancel");
    expect(await cancel(first)).toEqual({
      ok: true,
      text: `${handle(first)} stays on ${HERE.this}. The app wrote your why as your line under card ${cardId}.`,
    });
    for (const record of rest) {
      expect(await cancel(record)).toEqual({
        ok: true,
        text: `${handle(record)} stays on ${HERE.this}. Your why is already your newest line under card ${cardId}, so the app did not write it again.`,
      });
      expect(h.tasks.get(record.id)?.shape?.computer_move).toBeUndefined();
    }
    expect(whyLines()).toEqual([
      expect.objectContaining({ who: "firstmate", text: why, clarification: true }),
    ]);

    const other =
      "INF-16612, SCR-2875 and SCR-2876 were already moving, so they go to your MacBook.";
    h.supervisor.cards.replyAs({ actor: "firstmate" }, { cardId, text: other });
    const last = records[5];
    if (!last) throw new Error("no task to cancel after the other line");
    expect(await cancel(last)).toEqual({
      ok: true,
      text: `${handle(last)} stays on ${HERE.this}. The app wrote your why as your line under card ${cardId}.`,
    });
    expect(
      h.supervisor.cards
        .thread(cardId)
        .messages.filter((line) => line.who === "firstmate")
        .map((line) => line.text),
    ).toEqual([why, other, why]);
  });

  // INF-10198 finding 1: the move waited on review INF-10165 while the line refused
  // the builder's runs. What a move would wait for is offered before it is asked.
  it("says a move would wait for the task's open independent review", async () => {
    const h = await withComputers();
    started(h, "t1");
    expect(h.supervisor.moves.eligibility.moveWouldWaitFor("t1")).toEqual([]);
    const review = seedTask(h.tasks, {
      id: "r1",
      title: "Review the meter fix",
      parentId: "t1",
      status: "running",
      shape: { kind: "review" },
    });
    expect(h.supervisor.moves.eligibility.moveWouldWaitFor("t1")).toEqual([
      "its independent review finishes",
    ]);
    h.tasks.close(review.id, { status: "dropped", reason: "cancelled", actor: "host" });
    expect(h.supervisor.moves.eligibility.moveWouldWaitFor("t1")).toEqual([]);
  });

  // #1112: a review that passed but stays open waits for something else than its reading.
  it("says what a passed independent review still waits for: its live validation read, or the first mate's answer", async () => {
    const h = await withComputers();
    started(h, "t1");
    seedTask(h.tasks, {
      id: "r1",
      title: "Review the meter fix",
      parentId: "t1",
      status: "idle",
      shape: { kind: "review" },
    });
    const head = "4f1c2a9b8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b";
    h.tasks.delivery.recordChangeEvidence("r1", { headSha: head, passedHead: head });
    expect(h.supervisor.moves.eligibility.moveWouldWaitFor("t1")).toEqual([
      "its independent review reads its live validation",
    ]);
    h.tasks.turns.recordReport("r1", {
      text: "The code is clean.",
      declared: { needsFirstmate: "The pass is in; please also look at the header." },
    });
    expect(h.supervisor.moves.eligibility.moveWouldWaitFor("t1")).toEqual([
      "your first mate answers its independent review",
    ]);
  });

  it("shows no move on a started task when no other computer runs work", async () => {
    const h = setup(fakeCrewmate());
    const record = seedTask(h.tasks, {
      id: "t1",
      title: "Fix the meter",
      branch: "fm/task-t1",
      sessionFile: "/sessions/t1.jsonl",
      status: "completed",
    });
    expect(h.supervisor.moves.computerMoveFacts(record)).toEqual({});
    expect(await h.supervisor.moves.moveOptions("t1")).toEqual({
      ok: true,
      from: HERE.this,
      destinations: [],
    });
  });

  it("refuses a move to another provider before it reroutes anything", async () => {
    const copilot = { provider: "github-copilot", id: "gpt-5.1" };
    const crewmate = fakeCrewmate({ model: copilot });
    const h = setup(crewmate, {
      routedModel: copilot,
      movePick: (shape) =>
        shape.override_model_id === "xai/grok-5"
          ? undefined
          : shape.override_model_id === "github-copilot/gpt-5.1"
            ? copilot
            : { provider: "openai-codex", id: "gpt-6.1-sol" },
    });
    const queued = seedTask(h.tasks, { id: "queued", title: "Read the meter", status: "queued" });
    const elsewhere = seedTask(h.tasks, {
      id: "elsewhere",
      title: "Mend the meter",
      status: "completed",
      model: copilot,
      deviceId: MINI,
    });
    const { taskId } = await h.supervisor.intake.commission({
      title: "t",
      intent: intentOf("work"),
    });
    await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
    const record = h.tasks.get(taskId);

    expect(await h.supervisor.moves.requestMove("nope", { by: "captain" })).toEqual({
      ok: false,
      text: 'Unknown task "nope".',
    });
    const notStarted = await h.supervisor.moves.requestMove("queued", { by: "captain" });
    expect(notStarted).toEqual({
      ok: false,
      text: `${handle(queued)} is ${describeStatus(queued)}; only started work moves.`,
    });
    // Its conversation would reopen on a computer this app cannot reach (INF-3714, piece 2).
    expect(await h.supervisor.moves.requestMove("elsewhere", { by: "captain" })).toEqual({
      ok: false,
      text: `${handle(elsewhere)} stays where it runs: ${moveOutOfReach("the other computer")}`,
    });
    expect(
      await h.supervisor.moves.requestMove(taskId, { by: "firstmate", model: "xai/grok-5" }),
    ).toEqual({
      ok: false,
      text: `xai/grok-5 cannot take ${handle(record)} now, so it stays where it runs.`,
    });
    expect(
      await h.supervisor.moves.requestMove(taskId, {
        by: "firstmate",
        model: "github-copilot/gpt-5.1",
      }),
    ).toEqual({
      ok: false,
      text: `${handle(record)} already runs on github-copilot/gpt-5.1.`,
    });
    // A move asked mid-turn is taken and waits for the turn to end; what it
    // says then is taskMoves.computer.test.ts's.
    const asked = await h.supervisor.moves.requestMove(taskId, { by: "captain" });
    expect(asked.ok).toBe(true);
    expect(h.tasks.get(taskId)?.model).toBe("github-copilot/gpt-5.1");
    expect(crewmate.aborts).toEqual([]);
    await tick();
  });

  // A move routed without the task's pictures, so a task with a screenshot
  // could move to a model that takes text only and fail its next turn.
  it("moves a task whose brief carries pictures only to a model that reads them", async () => {
    vi.useRealTimers();
    // Three providers' models, each def as its catalog lists it; the one
    // that takes text only sits at the level the task asks for.
    const textOnly = { provider: "openrouter", id: "deepseek/deepseek-v4-pro" };
    const readsPictures = { provider: "xai", id: "grok-4.7" };
    const defs = new Map([
      [CODEX.id, { reasoning: true, input: ["text", "image"], contextWindow: 500_000 }],
      [textOnly.id, { reasoning: true, input: ["text"], contextWindow: 1_048_576 }],
      [readsPictures.id, { reasoning: true, input: ["text", "image"], contextWindow: 500_000 }],
    ]);
    const slots = (model: { id: string }) =>
      model.id === readsPictures.id ? (["medium"] as const) : (["high"] as const);
    const crewmate = fakeCrewmate();
    const h = setup(crewmate, {
      realRouter: (db) =>
        catalogLessRouter(db, [CODEX, textOnly, readsPictures], {
          capabilityFor: (ref) => defs.get(ref.id),
          slotsFor: slots,
        }),
    });
    const attachments = keepImages(randomUUID(), [{ ...pngImage, name: "dialog.png" }]);
    const words = "fix the dialog in this picture";
    const { taskId } = await h.supervisor.intake.commission({
      title: "Fix the dialog",
      intent: intentOf(words),
      attachments,
      shape: { intelligence: "high" },
    });
    // The captain's message attaches to the task once its spawn returns.
    h.tasks.capture.openAsk({ id: "dialog", text: words, attachments });
    h.tasks.capture.attachAsk("dialog", taskId, "tool:create_task");
    await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
    expect(h.sessionSpecs[0]?.model).toEqual(CODEX);

    // Off Codex, the one model left at its level takes text only, so the
    // move goes a level lower to the model that reads pictures.
    const plan = await h.supervisor.moves.planMove(taskId);
    expect(plan).toMatchObject({ choice: readsPictures });
    expect("preview" in plan && plan.preview.reasons).toContain(
      "skipped openrouter/deepseek/deepseek-v4-pro: the turn carries images and its def takes text only",
    );
  });

  it("says on the timeline and the feed when a move between turns cannot reopen the task", async () => {
    const copilot = { provider: "github-copilot", id: "gpt-5.1" };
    const crewmate = fakeCrewmate({ model: copilot });
    const h = setup(crewmate, {
      routedModel: copilot,
      movePick: () => ({ provider: "openai-codex", id: "gpt-6.1-sol" }),
    });
    const { taskId } = await h.supervisor.intake.commission({
      title: "t",
      intent: intentOf("work"),
    });
    await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
    crewmate.finishPrompt();
    await tick();
    h.sessions.open.mockRejectedValueOnce(new Error("Codex did not answer"));
    expect((await h.supervisor.moves.requestMove(taskId, { by: "captain" })).ok).toBe(true);
    await vi.waitFor(() =>
      expect(h.events).toContainEqual({
        type: "firstmate_note",
        text: "Task t could not move: Codex did not answer",
        taskId,
      }),
    );
    expect(h.tasks.timeline(taskId).map((event) => event.text)).toContain(
      "its move could not reopen it: Codex did not answer",
    );
    // The record names where it moved; it reopens there when next asked.
    expect(h.tasks.get(taskId)?.model).toBe("openai-codex/gpt-6.1-sol");
  });

  it("refuses a move to another provider for a task that names none to move off", async () => {
    const h = setup(fakeCrewmate());
    const record = seedTask(h.tasks, { id: "bare", title: "Check the meter", status: "completed" });
    expect(await h.supervisor.moves.requestMove("bare", { by: "firstmate" })).toEqual({
      ok: false,
      text: `${handle(record)} has no provider on its record to move off.`,
    });
  });

  /**
   * INF-3714's piece 2, approved by the captain ("Ask the first mate, and
   * stop the retry after three identical refusals"): a started task on a
   * computer that runs work moves in place to another model among that
   * computer's own sign-ins, so the sign-in card's Move and the first
   * mate's answer to a stuck task work there too. This Mac's own sign-ins
   * would pick Grok; only the Mac mini's sign-ins hold Claude.
   */
  describe("on a computer that runs work (INF-3714)", () => {
    const COPILOT = { provider: "github-copilot", id: "gpt-5.1" };
    const CLAUDE = { provider: "anthropic-claude", id: "claude-fable-5" };
    const GROK = { provider: "xai", id: "grok-5" };

    function onTheMini(reach: { ready: boolean; said: boolean }) {
      const moved = fakeCrewmate({ model: CLAUDE, sessionId: "s-moved-there" });
      const opened: SessionSpec[] = [];
      const factory = {
        backend: "pi" as const,
        controlProfile: PI_CONTROL_PROFILE,
        open: async (spec: SessionSpec) => {
          opened.push(spec);
          return moved;
        },
      };
      // What the Mac mini last said it serves: Copilot, where the task runs,
      // and Claude under its own account.
      const pool = {
        available: [COPILOT, CLAUDE],
        catalog: [],
        note: "Studio Mac mini's own sign-ins (github-copilot, anthropic-claude): 2 models",
        place: "Studio Mac mini",
        accounts: new Map([
          ["github-copilot", "mini-copilot"],
          ["anthropic-claude", "mini-claude"],
        ]),
        modelAccounts: new Map([
          ["github-copilot/gpt-5.1", "mini-copilot"],
          ["anthropic-claude/claude-fable-5", "mini-claude"],
        ]),
      };
      // A computer that has said nothing of its sign-ins serves an empty pool,
      // as PlacedAccounts.served builds it.
      const silent = {
        ...pool,
        available: [],
        accounts: new Map<string, string>(),
        modelAccounts: new Map<string, string>(),
      };
      const served = vi.fn(async () => (reach.said ? pool : silent));
      const machines = {
        computers: () => [MINI],
        ready: () => reach.ready,
        takesMoves: () => true,
        nameOf: (id: string) => NAMES[id],
        placeOf: (id: string) => ({ label: NAMES[id], where: `on ${NAMES[id]}` }),
        signInWait: () => undefined,
        folders: () => ({ work: "/work/there", sessions: "/sessions/there" }),
        factories: () => ({ pi: factory, claude: { ...factory, backend: "claude" as const } }),
        served,
        servingAccount: () => undefined,
        accountOf: () => undefined,
        cutOffOf: () => undefined,
        knows: () => false,
      } as unknown as CrewMachines;
      const selectForSpawn = vi.fn(() => "home-account");
      const h = setup(fakeCrewmate({ model: COPILOT }), {
        machines,
        routedModel: COPILOT,
        accounts: {
          selectForSpawn,
          reselectForResume: () => ({ changed: false }),
          labelOf: () => "Personal",
        },
        movePick: (_shape, options) =>
          (options.pool?.available ?? [GROK]).find(
            (model) => model.provider !== options.withoutProvider,
          ),
      });
      const record = seedTask(h.tasks, {
        id: "there",
        title: "Fix the meter",
        branch: "fm/task-there",
        sessionFile: "/sessions/there/s-there.jsonl",
        model: COPILOT,
        status: "completed",
        deviceId: MINI,
      });
      return { h, record, opened, moved, served, selectForSpawn };
    }

    it("moves it to a model that computer's own sign-ins serve, bound to its account there", async () => {
      const { h, record, opened, selectForSpawn } = onTheMini({ ready: true, said: true });
      const plan = await h.supervisor.moves.planMove(record.id);
      expect("refused" in plan ? plan.refused : plan.choice).toEqual(CLAUDE);
      const asked = await h.supervisor.moves.requestMove(record.id, {
        by: "firstmate",
        from: COPILOT.provider,
        offered: "anthropic-claude/claude-fable-5",
      });
      expect(asked).toEqual({
        ok: true,
        text: `Moving ${handle(record)} to claude-fable-5 on Claude; it keeps its key, branch and working copy.`,
      });
      await vi.waitFor(() => expect(opened).toHaveLength(1));
      expect(opened[0]).toMatchObject({ machine: MINI, model: CLAUDE });
      expect(opened[0]?.binding).toMatchObject({ accountId: "mini-claude" });
      // No account of this Mac's is chosen or recorded for it: the one rule
      // compares the Mac mini's own accounts, on its selector.
      expect(selectForSpawn).toHaveBeenCalledWith(
        record.id,
        CLAUDE.provider,
        { model: CLAUDE.id },
        MINI,
      );
      for (const call of selectForSpawn.mock.calls as unknown[][]) expect(call[3]).toBe(MINI);
      const after = h.tasks.get(record.id);
      expect(after?.model).toBe("anthropic-claude/claude-fable-5");
      expect(after?.accountId).toBeNull();
      expect(after?.deviceId).toBe(MINI);
      expect(h.tasks.timeline(record.id).map((event) => [event.actor, event.text])).toContainEqual([
        "firstmate",
        "your first mate switched it from gpt-5.1 to claude-fable-5 on Claude",
      ]);
    });

    it("refuses in words while that computer is out of reach or serves no other model", async () => {
      const away = onTheMini({ ready: false, said: true });
      expect(await away.h.supervisor.moves.requestMove(away.record.id, { by: "captain" })).toEqual({
        ok: false,
        text: `${handle(away.record)} stays where it runs: ${moveOutOfReach(NAMES[MINI] ?? "")}`,
      });
      const silent = onTheMini({ ready: true, said: false });
      expect(
        await silent.h.supervisor.moves.requestMove(silent.record.id, { by: "captain" }),
      ).toEqual({
        ok: false,
        text: `No other provider signed in on ${NAMES[MINI]} can take ${handle(silent.record)} now, so it stays on Copilot.`,
      });
      for (const { h, record, opened } of [away, silent]) {
        expect(opened).toEqual([]);
        expect(h.tasks.get(record.id)?.model).toBe("github-copilot/gpt-5.1");
      }
    });
  });
});

describe("CrewSupervisor", () => {
  // INF-849: a card left up after the task moved does nothing again.
  it("refuses a second Move from a card whose task already left that provider", async () => {
    const copilot = { provider: COPILOT_PROVIDER_ID, id: "gpt-5.1" };
    const crewmate = fakeCrewmate({ model: copilot });
    const { supervisor, tasks } = setup(crewmate, {
      routedModel: copilot,
      movePick: () => ({ provider: "openai-codex", id: "gpt-6.1-sol" }),
    });
    const { taskId } = await supervisor.intake.commission({ title: "t", intent: intentOf("work") });
    await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
    crewmate.finishPrompt();
    await tick();
    expect(await supervisor.moves.requestMove(taskId, { by: "captain", from: "xai" })).toEqual({
      ok: false,
      text: `${tasks.get(taskId)?.key} "t" already moved off Grok.`,
    });
  });

  // INF-849, the captain: "it's better if we can show "Move to <model>"" - a
  // click moves to the model its card named, or does not move.
  it("refuses a Move whose card named a model the app would no longer pick", async () => {
    const copilot = { provider: COPILOT_PROVIDER_ID, id: "gpt-5.1" };
    const crewmate = fakeCrewmate({ model: copilot });
    const { supervisor, tasks } = setup(crewmate, {
      routedModel: copilot,
      movePick: () => ({ provider: "openai-codex", id: "gpt-6.1-sol" }),
      modelName: (model) => (model.id === "gpt-6.1-sol" ? "GPT-6.1 Sol" : model.id),
    });
    const { taskId } = await supervisor.intake.commission({ title: "t", intent: intentOf("work") });
    await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
    crewmate.finishPrompt();
    await tick();
    expect(
      await supervisor.moves.requestMove(taskId, {
        by: "captain",
        from: COPILOT_PROVIDER_ID,
        offered: "xai/grok-5",
      }),
    ).toEqual({
      ok: false,
      text: `${tasks.get(taskId)?.key} "t" did not move: the app would now pick GPT-6.1 Sol, not the model its card offered.`,
    });
    expect(tasks.get(taskId)?.model).toBe(`${COPILOT_PROVIDER_ID}/gpt-5.1`);
  });

  // INF-849: "A turn is never cut short" - a move asked for mid-turn waits
  // for the turn to end; from a Claude conversation, which Pi cannot reopen,
  // the crewmate starts a new conversation told it moved.
  it("moves a crewmate mid-turn once its turn ends, and tells a new conversation it moved", async () => {
    const claude = { provider: CLAUDE_PROVIDER_ID, id: "claude-fable-5" };
    const codex = { provider: "openai-codex", id: "gpt-6.1-sol" };
    const crewmate = fakeCrewmate({
      model: claude,
      sessionId: "0f3a2c1e-5b6d-4e7f-8a9b-0c1d2e3f4a5b",
      resume: { backend: "claude", sessionId: "0f3a2c1e-5b6d-4e7f-8a9b-0c1d2e3f4a5b" },
    });
    const moved = fakeCrewmate({
      model: codex,
      sessionId: "s-moved",
      resume: { backend: "pi", sessionFile: "/tmp/s-moved.jsonl" },
    });
    const { supervisor, tasks, specs, sessionSpecs } = setup(crewmate, {
      routedModel: claude,
      crewmates: [moved],
      movePick: (shape) =>
        shape.override_model_id === "openai-codex/gpt-6.1-sol" ? codex : undefined,
    });
    const { taskId } = await supervisor.intake.commission({ title: "t", intent: intentOf("work") });
    await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
    const asked = await supervisor.moves.requestMove(taskId, {
      by: "firstmate",
      model: "openai-codex/gpt-6.1-sol",
    });
    expect(asked.ok).toBe(true);
    expect(asked.text).toContain("once its crewmate's turn ends");
    expect(specs).toHaveLength(1);
    expect(crewmate.aborts).toEqual([]);
    crewmate.finishPrompt();
    await vi.waitFor(() => expect(specs).toHaveLength(2));
    // The next message reaches the new conversation after what it is told first.
    await supervisor.steer.steerCrewmate(taskId, "carry on");
    await vi.waitFor(() => expect(moved.promptCalls.length).toBeGreaterThan(0));
    expect(moved.promptCalls[0]).toContain("carry on");
    expect(specs.at(-1)).toMatchObject({ model: codex });
    const shape = sessionSpecs.at(-1)?.shape;
    expect(shape?.turns === "rolling" && shape.record.resume).toBe(undefined);
    expect(moved.promptCalls[0]).toContain(
      "your task moved to Codex, which cannot reopen a conversation another provider held",
    );
    // INF-1288: moving creates a second association, not a rewritten history.
    expect(tasks.archive.sessions(taskId)).toMatchObject([
      {
        conversation: crewmate.sessionId,
        provider: claude.provider,
        model: claude.id,
        began: "start",
        current: false,
      },
      {
        conversation: moved.sessionId,
        provider: codex.provider,
        model: codex.id,
        began: "move",
        current: true,
      },
    ]);
    expect(tasks.get(taskId)?.model).toBe("openai-codex/gpt-6.1-sol");
    expect(tasks.timeline(taskId).map((event) => [event.actor, event.text])).toContainEqual([
      "firstmate",
      "your first mate switched it from claude-fable-5 to gpt-6.1-sol on Codex",
    ]);
  });
});

/**
 * INF-13042 (INF-13035's plan, part 1): a task the work service on this
 * computer handed to the first mate arriving here reopens from its own
 * conversation file, and only a file that cannot be read here opens a new one.
 */
describe("a task this computer's work service handed over", () => {
  const resumes = (spec: SessionSpec | undefined) =>
    spec?.shape.turns === "rolling" ? spec.shape.record.resume !== undefined : false;
  async function handedOver(open: (spec: SessionSpec) => Promise<FakeCrewmate>) {
    const machines = {
      ...computers().machines,
      placeOf: (id: string) => ({ label: NAMES[id], where: `on ${NAMES[id]}`, who: NAMES[id] }),
    } as CrewMachines;
    const h = setup(fakeCrewmate(), { machines, open });
    const repo = seedProject(h.db, {
      ...{ id: "meter", name: "meter", setupKind: "init" },
      path: join(h.paths.fleetDir, "meter"),
    });
    started({ ...h, repo, moveIn: vi.fn() }, "t1");
    h.tasks.placement.setComputerMove(
      "t1",
      move({ from: MINI, to: RUNS_ON_THIS_MAC, phase: "retiring", preparing: true, joined: true }),
    );
    await h.supervisor.moves.driveComputerMoves();
    const notices = () =>
      h.inbox.pending("t1").filter((row) => row.facts?.kind === "work-handed-over");
    return { h, notices };
  }

  it("reopens from its own file, telling its crewmate once", async () => {
    const reopened = fakeCrewmate();
    const { h, notices } = await handedOver(async () => reopened);
    await vi.waitFor(() => expect(h.tasks.get("t1")?.shape?.computer_move).toBeUndefined());
    expect(h.sessions.open).toHaveBeenCalledTimes(1);
    expect(resumes(h.sessionSpecs[0])).toBe(true);
    // Its working copy is the one its dependencies were installed in.
    expect(h.workspace.installDependencies).not.toHaveBeenCalled();
    expect(notices().map((row) => row.facts)).toEqual([
      { kind: "work-handed-over", running: false },
    ]);
    expect(reopened.promptCalls).toHaveLength(0);
  });

  it("opens a new conversation told what changed when its file cannot reopen here", async () => {
    const reopened = fakeCrewmate();
    const { h, notices } = await handedOver(async (spec) => {
      if (resumes(spec)) throw new Error("This conversation's file cannot be read here.");
      return reopened;
    });
    await vi.waitFor(() => expect(h.tasks.get("t1")?.shape?.computer_move?.restartFrom).toBe("t1"));
    await h.supervisor.moves.driveComputerMoves();
    await vi.waitFor(() => expect(h.tasks.get("t1")?.shape?.computer_move).toBeUndefined());
    expect(resumes(h.sessionSpecs.at(-1))).toBe(false);
    // Its next turn opens told why its conversation is new.
    await h.supervisor.steer.steerCrewmate("t1", "Check the header too.");
    await vi.waitFor(() => expect(reopened.promptCalls).toHaveLength(1));
    expect(reopened.promptCalls[0]).toContain(
      "your first mate moved to this computer, the computer your task already ran on",
    );
    expect(notices()).toEqual([]);
  });
});
