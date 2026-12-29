import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reportTurn,
  reviewTurn,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { gitRepo } from "../../../tests/helpers/crewHarnessGit";
import { Runbooks } from "../runbooks/runbooks";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// A case on a real working copy starts about 200 git programs, as reviews.version.test.ts's do.
vi.setConfig({ testTimeout: 15_000 });

fakeCrewTimersEachTest();

const ROOT = join(process.cwd(), "resources/runbooks");
const SECTION = readFileSync(join(ROOT, "clean-ui/review.md"), "utf8").trim();
const DROPPED = 'What an earlier "Also check this" part asked for no longer applies.';
const REPORT = "Intent: orders load. What changed: one file. Verified: go test. Risk: low.";

function commit(dir: string, files: string[], text = "one\n") {
  const git = (...args: string[]) =>
    execFileSync("git", [
      ...["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@localhost"],
      ...args,
    ]);
  for (const file of files) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  git("add", "-A");
  git("commit", "-q", "-m", "change");
}

/** An order service past the size of a new project, with a sample page in its docs. */
const service = [
  ...["README.md", "go.mod", "main.go", "Makefile", "Dockerfile", "docs/demo/App.tsx"],
  ...["api/orders.go", "api/users.go", "store/orders.go", "store/users.go", "deploy/api.yaml"],
];

async function started(on: boolean, files: string[], crewmates = [fakeCrewmate()]) {
  const repo = gitRepo();
  commit(repo.dir, files);
  const builder = fakeCrewmate();
  const states = { "clean-ui": on };
  const h = setup(builder, {
    realWorkspace: true,
    crewmates,
    runbooks: new Runbooks(ROOT, {
      getRunbookStates: () => states,
      setRunbookStates: () => {},
    }),
  });
  const { repo: view } = await h.repos.setup({ kind: "adopt", path: repo.dir, name: repo.name });
  h.repos.configure(view.id, { delivery: "direct-pr" });
  const { taskId, started: start } = await h.supervisor.intake.commission({
    title: "Load the orders",
    intent: intentOf("load the orders"),
    repoId: view.id,
  });
  await start;
  await tick();
  const spec = h.sessionSpecs[0];
  if (!spec) throw new Error("The crewmate never opened.");
  return { ...h, repo, view, builder, taskId, spec, states };
}

// Intent: INF-17678's approved plan, "Projects without a match are served nothing", and
// "a later round that first touches a screen gets it too".
describe("a runbook that names files, through the host's own start and review", () => {
  it("serves a project with no screens the same prompt and skills with Clean UI on and off", async () => {
    const [on, off] = [await started(true, service), await started(false, service)];
    try {
      // The two starts differ only by their own task ids and folders.
      const plain = (h: typeof on) =>
        JSON.stringify([h.spec.instructions, h.spec.runbookSkills, h.spec.runbooks])
          .replaceAll(h.taskId, "TASK")
          .replaceAll(h.view.id, "REPO")
          .replaceAll(h.repo.dir, "PROJECT")
          .replaceAll(h.paths.userData, "HOME");
      expect(plain(on)).toBe(plain(off));
      expect(plain(on)).not.toContain("clean-ui");
    } finally {
      on.repo.dispose();
      off.repo.dispose();
    }
  });

  it("offers a crewmate the skill once its project holds a screen", async () => {
    const h = await started(true, [...service, "web/App.tsx"]);
    try {
      expect(h.spec.runbookSkills?.map(({ name }) => name)).toContain("clean-ui");
      expect(h.spec.runbooks).toContainEqual({ id: "clean-ui", source: "builtin" });
    } finally {
      h.repo.dispose();
    }
  });

  it("hands a review the section in the round that first touches a screen, and not again", async () => {
    const reviewer = fakeCrewmate();
    const h = await started(true, [...service, "web/App.tsx"], [reviewer]);
    try {
      const worktree = h.tasks.get(h.taskId)?.worktreeDir;
      if (!worktree) throw new Error("The builder has no working copy.");
      commit(worktree, ["api/orders.go"], "two\n");
      await reportTurn(h.builder, h.taskId, REPORT);
      const { taskId: reviewId } = await h.supervisor.intake.commission({
        title: "Review",
        intent: intentOf("load the orders"),
        shape: { review_of: h.taskId },
      });
      await vi.waitFor(() => expect(reviewer.promptCalls).toHaveLength(1));
      expect(reviewer.promptCalls[0]).toContain('- "api/orders.go"');
      expect(reviewer.promptCalls[0]).not.toContain(SECTION);

      const round = async (file: string, count: number) => {
        const prompt = reviewer.servedPrompts[count - 2] ?? "";
        const order = reviewer.promptOrders[count - 2];
        reviewer.emit({
          type: "input_read",
          textSha256: createHash("sha256").update(prompt).digest("hex"),
          ...(order ? { order } : {}),
        });
        await reviewTurn(h, reviewer, 1, reviewId, "One finding.", {
          code: "findings",
          findings: [{ id: "f", severity: "warning", text: "Fix it.", action: "auto-fix" }],
        });
        commit(worktree, [file], `round ${count}\n`);
        await h.supervisor.steer.steerCrewmate(reviewId, "Review the newer version.");
        await vi.waitFor(() => expect(reviewer.promptCalls).toHaveLength(count));
        return reviewer.promptCalls[count - 1] ?? "";
      };
      const second = await round("web/App.tsx", 2);
      expect(second.split(SECTION)).toHaveLength(2);
      const third = await round("api/users.go", 3);
      expect(third).not.toContain(SECTION);
      expect(third).toContain("what to also check for the files the change touches");
      expect(third).not.toContain(DROPPED);
      h.states["clean-ui"] = false;
      const fourth = await round("web/App.tsx", 4);
      expect(fourth).toContain(DROPPED);
      expect(fourth).not.toContain(SECTION);
      expect(await round("web/App.tsx", 5)).not.toContain(DROPPED);
    } finally {
      h.repo.dispose();
    }
  });
});
