import {
  appendFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { describe, expect, it, vi } from "vitest";
import {
  adoptHere,
  commit,
  computerAccount,
  gate,
  gitProject,
  listed,
  MODEL,
  model,
  PROVIDER,
  placedWorldHooks,
  world,
} from "../../../tests/helpers/placedWorld";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { GitEndpoint } from "../forge/gitEndpoint/gitEndpoint";
import { crewmateSessionsDir } from "../paths";
import { git } from "../workspace/git";
import { awayCopyRefFor } from "../workspace/workspaceService";
import { NO_PLACED_TASK } from "./placedWork";

/**
 * A task that moves between computers that run work (`tests/helpers/placedWorld.ts`):
 * the copies it leaves behind, one that is out of reach, and a close that finds a copy kept there.
 * The rest of a placed task's working copy is in `placedWorkingCopies.test.ts`.
 */

// Integration budget (docs/test-cohorts.md, "Budgets"): real git on the
// computer and here, with git unclamped as below. On the Linux check the
// slowest test took 4.9 s at its fastest of three runs of this file alone,
// so its budget is five times that, rounded up. A poll waits for work that
// crosses the connection and runs git on both sides - a closed task's
// working copy kept, brought home and deleted took 0.46 s alone and 1.7 s
// with sixteen copies of this file running at once - so it waits for the
// rest of the test's budget, never Vitest's 1 s (tests/helpers/waitWindow.ts).
vi.setConfig({ testTimeout: 25_000 });

// On a Mac the product runs every git below the UI (`taskpolicy -c
// utility`, utilityQos.ts), where it yields to every busier process. A case
// here runs up to about a hundred gits one after another, so on a Mac
// loaded by other runs it waited on that load rather than its own work and
// ran past its budget. This file is about placed tasks, not that clamp
// (utilityQos.test.ts holds it), so its git runs as on a Mac without
// taskpolicy, at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

placedWorldHooks({ now: () => Date.now(), reset: () => {} });

describe("a task that moves between computers that run work", () => {
  // INF-1713, and review INF-1772 R11: a move's copies are retired through
  // the real working copies on both sides, a computer the task ran on takes
  // it again, and what the copy it left asks after is refused here.
  it("moves a started task home and there again with its work, removing each copy it left, and refuses what a copy it left asks after", async () => {
    const project = await gitProject();
    // The computer is signed in to the account that serves the task's model, so it can take it back.
    const at = await world(() => project.forge(Buffer.from("")), {
      runsHere: true,
      signedInTo: [computerAccount("acct_placed_there", PROVIDER)],
      served: [{ accountId: "acct_placed_there", models: [{ provider: PROVIDER, id: MODEL }] }],
    });
    const home = at.home();
    const { repo } = await adoptHere(home.repos, project.home);
    model([{ text: "Started on the footer." }]);
    await at.start("t-move", "Make the footer blue.", repo.id);
    const there = at.folders("t-move").work;
    await expect.poll(() => home.tasks.get("t-move")?.activity).toBe("idle");
    writeFileSync(join(there, "footer.html"), "<footer>blue</footer>\n");
    const tip = await commit(there, "feat: a blue footer");
    writeFileSync(join(there, "notes.txt"), "still thinking\n");
    const settled = async () => {
      await expect
        .poll(() => home.tasks.get("t-move")?.shape?.computer_move, { timeout: 15_000 })
        .toBeUndefined();
    };

    expect(
      await home.supervisor.moves.requestComputerMove("t-move", RUNS_ON_THIS_MAC, "captain"),
    ).toMatchObject({ ok: true });
    await settled();
    const here = home.tasks.get("t-move")?.worktreeDir ?? "";
    expect(home.tasks.get("t-move")?.deviceId ?? null).toBeNull();
    expect(await git(here, ["rev-parse", "HEAD"])).toBe(tip);
    expect(readFileSync(join(here, "notes.txt"), "utf8")).toBe("still thinking\n");
    await expect.poll(() => existsSync(there)).toBe(false);
    expect(at.holds().workingCopies).not.toContain("t-move");
    // The conversation it left there is closed: what it asks after is not this Mac's to answer.
    await expect(
      home.placed.answer(at.deviceId, "inf:work:report", {
        task: "t-move",
        callId: "call-stale",
        text: "Done there.",
      }),
    ).rejects.toThrow(NO_PLACED_TASK);

    // There again: the computer it ran on takes it, from a bundle, since the
    // project's origin is a folder of this Mac; the copy here goes.
    writeFileSync(join(here, "notes.txt"), "thought it through\n");
    expect(
      await home.supervisor.moves.requestComputerMove("t-move", at.deviceId, "captain"),
    ).toMatchObject({ ok: true });
    await settled();
    expect(home.tasks.get("t-move")?.deviceId).toBe(at.deviceId);
    const again = at.folders("t-move").work;
    expect(await git(again, ["rev-parse", "HEAD"])).toBe(tip);
    expect(readFileSync(join(again, "notes.txt"), "utf8")).toBe("thought it through\n");
    // Review INF-1772 round 2 R12: it never clones this Mac's folder there.
    expect(listed(join(at.dataDir, "repos"))).toContain(`local-${repo.id}`);
    await expect.poll(() => existsSync(here)).toBe(false);

    // Home once more: the copy there, in a repository that began empty, goes too.
    expect(
      await home.supervisor.moves.requestComputerMove("t-move", RUNS_ON_THIS_MAC, "captain"),
    ).toMatchObject({ ok: true });
    await settled();
    expect(home.tasks.get("t-move")?.deviceId ?? null).toBeNull();
    const last = home.tasks.get("t-move")?.worktreeDir ?? "";
    expect(readFileSync(join(last, "notes.txt"), "utf8")).toBe("thought it through\n");
    await expect.poll(() => existsSync(again)).toBe(false);
    expect(at.holds().workingCopies).not.toContain("t-move");
    expect(home.tasks.timeline("t-move").at(-1)?.text).toBe(
      "the working copy it left on Mac mini was removed",
    );
  });

  it("carries the branches a task created through each computer's git endpoint home and there again", async () => {
    const endpoint = (name: string) =>
      GitEndpoint.open({
        keysDir: join(scratchDir(`infinitary-${name}-endpoint-`), "keys"),
        createdFile: join(scratchDir(`infinitary-${name}-endpoint-`), "created.json"),
        hosts: () => [],
        signInFor: async () => undefined,
        ownedBranches: () => [],
        log: () => {},
      });
    const atHome = await endpoint("home");
    const thereEndpoint = await endpoint("computer");
    try {
      const project = await gitProject();
      const at = await world(() => project.forge(Buffer.from("")), {
        runsHere: true,
        signedInTo: [computerAccount("acct_placed_there", PROVIDER)],
        served: [{ accountId: "acct_placed_there", models: [{ provider: PROVIDER, id: MODEL }] }],
        homeCrew: { gitCreated: atHome },
        computerGitCreated: thereEndpoint,
      });
      const home = at.home();
      const { repo } = await adoptHere(home.repos, project.home);
      model([{ text: "Started on the footer." }]);
      await at.start("t-move", "Make the footer blue.", repo.id);
      await expect.poll(() => home.tasks.get("t-move")?.activity).toBe("idle");
      const settled = async () => {
        await expect
          .poll(() => home.tasks.get("t-move")?.shape?.computer_move, { timeout: 15_000 })
          .toBeUndefined();
      };
      // What its pushes made there, as that computer's endpoint keeps it.
      thereEndpoint.carryCreated("t-move", { "github.com/o/r": ["tmp/check-there"] });

      expect(
        await home.supervisor.moves.requestComputerMove("t-move", RUNS_ON_THIS_MAC, "captain"),
      ).toMatchObject({ ok: true });
      await settled();
      expect(atHome.createdBy("t-move")).toEqual({ "github.com/o/r": ["tmp/check-there"] });
      expect(atHome.createdBy("t-other")).toEqual({});

      // One more made here, then there again: both go with it.
      atHome.carryCreated("t-move", { "github.com/o/r": ["tmp/check-here"] });
      expect(
        await home.supervisor.moves.requestComputerMove("t-move", at.deviceId, "captain"),
      ).toMatchObject({ ok: true });
      await settled();
      expect(home.tasks.get("t-move")?.deviceId).toBe(at.deviceId);
      expect(thereEndpoint.createdBy("t-move")).toEqual({
        "github.com/o/r": ["tmp/check-there", "tmp/check-here"],
      });
    } finally {
      atHome.close();
      thereEndpoint.close();
    }
  });

  it("moves a started task home off a computer out of reach from what this Mac holds, and keeps the copy it left there once it is back", async () => {
    // INF-4835, the captain: "Continue the same task there from what your
    // main Mac holds, after saying what stays behind".
    const project = await gitProject();
    const at = await world(() => project.forge(Buffer.from("")), {
      runsHere: true,
      signedInTo: [computerAccount("acct_placed_there", PROVIDER)],
      served: [{ accountId: "acct_placed_there", models: [{ provider: PROVIDER, id: MODEL }] }],
    });
    const home = at.home();
    const { repo } = await adoptHere(home.repos, project.home);
    model([{ text: "Started on the footer." }]);
    await at.start("t-gone", "Make the footer blue.", repo.id);
    const there = at.folders("t-gone").work;
    await expect.poll(() => home.tasks.get("t-gone")?.activity).toBe("idle");
    const branch = home.tasks.get("t-gone")?.branch ?? "";
    // Its turn's end brought its branch home, and the record says which commit.
    await expect
      .poll(() => home.tasks.get("t-gone")?.shape?.home_copy?.sha)
      .toBe(await git(there, ["rev-parse", "HEAD"]));
    writeFileSync(join(there, "footer.html"), "<footer>blue</footer>\n");
    const tip = await commit(there, "feat: a blue footer");
    await home.placed.bringBranchHome("t-gone");
    expect(home.tasks.get("t-gone")?.shape?.home_copy?.sha).toBe(tip);
    // Work only that computer holds: a later commit and an edit not committed.
    writeFileSync(join(there, "header.html"), "<header></header>\n");
    await commit(there, "feat: a header only there");
    writeFileSync(join(there, "notes.txt"), "still thinking\n");

    await home.drop();
    await expect.poll(() => home.devices.inReach(at.deviceId)).toBe(false);
    const options = await home.supervisor.moves.moveOptions("t-gone");
    expect(options).toMatchObject({ ok: true });
    expect(options.ok && options.leftBehind).toContain(
      `It continues from commit ${tip.slice(0, 7)}`,
    );
    expect(
      await home.supervisor.moves.requestComputerMove("t-gone", RUNS_ON_THIS_MAC, "captain"),
    ).toMatchObject({ ok: false });
    expect(
      await home.supervisor.moves.requestComputerMove(
        "t-gone",
        RUNS_ON_THIS_MAC,
        "captain",
        [],
        true,
      ),
    ).toMatchObject({ ok: true });
    await expect
      .poll(() => home.tasks.get("t-gone")?.shape?.computer_move, { timeout: 15_000 })
      .toBeUndefined();
    const here = home.tasks.get("t-gone")?.worktreeDir ?? "";
    expect(home.tasks.get("t-gone")?.deviceId ?? null).toBeNull();
    expect(home.tasks.get("t-gone")?.branch).toBe(branch);
    expect(await git(here, ["rev-parse", "HEAD"])).toBe(tip);
    expect(existsSync(join(here, "header.html"))).toBe(false);
    const [left] = home.tasks.get("t-gone")?.shape?.away_copies ?? [];
    expect(left).toMatchObject({ from: at.deviceId, head: tip });

    // Back while this Mac has no repository for its project: what it saved
    // there has nowhere to land, so nothing claims it was kept, and the next
    // contact tries again.
    const registered = home.repos.get.bind(home.repos);
    const unregistered = vi
      .spyOn(home.repos, "get")
      .mockImplementation((id) => (id === repo.id ? undefined : registered(id)));
    // biome-ignore lint/suspicious/noExplicitAny: the keep attempt is private; this waits for it to end.
    const attempt = vi.spyOn(home.placed.copies as any, "keepAwayCopy");
    await home.listen();
    await expect.poll(() => attempt.mock.results.length, { timeout: 15_000 }).toBe(1);
    await expect(attempt.mock.results[0]?.value).rejects.toThrow("no repository");
    expect(unregistered.mock.calls.some(([id]) => id === repo.id)).toBe(true);
    await home.drop();
    await expect.poll(() => home.devices.inReach(at.deviceId)).toBe(false);
    expect(home.tasks.get("t-gone")?.shape?.away_copies?.[0]?.kept).toBeUndefined();
    expect(
      home.tasks
        .timeline("t-gone")
        .map((event) => event.text)
        .join("\n"),
    ).not.toContain("Mac mini is back");
    unregistered.mockRestore();
    attempt.mockRestore();

    await home.listen();
    await expect
      .poll(() => home.tasks.get("t-gone")?.shape?.away_copies?.[0]?.kept, { timeout: 15_000 })
      .toBeDefined();
    const kept = home.tasks.get("t-gone")?.shape?.away_copies?.[0]?.kept;
    expect(kept).toMatchObject({ ref: awayCopyRefFor("t-gone", left?.at ?? 0), folder: there });
    expect(await git(project.home, ["rev-parse", kept?.ref ?? ""])).toBe(kept?.sha);
    expect(await git(project.home, ["show", `${kept?.ref}:notes.txt`])).toBe("still thinking");
    expect(await git(project.home, ["show", `${kept?.ref}:header.html`])).toBe("<header></header>");
    expect(readFileSync(join(there, "notes.txt"), "utf8")).toBe("still thinking\n");
    expect(home.tasks.get("t-gone")?.shape?.away_copies?.[0]?.told).toBe(true);
    expect(home.tasks.timeline("t-gone").at(-1)?.text).toBe(
      `Mac mini is back: it stopped running this task, and the working copy it left there stays there; what it held that never merged is saved here at ${kept?.ref}`,
    );
    // The conversation it left there is closed: what it asks after is not this Mac's to answer.
    await expect(
      home.placed.answer(at.deviceId, "inf:work:report", {
        task: "t-gone",
        callId: "call-stale",
        text: "Done there.",
      }),
    ).rejects.toThrow(NO_PLACED_TASK);

    expect(
      await home.supervisor.moves.requestComputerMove("t-gone", at.deviceId, "captain"),
    ).toMatchObject({ ok: true });
    await expect
      .poll(() => home.tasks.get("t-gone")?.shape?.computer_move, { timeout: 15_000 })
      .toBeUndefined();
    expect(home.tasks.get("t-gone")?.deviceId).toBe(at.deviceId);
    expect(home.tasks.get("t-gone")?.shape?.away_copies?.[0]?.kept?.removed).toBeDefined();
    expect(home.tasks.timeline("t-gone").map((event) => event.text)).toContain(
      `The working copy this task left on Mac mini is removed there; what it held that never merged stays saved here at ${kept?.ref}`,
    );
    const moved = at.folders("t-gone").work;
    expect(await git(moved, ["rev-parse", "HEAD"])).toBe(tip);
    expect(existsSync(join(moved, "notes.txt"))).toBe(false);
    expect(await git(project.home, ["show", `${kept?.ref}:notes.txt`])).toBe("still thinking");
  });

  it("moves a task back to the computer it left out of reach when only the branch of the copy it left is there", async () => {
    // Review of INF-15977 (F24): the move removes the copy it left there
    // before it lands, branch included, so its rehearsal there refuses
    // nothing of that copy even once a removal cut short took its folder.
    const project = await gitProject();
    const at = await world(() => project.forge(Buffer.from("")), {
      runsHere: true,
      signedInTo: [computerAccount("acct_placed_there", PROVIDER)],
      served: [{ accountId: "acct_placed_there", models: [{ provider: PROVIDER, id: MODEL }] }],
    });
    const home = at.home();
    const { repo } = await adoptHere(home.repos, project.home);
    model([{ text: "Started on the footer." }]);
    await at.start("t-gone", "Make the footer blue.", repo.id);
    await expect.poll(() => home.tasks.get("t-gone")?.activity).toBe("idle");
    const settled = async () => {
      await expect
        .poll(() => home.tasks.get("t-gone")?.shape?.computer_move, { timeout: 15_000 })
        .toBeUndefined();
    };
    // Home and back in reach: the project's origin is a folder of this Mac, so
    // a move there lands in the repository that began empty there
    // (`local-<repo>`), the one the move back reads, not the clone it started in.
    for (const to of [RUNS_ON_THIS_MAC, at.deviceId]) {
      expect(
        await home.supervisor.moves.requestComputerMove("t-gone", to, "captain"),
      ).toMatchObject({ ok: true });
      await settled();
    }
    const there = at.folders("t-gone").work;
    const clone = await git(there, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    expect(clone).toBe(realpathSync(join(at.dataDir, "repos", `local-${repo.id}`)));
    writeFileSync(join(there, "footer.html"), "<footer>blue</footer>\n");
    const tip = await commit(there, "feat: a blue footer");
    await home.placed.bringBranchHome("t-gone");
    // A commit only that computer holds, which the task's moved work lacks.
    writeFileSync(join(there, "header.html"), "<header></header>\n");
    const onlyThere = await commit(there, "feat: a header only there");

    await home.drop();
    await expect.poll(() => home.devices.inReach(at.deviceId)).toBe(false);
    expect(
      await home.supervisor.moves.requestComputerMove(
        "t-gone",
        RUNS_ON_THIS_MAC,
        "captain",
        [],
        true,
      ),
    ).toMatchObject({ ok: true });
    await settled();
    await home.listen();
    await expect
      .poll(() => home.tasks.get("t-gone")?.shape?.away_copies?.at(-1)?.kept, { timeout: 15_000 })
      .toBeDefined();
    const kept = home.tasks.get("t-gone")?.shape?.away_copies?.at(-1)?.kept;
    const branch = home.tasks.get("t-gone")?.branch ?? "";
    // The folder went and its branch stayed, as an interrupted removal leaves it.
    rmSync(there, { recursive: true, force: true });
    await git(clone, ["worktree", "prune"]);
    expect(existsSync(there)).toBe(false);
    expect(await git(clone, ["rev-parse", "--verify", `refs/heads/${branch}`])).toBe(onlyThere);

    expect(
      await home.supervisor.moves.requestComputerMove("t-gone", at.deviceId, "captain"),
    ).toMatchObject({ ok: true });
    await settled();
    expect(home.tasks.get("t-gone")?.deviceId).toBe(at.deviceId);
    expect(await git(at.folders("t-gone").work, ["rev-parse", "HEAD"])).toBe(tip);
    expect(home.tasks.get("t-gone")?.shape?.away_copies?.at(-1)?.kept?.removed).toBeDefined();
    expect(await git(project.home, ["show", `${kept?.ref}:header.html`])).toBe("<header></header>");
  });

  it("says when this Mac brought a task's branch here even when asked while the bring is landing it", async () => {
    // The move picker's left-behind line and the record pane's name the same
    // commit and when it came (tests/e2e/task-move.spec.ts): a read asked
    // after the branch's ref is written here, before this Mac records when
    // it came, answers once that record is written.
    const project = await gitProject();
    const at = await world(() => project.forge(Buffer.from("")), {
      runsHere: true,
      signedInTo: [computerAccount("acct_placed_there", PROVIDER)],
      served: [{ accountId: "acct_placed_there", models: [{ provider: PROVIDER, id: MODEL }] }],
    });
    const home = at.home();
    const { repo } = await adoptHere(home.repos, project.home);
    model([{ text: "Started on the footer." }]);
    await at.start("t-landing", "Make the footer blue.", repo.id);
    const there = at.folders("t-landing").work;
    await expect.poll(() => home.tasks.get("t-landing")?.activity).toBe("idle");
    await expect
      .poll(() => home.tasks.get("t-landing")?.shape?.home_copy?.sha)
      .toBe(await git(there, ["rev-parse", "HEAD"]));
    const branch = home.tasks.get("t-landing")?.branch ?? "";
    writeFileSync(join(there, "footer.html"), "<footer>blue</footer>\n");
    const tip = await commit(there, "feat: a blue footer");

    const record = home.tasks.placement.recordHomeCopy.bind(home.tasks.placement);
    let read: ReturnType<typeof home.placed.homeCopy> | undefined;
    const recording = vi
      .spyOn(home.tasks.placement, "recordHomeCopy")
      .mockImplementation((id, copy) => {
        // The branch's ref here already names the new commit.
        read ??= home.placed.homeCopy(id);
        record(id, copy);
      });
    await home.placed.bringBranchHome("t-landing");
    recording.mockRestore();

    expect(await git(project.home, ["rev-parse", `refs/heads/${branch}`])).toBe(tip);
    const brought = home.tasks.get("t-landing")?.shape?.home_copy;
    expect(brought?.sha).toBe(tip);
    expect(await read).toMatchObject({ head: tip, at: brought?.at, branch });

    // Issue #755: a later transfer must not overwrite another branch now using the exact name.
    await git(project.home, ["branch", "-D", branch]);
    await git(project.home, ["branch", branch, project.main]);
    writeFileSync(join(there, "footer.html"), "<footer>green</footer>\n");
    await commit(there, "fix: update the footer");
    await expect(home.placed.bringBranchHome("t-landing", true)).rejects.toThrow("is taken");
    expect(await git(project.home, ["rev-parse", `refs/heads/${branch}`])).toBe(project.main);
    expect(home.tasks.get("t-landing")?.shape?.home_copy).toEqual(brought);
    expect(await home.placed.homeCopy("t-landing")).toBeUndefined();
  });

  // INF-15848, after outside issue #2119: a project whose repository uses
  // SHA-256 names its commits with 64 hex digits. When a task's branch comes
  // home, the commit its working copy there started from is among the
  // commits this Mac says it has, as a SHA-1 project's is, so the bundle
  // leaves it out even once this Mac's main has moved past it.
  it("names the commit a SHA-256 project's working copy there started from among what this Mac has, once this Mac's main moved on", async () => {
    const project = await gitProject("sha256");
    expect(project.main).toMatch(/^[0-9a-f]{64}$/);
    const at = await world(() => project.forge(Buffer.alloc(0)));
    const home = at.home();
    const { repo } = await adoptHere(home.repos, project.home);
    const turn = gate();
    model([{ held: turn.held, text: "Committed the footer." }]);
    const asks = vi.spyOn(home.devices, "ask");
    await at.start("t-sha256", "Write a footer and commit it.", repo.id);
    const there = at.folders("t-sha256").work;
    expect(await git(there, ["rev-parse", "HEAD"])).toBe(project.main);
    writeFileSync(join(there, "footer.html"), "<footer>blue</footer>\n");
    const tip = await commit(there, "feat: a blue footer");
    writeFileSync(join(project.home, "about.html"), "<p>About the website</p>\n");
    const moved = await commit(project.home, "feat: an about page");
    await git(project.home, ["push", "--quiet", "origin", "HEAD:main"]);

    turn.open();
    await expect.poll(() => home.tasks.get("t-sha256")?.shape?.home_copy?.sha).toBe(tip);
    const branchBundles = asks.mock.calls.flatMap(([, channel, args]) => {
      const [asked] = args as [{ ref?: string; have?: string[] }];
      return channel === "inf:working-copy:bundle" && asked.ref === "branch" ? [asked.have] : [];
    });
    expect(branchBundles[0]).toEqual([moved, project.main]);
    const branch = home.tasks.get("t-sha256")?.branch ?? "";
    expect(await git(project.home, ["rev-parse", `refs/heads/${branch}`])).toBe(tip);
  });

  it("removes the copy a task left on a computer out of reach once the task closes, its work saved here first", async () => {
    // INF-4851's review, the captain: "Remove kept copies when the task
    // closes, after saving their work".
    const project = await gitProject();
    const at = await world(() => project.forge(Buffer.from("")), {
      runsHere: true,
      signedInTo: [computerAccount("acct_placed_there", PROVIDER)],
      served: [{ accountId: "acct_placed_there", models: [{ provider: PROVIDER, id: MODEL }] }],
    });
    const home = at.home();
    const { repo } = await adoptHere(home.repos, project.home);
    model([{ text: "Started on the footer." }]);
    await at.start("t-closed", "Make the footer blue.", repo.id);
    const there = at.folders("t-closed").work;
    await expect.poll(() => home.tasks.get("t-closed")?.activity).toBe("idle");
    await expect
      .poll(() => home.tasks.get("t-closed")?.shape?.home_copy?.sha)
      .toBe(await git(there, ["rev-parse", "HEAD"]));
    writeFileSync(join(there, "notes.txt"), "still thinking\n");
    // Its conversation's record there grew past this Mac's last copy.
    const transcript = readdirSync(at.folders("t-closed").sessions).find((name) =>
      name.endsWith(".jsonl"),
    );
    expect(transcript).toBeDefined();
    const tail = `${JSON.stringify({ type: "note", text: "written after the last copy" })}\n`;
    appendFileSync(join(at.folders("t-closed").sessions, transcript ?? ""), tail);
    await home.drop();
    await expect.poll(() => home.devices.inReach(at.deviceId)).toBe(false);
    expect(
      await home.supervisor.moves.requestComputerMove(
        "t-closed",
        RUNS_ON_THIS_MAC,
        "captain",
        [],
        true,
      ),
    ).toMatchObject({ ok: true });
    await expect
      .poll(() => home.tasks.get("t-closed")?.shape?.computer_move, { timeout: 15_000 })
      .toBeUndefined();
    await home.supervisor.sessions.interruptCrewmate("t-closed", "cancel");
    expect(home.tasks.get("t-closed")?.status).toBe("dropped");
    expect(existsSync(there)).toBe(true);

    await home.listen();
    await expect
      .poll(() => home.tasks.get("t-closed")?.shape?.away_copies?.[0]?.kept?.removed, {
        timeout: 15_000,
      })
      .toBeDefined();
    const kept = home.tasks.get("t-closed")?.shape?.away_copies?.[0]?.kept;
    expect(await git(project.home, ["show", `${kept?.ref}:notes.txt`])).toBe("still thinking");
    expect(existsSync(there)).toBe(false);
    expect(at.holds().workingCopies).not.toContain("t-closed");
    expect(existsSync(at.folders("t-closed").sessions)).toBe(false);
    const copied = readFileSync(
      join(crewmateSessionsDir(home.paths, "t-closed"), transcript ?? ""),
      "utf8",
    );
    expect(copied.slice(-tail.length)).toBe(tail);
    expect(home.tasks.timeline("t-closed").at(-1)?.text).toBe(
      `The working copy this task left on Mac mini is removed there; what it held that never merged stays saved here at ${kept?.ref}`,
    );
  });
});
