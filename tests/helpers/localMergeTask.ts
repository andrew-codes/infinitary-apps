import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { vi } from "vitest";
import {
  type ChangeDelivery,
  createChangeDelivery,
} from "../../src/core/orchestrator/changeDelivery";
import { ChangePresentations } from "../../src/core/orchestrator/changePresentations";
import type { CrewmateSpec } from "../../src/core/orchestrator/crewSession";
import { stageChangePresentation } from "../../src/core/pi/changePresentation";
import { fakeCrewmate, intentOf, METER_RISK, setup, tick } from "./crewHarness";
import { gitRepo } from "./crewHarnessGit";
import { scratchDir } from "./scratchDirs";

export const TITLE = "The meter reads true";

/**
 * A task of a project that merges locally, started on its own branch in a real working copy;
 * `into` names a branch of its own to go into, one commit past main.
 */
export async function localTask(
  automatic = false,
  rigor: "quick" | "reviewed" = "quick",
  into?: string,
) {
  const crewmate = fakeCrewmate();
  const media = scratchDir("local-rebuild-media-");
  let delivery: ChangeDelivery | undefined;
  const service = () => {
    if (!delivery) throw new Error("The change delivery is wired after the harness.");
    return delivery;
  };
  const at = setup(crewmate, {
    realWorkspace: true,
    prepareChange: (id, input) => service().publication.preparePresentation(id, input),
    openChange: (id, input) => service().publication.open(id, input),
    mergeCardSteps: (id, story) => service().mergeCard.walk(id, story),
    completionPresentation: (id, revision, selected) =>
      service().publication.completionPresentation(id, revision, selected),
    validateLocalStory: (id) => service().publication.validateLocalStory(id),
    checkChange: (id, input) => service().checkTool.checkForCrew(id, input),
    checkCi: (id) => service().checks.readForOffer(id),
  });
  // Work that merges locally reaches no forge: every ask for one is kept here.
  const forgeAsks: string[] = [];
  delivery = createChangeDelivery({
    tasks: at.tasks,
    repos: at.repos,
    forgeFor: (repo) => {
      forgeAsks.push(repo?.path ?? "none");
      throw new Error("A task that merges locally reads no forge.");
    },
    presentations: new ChangePresentations({
      tasks: at.tasks,
      mediaDir: () => media,
      head: (id) => service().publication.presentationHead(id),
      branch: (id) => service().publication.presentationBranch(id),
    }),
  });
  const { dir } = gitRepo("meter");
  const { repo } = await at.repos.setup({ kind: "adopt", path: dir, name: "meter" });
  at.repos.configure(repo.id, { delivery: "local-only", rigor });
  if (into) {
    const tree = execFileSync("git", ["-C", dir, "rev-parse", "HEAD^{tree}"], { encoding: "utf8" });
    const args = ["-c", "user.name=T", "-c", "user.email=t@l", "commit-tree", tree.trim()];
    const tip = execFileSync("git", ["-C", dir, ...args, "-p", "HEAD", "-m", "chore: open"], {
      encoding: "utf8",
    });
    execFileSync("git", ["-C", dir, "branch", into, tip.trim()]);
  }
  const { taskId, started } = await at.supervisor.intake.commission({
    title: "Fix the meter",
    intent: intentOf("Fix the meter reading"),
    repoId: repo.id,
    shape: { rigor_ask: rigor, ...(into ? { into } : {}) },
  });
  await started;
  await tick();
  vi.spyOn(at.supervisor.facts, "taskAutonomy").mockReturnValue(automatic);
  const record = at.tasks.get(taskId);
  const worktree = record?.worktreeDir;
  const own = record?.branch;
  const spec = at.specs[0] as CrewmateSpec | undefined;
  if (!worktree || !own || !spec) throw new Error("The task started with no working copy.");
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-C", cwd, "-c", "user.name=T", "-c", "user.email=t@l", ...args], {
      encoding: "utf8",
    }).trim();
  const commit = (cwd: string, file: string, text: string, message: string) => {
    writeFileSync(join(cwd, file), text);
    git(cwd, "add", file);
    git(cwd, "commit", "-q", "-m", message);
    return git(cwd, "rev-parse", "HEAD");
  };
  const stage = (base: string, head: string) =>
    stageChangePresentation(
      {
        title: TITLE,
        base,
        head,
        publishable: true,
        why: ["The meter read high."],
        whatChanged: ["The meter reads the true value."],
        before: ["The meter read high."],
        after: ["The meter reads true."],
        views: [],
        noPicture: "This changes a reading, not a view.",
        checked: [{ check: "Meter test", result: "Passed." }],
        verification: ["The meter test passed."],
        risk: METER_RISK,
        requiredActions: [],
        unfinished: [],
      },
      { taskId, worktree, dir: scratchDir("local-rebuild-stage-") },
    );
  const prepare = async (base: string, head: string) =>
    String(await spec.onPrepareChange?.(await stage(base, head)));
  const showMergeCard = async (id: string, story?: Awaited<ReturnType<typeof stage>>) =>
    String(await spec.onShowMergeCard?.({ card: { id }, ...(story ? { story } : {}) }));
  const emitMergeCard = (revision: number) =>
    spec.onCard?.({
      id: "merge-meter",
      presentationRevision: revision,
      title: TITLE,
      body: "",
      requiredActions: [],
      actions: [{ id: "merge", default: true, effect: { kind: "merge", after: "close" } }],
    });
  // The task's own work, then a newer release on the project's main branch.
  const start = git(worktree, "rev-parse", "HEAD");
  const oldHead = commit(
    worktree,
    "meter.ts",
    "export const meter = 1;\n",
    "fix(meter): read true",
  );
  return {
    at,
    crewmate,
    taskId,
    dir,
    worktree,
    own,
    spec,
    git,
    commit,
    media,
    stage,
    prepare,
    showMergeCard,
    emitMergeCard,
    start,
    oldHead,
    forgeAsks,
  };
}

export type LocalTask = Awaited<ReturnType<typeof localTask>>;
