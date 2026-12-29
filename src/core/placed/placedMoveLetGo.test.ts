import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  adoptHere,
  api,
  commit,
  computerAccount,
  gate,
  gitProject,
  MODEL,
  model,
  PROVIDER,
  placedWorldHooks,
  world,
} from "../../../tests/helpers/placedWorld";
import { git } from "../workspace/git";
import { WorkspaceService } from "../workspace/workspaceService";
import { accountKeyOn } from "./placedAccounts";

// Intent: INF-13309's finding 4, the captain's pick "Start a task now to build it": "A move
// finishes once the crewmate's conversation on the old computer is let go, instead of failing
// on it." Since Dec 7 every move off a computer that runs work that ended, but three, failed
// with "The task's conversation there is still held here." A Claude crewmate's client ends
// when the move lets its conversation go there, and that computer tells the home so
// (`ClaudeRollingSession.streamEnded`, a background_work_changed with no count); the home took
// that as a turn it did not follow and opened the conversation there again. Both sides are
// real here: the home, the computer, and git on each.

// Integration budget (docs/test-cohorts.md, "Budgets"): real git on both sides, as
// placedWorkingCopies.test.ts, whose budget this takes.
vi.setConfig({ testTimeout: 25_000 });

// As placedWorkingCopies.test.ts: git here runs at this run's own priority, since this file
// is about a placed task's move, not the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

placedWorldHooks({ now: () => Date.now(), reset: () => {} });

/**
 * The rule (docs/helper.md, "The work crossing"): while a task's work crosses
 * off a computer that runs work, nothing that computer sends reopens the
 * task's conversation on it, at any step of the move; after a move that does
 * not finish its next event is taken there again, right after the last one
 * the home took, and after the move commits it is refused. A bounded check:
 * one case for each step where that computer can speak during a move home,
 * and a move home that fails either before its commit or at it, every one of
 * them run on the real home and computer.
 */
type Step =
  | "pack"
  | "unpack here"
  | "after the commit"
  | "after a move that did not finish"
  | "after a move whose commit failed";

async function movingHome(step: Step) {
  const project = await gitProject();
  const at = await world(() => project.forge(Buffer.from("")), {
    runsHere: true,
    signedInTo: [computerAccount("acct_placed_there", PROVIDER)],
    served: [{ accountId: "acct_placed_there", models: [{ provider: PROVIDER, id: MODEL }] }],
  });
  const home = at.home();
  const { repo } = await adoptHere(home.repos, project.home);
  model([{ text: "Started on the footer." }]);
  await at.start("t-let-go", "Make the footer blue.", repo.id);
  await expect.poll(() => home.tasks.get("t-let-go")?.activity).toBe("idle");
  const there = at.folders("t-let-go").work;
  writeFileSync(join(there, "footer.html"), "<footer>blue</footer>\n");
  const tip = await commit(there, "feat: a blue footer");
  // The next event that computer numbers for the conversation the move let go: its client ended.
  const numbered = () =>
    (
      JSON.parse(readFileSync(join(at.folders("t-let-go").root, "state.json"), "utf8")) as {
        seq: number;
      }
    ).seq;
  const said: Array<"taken" | string> = [];
  // Taken is the home's answer that it holds that computer's events through this one, so that
  // computer sends on from the next; a lower answer has it send this one again, and it is stuck.
  const say = async (seq = numbered() + 1) =>
    home.placed
      .answer(at.deviceId, "inf:work:events", {
        task: "t-let-go",
        events: [{ seq, at: Date.now(), event: { type: "background_work_changed" } }],
      })
      .then(
        ({ through }) => said.push(through === seq ? "taken" : `left at ${through}`),
        (caught: unknown) => said.push(caught instanceof Error ? caught.message : String(caught)),
      );
  const crossing = () => home.supervisor.moves.isCrossing("t-let-go");
  const atCrossing: boolean[] = [];
  const sayWhileCrossing = async () => {
    atCrossing.push(crossing());
    await say();
  };
  if (step === "pack") {
    const moveOut = home.placed.moveOut.bind(home.placed);
    vi.spyOn(home.placed, "moveOut").mockImplementation(async (...args) => {
      await sayWhileCrossing();
      return moveOut(...args);
    });
  }
  const createTaskWorktree = WorkspaceService.prototype.createTaskWorktree;
  if (step === "unpack here" || step === "after a move that did not finish")
    vi.spyOn(WorkspaceService.prototype, "createTaskWorktree").mockImplementation(async function (
      this: WorkspaceService,
      ...args
    ) {
      if (step === "after a move that did not finish") throw new Error("this disk is full");
      await sayWhileCrossing();
      return createTaskWorktree.apply(this, args);
    });
  // SQLite's own words for a write refused on a full disk (SQLITE_FULL).
  if (step === "after a move whose commit failed")
    vi.spyOn(home.tasks.placement, "commitComputerMove").mockImplementation(() => {
      throw new Error("database or disk is full");
    });
  const afterCommit = numbered() + 1;
  expect(
    await home.supervisor.moves.requestComputerMove("t-let-go", RUNS_ON_THIS_MAC, "captain"),
  ).toMatchObject({ ok: true });
  await expect
    .poll(() => home.tasks.get("t-let-go")?.shape?.computer_move, { timeout: 15_000 })
    .toBeUndefined();
  return { at, home, tip, said, say, atCrossing, afterCommit };
}

