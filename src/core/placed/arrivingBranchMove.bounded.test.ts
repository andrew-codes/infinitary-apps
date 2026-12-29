import { AsyncLocalStorage } from "node:async_hooks";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { HERE } from "@shared/deviceNames";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { describe, expect, it, vi } from "vitest";
import { deferred } from "../../../tests/helpers/deferred";
import {
  adoptHere,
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
import { commitOf } from "../workspace/bundles";
import { git } from "../workspace/git";
import { taskOfBranch } from "../workspace/taskBranches";

// Formal verification, bounded check. Intent (INF-17471, from the held batch INF-17451
// diagnosed): a move back asked while the task's own branch arrives from the computer it
// runs on is not refused as if that branch were someone else's. The rule: whichever git step
// of the arrival a move back is asked at, it is refused for the branch only when what this
// Mac held under that name before the arrival was someone else's. Its second half, from the
// review of INF-17471: an arrival a git step fails leaves the branch one the next arrival and
// move back take, and never leaves the task's mark on a branch someone else made. Real home,
// computer, connection and git; each git step of the arrival is held, or fails, in turn.

const steps = vi.hoisted(() => ({
  /** Told each git command before it runs; the command waits for what this answers. */
  before: undefined as
    | ((dir: string, args: readonly string[]) => Promise<void> | undefined)
    | undefined,
}));
vi.mock("../workspace/git", async (importOriginal) => {
  const real = await importOriginal<typeof import("../workspace/git")>();
  return {
    ...real,
    git: async (...call: Parameters<typeof real.git>) => {
      if (!isMark(call[1])) await steps.before?.(call[0], call[1]);
      return real.git(...call);
    },
  };
});
// The mark runs inside the repository's queue of worktree commands, which the move's check
// also waits in, so it is held before it joins that queue.
vi.mock("../workspace/taskBranches", async (importOriginal) => {
  const real = await importOriginal<typeof import("../workspace/taskBranches")>();
  return {
    ...real,
    markTaskBranch: async (...[dir, branch, task]: Parameters<typeof real.markTaskBranch>) => {
      await steps.before?.(dir, markArgs(branch, task));
      return real.markTaskBranch(dir, branch, task);
    },
  };
});
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const markArgs = (branch: string, task: string) => [
  "config",
  `branch.${branch}.infinitaryTask`,
  task,
];
function isMark(args: readonly string[]) {
  return args.length === 3 && args[0] === "config" && !!args[1]?.endsWith(".infinitaryTask");
}

placedWorldHooks({
  now: () => Date.now(),
  reset: () => {
    steps.before = undefined;
  },
});

const TASK = "t-arrives";
const ANOTHER = "t-another";

/** What this Mac holds under the task's branch name before the arrival, and whether a move back may take it. */
const HELD_HERE = {
  nothing: { ours: true },
  "the task's branch": { ours: true },
  "the commit last received, unmarked": { ours: true },
  "another task's branch": { ours: false },
  "a branch nobody marked": { ours: false },
} as const;
type HeldHere = keyof typeof HELD_HERE;

/** Set around an arrival, so its git commands are told from the move's own. */
const arriving = new AsyncLocalStorage<true>();

/** The task's turn runs on that computer, held open so a move asked now waits and can be cancelled. */
async function runningThere() {
  const project = await gitProject();
  const at = await world(() => project.forge(Buffer.from("")), {
    runsHere: true,
    signedInTo: [computerAccount("acct_placed_there", PROVIDER)],
    served: [{ accountId: "acct_placed_there", models: [{ provider: PROVIDER, id: MODEL }] }],
  });
  const home = at.home();
  const { repo } = await adoptHere(home.repos, project.home);
  const turn = gate();
  model([{ text: "Made the footer blue.", held: turn.held }]);
  await at.start(TASK, "Make the footer blue.", repo.id);
  await expect.poll(() => home.tasks.get(TASK)?.activity).toBe("running");
  const branch = home.tasks.get(TASK)?.branch ?? "";
  const repoDir = home.tasks.get(TASK)?.repoDir ?? "";
  const ref = `refs/heads/${branch}`;
  const there = at.folders(TASK).work;
  const blank = await git(project.home, ["rev-parse", "HEAD^{tree}"]);
  const made = (message: string) =>
    git(project.home, [
      "-c",
      "user.name=Crewmate",
      "-c",
      "user.email=crew@localhost",
      "commit-tree",
      blank,
      "-p",
      project.main,
      "-m",
      message,
    ]);
  const received = await made("feat: a first footer");
  const theirs = await made("feat: someone else's footer");

  return {
    home,
    repoDir,
    branch,
    ref,
    there,
    turn,
    theirs,
    ask: () => home.supervisor.moves.requestComputerMove(TASK, RUNS_ON_THIS_MAC, "captain"),
    arrive: () => arriving.run(true, () => home.placed.bringBranchHome(TASK)),
    /** Puts this Mac and that computer where an arrival starts; answers the commit that arrives. */
    prepare: async (heldHere: HeldHere, work: "new" | "known", step: number) => {
      if (await commitOf(repoDir, ref)) await git(repoDir, ["branch", "-D", branch]);
      home.tasks.placement.recordHomeCopy(TASK, { sha: received, at: Date.now() });
      if (heldHere !== "nothing")
        await git(repoDir, ["update-ref", ref, HELD_HERE[heldHere].ours ? received : theirs]);
      const owner =
        heldHere === "the task's branch"
          ? TASK
          : heldHere === "another task's branch"
            ? ANOTHER
            : undefined;
      if (owner) await git(repoDir, markArgs(branch, owner));
      // A commit this Mac already has arrives with no bundle, by another path through the landing.
      await git(there, ["reset", "--quiet", "--hard", project.main]);
      if (work === "known") return project.main;
      writeFileSync(join(there, "footer.html"), `<footer>${heldHere} ${step}</footer>\n`);
      return commit(there, `feat: footer ${step}`);
    },
    cancelled: async () => {
      await home.supervisor.moves.cancelComputerMove(TASK, "captain");
      await expect
        .poll(() => {
          const shape = home.tasks.get(TASK)?.shape;
          return shape?.computer_move ?? shape?.move_cancel;
        })
        .toBeUndefined();
    },
    finished: async () => {
      steps.before = undefined;
      turn.open();
      await expect.poll(() => home.tasks.get(TASK)?.activity).toBe("idle");
    },
  };
}

describe("a move back asked while the task's branch arrives", () => {
  it.each(Object.keys(HELD_HERE) as HeldHere[])(
    "is refused at a git step of the arrival only for someone else's branch: this Mac held %s",
    async (heldHere) => {
      const { home, repoDir, branch, ref, theirs, ...at } = await runningThere();
      for (const work of ["new", "known"] as const) {
        const heldAt: string[] = [];
        for (let step = 1; ; step++) {
          const tip = await at.prepare(heldHere, work, step);
          const reached = deferred<"held">();
          const release = deferred<void>();
          let count = 0;
          steps.before = (dir, args) => {
            if (!arriving.getStore() || dir !== repoDir || ++count !== step) return;
            heldAt.push(args.join(" "));
            reached.resolve("held");
            return release.promise;
          };
          const arrival = at.arrive();
          if ((await Promise.race([reached.promise, arrival])) !== "held") break;
          const asked = await at.ask();
          release.resolve();
          await arrival;
          steps.before = undefined;

          const where = `${heldHere}, ${work} work, held at step ${step}: git ${heldAt.at(-1)}`;
          if (HELD_HERE[heldHere].ours) {
            expect(asked, where).toMatchObject({ ok: true });
            expect(await commitOf(repoDir, ref), where).toBe(tip);
            expect(await taskOfBranch(repoDir, branch), where).toBe(TASK);
            await at.cancelled();
          } else {
            expect(asked.ok, where).toBe(false);
            expect(asked.text, where).toContain(
              `The branch ${branch} is taken in this project on ${HERE.this}`,
            );
            expect(home.tasks.get(TASK)?.shape?.computer_move, where).toBeUndefined();
            expect(await commitOf(repoDir, ref), where).toBe(theirs);
          }
        }
        // The two steps the refusal came from between.
        if (HELD_HERE[heldHere].ours) {
          expect(heldAt.some((args) => args.startsWith(`update-ref ${ref} `))).toBe(true);
          expect(heldAt).toContain(markArgs(branch, TASK).join(" "));
        }
      }
      await at.finished();
    },
    120_000,
  );

  it("is taken after an arrival that failed at any one git step, once the next one arrives", async () => {
    const { repoDir, branch, ref, ...at } = await runningThere();
    const failedAt: string[] = [];
    for (let step = 1; ; step++) {
      const tip = await at.prepare("nothing", "new", step);
      let count = 0;
      steps.before = (dir, args) => {
        if (!arriving.getStore() || dir !== repoDir || ++count !== step) return;
        failedAt.push(args.join(" "));
        return Promise.reject(new Error("error: could not lock config file .git/config"));
      };
      await at.arrive();
      steps.before = undefined;
      if (count < step) break;

      const where = `failed at step ${step}: git ${failedAt.at(-1)}`;
      await at.arrive();
      expect(await commitOf(repoDir, ref), where).toBe(tip);
      expect(await taskOfBranch(repoDir, branch), where).toBe(TASK);
      expect(await at.ask(), where).toMatchObject({ ok: true });
      await at.cancelled();
    }
    expect(failedAt).toContain(markArgs(branch, TASK).join(" "));
    await at.finished();
  }, 120_000);

  it("is refused for a branch someone else made between the arrival's reading and its write, which keeps its commit and no mark of the task's", async () => {
    const { repoDir, branch, ref, theirs, ...at } = await runningThere();
    await at.prepare("nothing", "new", 1);
    let made = false;
    steps.before = (dir, args) => {
      if (
        made ||
        !arriving.getStore() ||
        dir !== repoDir ||
        !args.join(" ").startsWith(`update-ref ${ref} `)
      )
        return;
      made = true;
      return git(repoDir, ["update-ref", ref, theirs]).then(() => {});
    };
    await at.arrive();
    expect(made).toBe(true);
    expect(await taskOfBranch(repoDir, branch)).toBeNull();
    await at.arrive();
    expect(await commitOf(repoDir, ref)).toBe(theirs);
    expect((await at.ask()).text).toContain(
      `The branch ${branch} is taken in this project on ${HERE.this}`,
    );
    await at.finished();
  }, 30_000);

  it("lands the task here when it is asked as its turn ends there, between its branch being marked as the task's and written here", async () => {
    const { home, repoDir, branch, ref, there, turn, ask } = await runningThere();
    writeFileSync(join(there, "footer.html"), "<footer>blue</footer>\n");
    const tip = await commit(there, "feat: a blue footer");
    const between = deferred<void>();
    const release = deferred<void>();
    const mark = markArgs(branch, TASK).join(" ");
    let seen = 0;
    // Held at the later of the two, whichever order the arrival takes them in.
    steps.before = (dir, args) => {
      const step = args.join(" ");
      if (dir !== repoDir || (step !== mark && !step.startsWith(`update-ref ${ref} ${tip}`)))
        return;
      if (++seen !== 2) return;
      between.resolve();
      return release.promise;
    };

    turn.open();
    await between.promise;
    await expect.poll(() => home.tasks.get(TASK)?.activity).toBe("idle");
    const asked = await ask();
    release.resolve();

    expect(asked).toMatchObject({ ok: true });
    await expect
      .poll(() => home.tasks.get(TASK)?.shape?.computer_move, { timeout: 15_000 })
      .toBeUndefined();
    expect(home.tasks.get(TASK)?.deviceId ?? null).toBeNull();
    const cwd = home.tasks.get(TASK)?.worktreeDir ?? "";
    expect(await git(cwd, ["rev-parse", "HEAD"])).toBe(tip);
  }, 30_000);
});
