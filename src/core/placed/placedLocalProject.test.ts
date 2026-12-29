import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { commit, listed, model, placedWorldHooks, world } from "../../../tests/helpers/placedWorld";
import { CONTRACT_CHANGES, ComputerBehindError } from "../connection/contractChanges";
import { git } from "../workspace/git";
import { keptRefFor } from "../workspace/workspaceService";

/**
 * A task of a project with no origin, kept on the home alone, that runs on
 * a computer that runs work (`tests/helpers/placedWorld.ts`;
 * docs/helper.md, "Its working copies"): its history crosses there from the
 * home, and its branch and kept work come back to the project's folder here.
 */

// Integration budget (docs/test-cohorts.md, "Budgets"): real git on the
// computer and here. Its slowest case takes 4.0 s alone on a Mac, two
// projects' worth of seeds, merges and keeps across the connection, so its
// budget is about six times that, rounded up.
vi.setConfig({ testTimeout: 25_000 });

// This file is about a project's history crossing, not the clamp below the
// UI (utilityQos.test.ts holds it), so its git runs at this run's own priority.
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

placedWorldHooks({ now: () => Date.now(), reset: () => {} });

describe("a task of a project with no origin on a computer that runs work", () => {
  // INF-15297's approved plan, part B (an outside request): a project with no
  // origin runs its tasks on a computer that runs work. Its history crosses
  // as a bundle of only the commits that computer lacks, into a repository
  // there kept by project; the branch comes home and merges here, and a
  // closed task's kept work lands in the project's folder here.
  it("runs a project with no origin there from this Mac's main, merges its branch here, sends only the commits it lacks next time, and keeps closed work in the project here", async () => {
    const at = await world();
    const home = at.home();
    const { repo } = await home.repos.setup({ kind: "init", name: "notes" });
    const main = await git(repo.path, ["rev-parse", "main"]);
    const seeds: { have?: unknown; sha: string; project?: unknown }[] = [];
    const pieces: string[] = [];
    const ask = home.devices.ask.bind(home.devices);
    vi.spyOn(home.devices, "ask").mockImplementation(((deviceId, channel, args, options) => {
      const answer = ask(deviceId, channel, args, options);
      if (channel !== "inf:working-copy:seed") return answer;
      const piece = (args as [{ piece?: { data: string } }])[0].piece;
      if (piece) pieces.push(piece.data);
      else
        return answer.then((asked) => {
          seeds.push({
            ...(args as [{ sha: string; project?: unknown }])[0],
            ...(asked as object),
          });
          return asked;
        });
      return answer;
    }) as typeof home.devices.ask);

    model([{ text: "Started on the list." }]);
    await at.start("t-list", "Write the list.", repo.id);
    await expect.poll(() => home.tasks.get("t-list")?.activity).toBe("idle");
    const work = at.folders("t-list").work;
    expect(await git(work, ["rev-parse", "HEAD"])).toBe(main);
    expect(seeds).toEqual([
      expect.objectContaining({ sha: main, project: { local: repo.id, branch: "main" } }),
    ]);
    expect(listed(join(at.dataDir, "repos"))).toEqual([`local-${repo.id}`]);
    expect(
      await git(join(at.dataDir, "repos", `local-${repo.id}`), ["rev-parse", "refs/heads/main"]),
    ).toBe(main);
    expect(home.tasks.timeline("t-list").map((event) => event.text)).toContain(
      `a new working copy was made on Mac mini, starting from main (${main.slice(0, 7)})`,
    );

    writeFileSync(join(work, "list.md"), "- milk\n");
    const tip = await commit(work, "docs: the list");
    const settled = await home.supervisor.settling.settle.settleTaskDetailed(
      "t-list",
      "land",
      undefined,
      undefined,
      "captain",
    );
    expect(settled.text).toBe('Merged "website" into main.');
    expect(await git(repo.path, ["rev-parse", "main"])).toBe(tip);

    // Main moves on here; the next task starts from it, and that computer
    // already holds the first task's commit, so only the new one crosses.
    writeFileSync(join(repo.path, "todo.md"), "- call\n");
    const next = await commit(repo.path, "docs: a todo");
    pieces.length = 0;
    model([{ text: "Started on the todo." }]);
    await at.start("t-todo", "Sort the todo.", repo.id);
    await expect.poll(() => home.tasks.get("t-todo")?.activity).toBe("idle");
    const second = at.folders("t-todo").work;
    expect(await git(second, ["rev-parse", "HEAD"])).toBe(next);
    expect(seeds[1]).toMatchObject({ sha: next, outcome: "need" });
    expect(seeds[1]?.have).toContain(tip);
    // The bundle that crossed needs the merged task's commit, which that
    // computer holds, so only the new commit after it crossed.
    const bundle = Buffer.concat(pieces.map((data) => Buffer.from(data, "base64")));
    const header = bundle.subarray(0, bundle.indexOf("\n\n")).toString("utf8").split("\n");
    expect(header.filter((line) => line.startsWith("-")).map((line) => line.slice(1, 41))).toEqual([
      tip,
    ]);

    writeFileSync(join(second, "todo.md"), "- call\n- write\n");
    await home.supervisor.sessions.interruptCrewmate("t-todo", "cancel");
    await expect.poll(() => home.tasks.get("t-todo")?.workspaceState).toBe("removed");
    expect(existsSync(second)).toBe(false);
    const kept = await git(repo.path, ["rev-parse", keptRefFor("t-todo")]);
    expect(await git(repo.path, ["show", `${kept}:todo.md`])).toBe("- call\n- write");
  });

  // The same plan's every setup: a computer on a version from before a
  // project's history could cross is asked to update, and nothing is made there.
  it("asks a computer from before a project with no origin could cross to update, making nothing there", async () => {
    const at = await world(undefined, {
      changes: CONTRACT_CHANGES.names.filter((change) => change !== "local-project-seed"),
    });
    const home = at.home();
    const { repo } = await home.repos.setup({ kind: "init", name: "notes" });
    const refused = await home.placed.prepare(at.deviceId, "t-old", repo.id).catch((e) => e);
    expect(refused).toBeInstanceOf(ComputerBehindError);
    expect(refused.message).toBe(
      "Mac mini must be updated before it can run tasks of notes, which is kept on this computer only.",
    );
    expect(at.ordered.filter((channel) => channel.startsWith("inf:working-copy:"))).toEqual([]);
    expect(at.holds()).toEqual({ tasks: [], workingCopies: [] });
  });
});