describe("a task moving off a computer that runs work", () => {
  // The workspace spy is on the class every world here shares.
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each<Step>(["pack", "unpack here"])(
    "moves home with its work when that computer says its client ended at the move's %s",
    async (step) => {
      const { home, tip, said, atCrossing } = await movingHome(step);

      expect(atCrossing).toEqual([true]);
      expect(said).toEqual([expect.stringContaining("move to another computer holds its stay")]);
      expect(home.tasks.get("t-let-go")?.deviceId ?? null).toBeNull();
      const here = home.tasks.get("t-let-go")?.worktreeDir ?? "";
      expect(await git(here, ["rev-parse", "HEAD"])).toBe(tip);
      const lines = home.tasks.timeline("t-let-go").map((event) => event.text);
      expect(lines).toContain(
        "the captain moved it from Mac mini to this computer; it keeps its key, branch, working copy and files",
      );
      expect(lines.filter((text) => text.includes("did not finish"))).toEqual([]);
    },
  );

  it("refuses what that computer says after the move committed", async () => {
    const { home, said, say, afterCommit } = await movingHome("after the commit");

    expect(home.tasks.get("t-let-go")?.deviceId ?? null).toBeNull();
    await say(afterCommit);
    expect(said).toHaveLength(1);
    expect(said[0]).not.toBe("taken");
    expect(home.tasks.get("t-let-go")?.deviceId ?? null).toBeNull();
  });

  // The commit's case is INF-15993's: the home's place was set aside before the commit, so a
  // commit that threw left that computer's next event unread.
  it.each<[Step, string]>([
    ["after a move that did not finish", "this disk is full"],
    ["after a move whose commit failed", "database or disk is full"],
  ])("takes what that computer says next where it left off %s", async (step, reason) => {
    const { at, home, said, say } = await movingHome(step);

    expect(home.tasks.get("t-let-go")?.deviceId).toBe(at.deviceId);
    const lines = home.tasks.timeline("t-let-go").map((event) => event.text);
    expect(lines.some((text) => text.includes(`did not finish: ${reason}`))).toBe(true);
    await say();
    expect(said).toEqual(["taken"]);
    expect(home.tasks.get("t-let-go")?.deviceId).toBe(at.deviceId);
  });
  // A move asked on a computer whose Claude account ran out failed with "still held here": once
  // the move let the conversation go, the home's own run-out switch to another of that
  // computer's accounts opened it there again (ClaudeRunoutMoves.sync, then switchTaskAccount).
  it("refuses the run-out account switch while the work crosses, and moves home", async () => {
    const project = await gitProject();
    const accounts = ["acct_ran_out", "acct_with_room"];
    const at = await world(() => project.forge(Buffer.from("")), {
      runsHere: true,
      signedInTo: accounts.map((id) => computerAccount(id, PROVIDER)),
      served: accounts.map((accountId) => ({
        accountId,
        models: [{ provider: PROVIDER, id: MODEL }],
      })),
    });
    const home = at.home();
    const { repo } = await adoptHere(home.repos, project.home);
    model([{ text: "Started on the footer." }]);
    await at.start("t-ran-out", "Make the footer blue.", repo.id);
    await expect.poll(() => home.tasks.get("t-ran-out")?.activity).toBe("idle");
    const there = at.folders("t-ran-out").work;
    writeFileSync(join(there, "footer.html"), "<footer>blue</footer>\n");
    const tip = await commit(there, "feat: a blue footer");

    const switched: Array<{ crossing: boolean; ok: boolean; refused: string }> = [];
    const moveOut = home.placed.moveOut.bind(home.placed);
    vi.spyOn(home.placed, "moveOut").mockImplementation(async (...args) => {
      const crossing = home.supervisor.moves.isCrossing("t-ran-out");
      const { ok, said } = await home.supervisor.moves.switchAccount(
        "t-ran-out",
        accountKeyOn(at.deviceId, "acct_with_room"),
        { fromLabel: "acct_ran_out" },
      );
      switched.push({ crossing, ok, refused: said.m });
      return moveOut(...args);
    });
    expect(
      await home.supervisor.moves.requestComputerMove("t-ran-out", RUNS_ON_THIS_MAC, "captain"),
    ).toMatchObject({ ok: true });
    await expect
      .poll(() => home.tasks.get("t-ran-out")?.shape?.computer_move, { timeout: 15_000 })
      .toBeUndefined();

    expect(switched).toEqual([{ crossing: true, ok: false, refused: "crewmateSwitchMoving" }]);
    expect(home.tasks.get("t-ran-out")?.deviceId ?? null).toBeNull();
    const here = home.tasks.get("t-ran-out")?.worktreeDir ?? "";
    expect(await git(here, ["rev-parse", "HEAD"])).toBe(tip);
    const lines = home.tasks.timeline("t-ran-out").map((event) => event.text);
    expect(lines.filter((text) => text.includes("did not finish"))).toEqual([]);
  });

  // INF-13309's care list for finding 4: "The hold may guard a real case, a turn still running
  // there. The move waits for it and never cuts it."
  it("waits for a turn still running on that computer, never cuts it, and moves once it ends", async () => {
    const project = await gitProject();
    const at = await world(() => project.forge(Buffer.from("")), {
      runsHere: true,
      signedInTo: [computerAccount("acct_placed_there", PROVIDER)],
      served: [{ accountId: "acct_placed_there", models: [{ provider: PROVIDER, id: MODEL }] }],
    });
    const home = at.home();
    const { repo } = await adoptHere(home.repos, project.home);
    const turn = gate();
    model([{ held: turn.held, text: "The footer is blue now." }]);
    await at.start("t-in-turn", "Make the footer blue.", repo.id);
    await expect.poll(() => api.openRequests()).toBe(1);

    const moveOut = vi.spyOn(home.placed, "moveOut");
    expect(
      await home.supervisor.moves.requestComputerMove("t-in-turn", RUNS_ON_THIS_MAC, "captain"),
    ).toMatchObject({ ok: true });
    // One whole pass of the move, awaited to its end, while the turn still runs there.
    await home.supervisor.moves.runComputerMove("t-in-turn");
    await expect.poll(() => home.supervisor.moves.isCrossing("t-in-turn")).toBe(false);
    expect(home.tasks.get("t-in-turn")?.deviceId).toBe(at.deviceId);
    // This Mac waits for the turn itself: it never asks that computer to pack mid-turn, so the
    // waiting move carries no pack refusal.
    expect(moveOut).not.toHaveBeenCalled();
    const waiting = home.tasks.get("t-in-turn")?.shape?.computer_move;
    expect(waiting).toMatchObject({ phase: "waiting" });
    expect(waiting?.problem).toBeUndefined();
    expect(api.openRequests()).toBe(1);

    turn.open();
    await expect
      .poll(
        async () => {
          await home.supervisor.moves.driveComputerMoves();
          return home.tasks.get("t-in-turn")?.shape?.computer_move;
        },
        { timeout: 15_000 },
      )
      .toBeUndefined();
    expect(home.tasks.get("t-in-turn")?.deviceId ?? null).toBeNull();
    const lines = home.tasks.timeline("t-in-turn").map((event) => event.text);
    expect(lines.filter((text) => text.includes("did not finish"))).toEqual([]);
  });
});
