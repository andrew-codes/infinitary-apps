/**
 * Two local merges that overlap in one repository each finish on one press,
 * with the project folder on the branch they merge into and on another
 * (outside issues #963 and #2624: the second one failed on `index.lock` or
 * left half its files staged in the folder). Landed through the real settle
 * over real git, the first merge held open partway: in the folder by a
 * filter of the project's own that git runs while it holds `index.lock`,
 * and beside the folder just before it moves the branch.
 */
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { closedCopiesParked, gitRepo } from "../../../tests/helpers/crewHarnessGit";
import { KeyedTurns } from "../keyedTurns";
import * as gitCommands from "../workspace/git";

// Real git, not about the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);
fakeCrewTimersEachTest();
vi.setConfig({ testTimeout: 15_000 });
afterEach(() => vi.restoreAllMocks());

function git(dir: string, ...args: string[]): string {
  return execFileSync(
    "git",
    ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
    { encoding: "utf8" },
  ).trim();
}

/** A local-only project with two finished tasks, each adding a file of its own. */
async function twoFinishedTasks(folderBranch: string) {
  const tides = fakeCrewmate({ sessionId: "tides" });
  const winds = fakeCrewmate({ sessionId: "winds" });
  const h = setup(tides, { realWorkspace: true, crewmates: [winds] });
  const { dir } = gitRepo("harbour");
  // A merge commit takes the folder's identity, which a CI runner lacks.
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "test@localhost");
  const held = join(dir, ".git", "merge-held");
  const letGo = join(dir, ".git", "merge-let-go");
  git(
    dir,
    "config",
    "filter.hold.smudge",
    `touch '${held}'; while [ ! -e '${letGo}' ]; do sleep 0.05; done; cat`,
  );
  writeFileSync(join(dir, ".gitattributes"), "tides.md filter=hold\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "chore: filter the tides");
  if (folderBranch !== "main") git(dir, "checkout", "-q", "-b", folderBranch);
  const { repo } = await h.repos.setup({ kind: "adopt", path: dir, name: "harbour" });
  h.repos.configure(repo.id, { delivery: "local-only", rigor: "quick" });
  const finish = async (name: string, crewmate: typeof tides) => {
    const { taskId, started } = await h.supervisor.intake.commission({
      title: `Chart the ${name}`,
      intent: intentOf(`chart the ${name}`),
      repoId: repo.id,
    });
    await started;
    await tick();
    const worktree = h.tasks.get(taskId)?.worktreeDir;
    if (!worktree) throw new Error("The task started with no working copy.");
    writeFileSync(join(worktree, `${name}.md`), `The ${name} at noon.\n`);
    git(worktree, "add", "-A");
    git(worktree, "commit", "-q", "-m", `docs: chart the ${name}`);
    crewmate.finishPrompt();
    await tick();
    return taskId;
  };
  return {
    h,
    dir,
    held,
    letGo,
    tides: await finish("tides", tides),
    winds: await finish("winds", winds),
  };
}

it.each(["main", "notes"])(
  "finishes both of two overlapping merges on one press each, the folder on %s",
  async (folderBranch) => {
    const { h, dir, held, letGo, tides, winds } = await twoFinishedTasks(folderBranch);
    const land = (taskId: string) => h.supervisor.settling.settle.reportCardSettle(taskId, "land");
    const real = gitCommands.git;
    vi.spyOn(gitCommands, "git").mockImplementation(async (repo, args, options) => {
      if (args[0] === "update-ref" && !existsSync(held)) {
        writeFileSync(held, "");
        await vi.waitFor(() => expect(existsSync(letGo)).toBe(true), { timeout: 10_000 });
      }
      return real(repo, args, options);
    });
    const turns = vi.spyOn(KeyedTurns.prototype, "run");
    const shared = realpathSync(join(dir, ".git"));

    const first = land(tides);
    await vi.waitFor(() => expect(existsSync(held)).toBe(true), { timeout: 10_000 });
    const second = land(winds);
    // Let the first go once the second waits for it, or has already ended without waiting.
    await Promise.race([
      second,
      vi.waitFor(() => expect(turns.mock.calls.filter(([key]) => key === shared)).toHaveLength(2), {
        timeout: 10_000,
      }),
    ]);
    writeFileSync(letGo, "");

    expect([await first, await second]).toMatchObject([{ ok: true }, { ok: true }]);
    expect(git(dir, "show", "main:tides.md")).toBe("The tides at noon.");
    expect(git(dir, "show", "main:winds.md")).toBe("The winds at noon.");
    expect(git(dir, "status", "--porcelain")).toBe("");
    await closedCopiesParked(h);
  },
);
