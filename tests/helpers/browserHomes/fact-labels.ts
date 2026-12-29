import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { DeliveryFact } from "@shared/deliveryFacts";
import { openDatabase } from "../../../src/core/storage/db";
import { seedTask } from "../../../src/core/tasks/seedTask";
import { TaskService } from "../../../src/core/tasks/taskService";
import { seedProject } from "../../../src/core/workspace/seedProject";
import type { HomeRead } from "../browserFreshHome";
import { seedDelivery } from "../taskDelivery";

/** Every task the home holds: the window reads the record of each one it opens, names or draws. */
export const asked = ["atlas", "survey", "chart", "print", "north", "south"].map(
  (id): HomeRead => ["inf:tasks:detail", [id]],
);

/**
 * One program whose record and summary draw nearly every labelled row at
 * once: it is part of a larger task, waits on one, holds up another, has a
 * finished and a running part, and carries a goal, a project, a tag and a
 * plan its newest progress note reported. The finished part's record has the
 * two rows the program's leaves out: what its close delivered, and its two
 * pull requests.
 */
export default function seed(userDataDir: string): void {
  const db = openDatabase(userDataDir);
  try {
    seedProject(db, {
      id: "repo-harbour",
      name: "harbour",
      path: join(userDataDir, "harbour"),
      origin: "https://github.com/octo/harbour.git",
      delivery: "direct-pr",
      runsOn: null,
      key: "HAR",
    });
    const tasks = new TaskService({ db, strict: true });
    const waiting = {
      repoId: "repo-harbour",
      status: "queued",
      startPolicy: "on-request",
    } as const;
    seedTask(tasks, { ...waiting, id: "atlas", title: "Publish the coast atlas" });
    seedTask(tasks, { ...waiting, id: "survey", title: "Survey the reef" });
    const chart = seedTask(tasks, {
      ...waiting,
      id: "chart",
      title: "Chart the harbour soundings",
      parentId: "atlas",
      blockedBy: ["survey"],
      intent: { goal: "The harbour chart is current.", userWords: "chart the harbour" },
      shape: { kind: "research", program: { script: 'return task("Sound the bay.");', bound: 3 } },
    });
    seedTask(tasks, {
      ...waiting,
      id: "print",
      title: "Print the harbour chart",
      blockedBy: ["chart"],
    });
    seedTask(tasks, {
      id: "north",
      repoId: "repo-harbour",
      title: "Sound the north bay",
      parentId: "chart",
      branch: "sound-the-north-bay",
      status: "idle",
      outcome: "The north bay is sounded.",
    });
    const pull = (number: number) => `https://github.com/octo/harbour/pull/${number}`;
    seedDelivery(tasks, "north", {
      mode: "direct-pr",
      prNumber: 41,
      prUrl: pull(41),
      changeLabel: "#41",
      headSha: "1".repeat(40),
      ci: "green",
    });
    // A second pull request of the same task, read after its own.
    const release = {
      id: "review-release",
      kind: "github" as const,
      host: "github.com",
      owner: "octo",
      name: "harbour",
      number: 42,
      headSha: "2".repeat(40),
      base: "main",
      branch: "release-soundings",
      method: "squash" as const,
      title: "chore: release the soundings",
      at: Date.now(),
    };
    seedDelivery(tasks, "north", {
      mergeReviews: [release],
      checkTarget: release,
      prNumber: 42,
      prUrl: pull(42),
      changeLabel: "#42",
      headSha: release.headSha,
      ci: "pending",
    });
    tasks.close("north", {
      status: "done",
      reason: "finished",
      actor: "firstmate",
      text: "finished: The north bay is sounded.",
      data: {
        why: "finished",
        deliveryFacts: [
          {
            kind: "pull-request",
            basis: "checked",
            text: "Its own pull request #42 is still open",
          },
          {
            kind: "evidence",
            basis: "stated",
            text: "Result named by the first mate: 212 soundings.",
          },
        ] satisfies DeliveryFact[],
      },
    });
    // A real idle task has a workspace, or boot starts it again.
    const worktreeDir = join(userDataDir, "crew", "south");
    mkdirSync(worktreeDir, { recursive: true });
    seedTask(tasks, {
      id: "south",
      repoId: "repo-harbour",
      title: "Sound the south bay",
      parentId: "chart",
      status: "idle",
      worktreeDir,
      outcome: "Half of the south bay is sounded.",
    });
    tasks.changeProjectTags({
      op: "add",
      projectId: chart.projectId,
      name: "Soundings",
      description: "Tasks about depth soundings.",
    });
    tasks.replaceTags("chart", { names: ["Soundings"] }, "captain");
    tasks.noteProgress("chart", "Drawing the south bay's soundings.", "crewmate", [
      { label: "Read the old chart", short: "Read", state: "done" },
      { label: "Draw the new soundings", short: "Draw", state: "current" },
      { label: "Check them against the survey", short: "Check", state: "next" },
    ]);
  } finally {
    db.close();
  }
}
