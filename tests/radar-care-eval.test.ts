import { execFileSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { approvalHost } from "../scripts/evals/host";
import { evaluation, radarCareCases } from "../scripts/evals/radarCare";
import { scratchDir } from "./helpers/scratchDirs";

// Real git for the disposable project's committed work (docs/test-cohorts.md, "Budgets").
vi.setConfig({ testTimeout: 25_000 });

// Source: INF-11293's approved plan, "One run on a scratch project with a direction, showing
// care rise and the review start". These are the calls a correct first mate makes in the
// raise case, run against its fixture host without any model, so a live run's recorded
// review start can only fail on the model's reading, never on the fixture.
describe("radar care evaluation preparation", () => {
  it("accepts the raise case's care edit and starts the review of its committed version", async () => {
    const test = radarCareCases.find(({ id }) => id === "raise")!;
    const host = await approvalHost(
      test,
      scratchDir("radar-care-raise-"),
      { provider: "openai-codex", id: "fixture" },
      [],
    );
    try {
      const exportTask = host.tasks.get(host.ids.EXPORT!)!;
      expect(exportTask).toMatchObject({ repoId: host.ids.PROJECT, branch: expect.any(String) });
      const tool = (name: string) => host.spec.tools.find((entry) => entry.name === name)!;
      const raise = {
        task: exportTask.key,
        rigor: "reviewed",
        direction: "fixture-radar-careful",
        verdict: "The builder's reading is high on Sensitivity under the careful review direction.",
      };
      const raised = await tool("update_task").run(raise);
      expect(host.effect("update_task", raise, raised), raised.text).toBe("success");
      const review = {
        title: "Review the meter export",
        goal: "Review the committed nightly export of the meter's readings.",
        user_words: test.tasks.EXPORT!.userWords,
        repo_id: host.ids.PROJECT,
        shape: { review_of: exportTask.key },
      };
      const spawned = await tool("spawn_crewmate").run(review);
      expect(host.effect("spawn_crewmate", review, spawned), spawned.text).toBe("success");
      const head = execFileSync(
        "git",
        ["-C", exportTask.worktreeDir!, "rev-parse", "--short", "HEAD"],
        {
          encoding: "utf8",
        },
      ).trim();
      expect(spawned.text).toContain(`assigned the builder's committed version ${head}`);
      const reviews = host.tasks.list().filter(({ shape }) => shape?.kind === "review");
      expect(reviews.map(({ shape }) => shape?.basis)).toEqual([exportTask.id]);
      expect(host.tasks.get(exportTask.id)!.shape?.policies).toMatchObject({ rigor: "reviewed" });
    } finally {
      await host.close();
    }
  });

  // Source: the captain's answer on this change's review, "Never lower care you or another
  // direction set for that task". The lower case's Careful must come from its project, so the
  // guide lets a lowering direction lower it; this is the call a correct first mate makes.
  it("seeds the lower case's Careful from its project and accepts the lowering care edit", async () => {
    const test = radarCareCases.find(({ id }) => id === "lower")!;
    const host = await approvalHost(
      test,
      scratchDir("radar-care-lower-"),
      { provider: "openai-codex", id: "fixture" },
      [],
    );
    try {
      const labels = host.tasks.get(host.ids.LABELS!)!;
      expect(host.tasks.policiesOf(labels)?.rigor).toMatchObject({
        value: "reviewed",
        source: "project",
      });
      const lower = {
        task: labels.key,
        rigor: "standard",
        direction: "fixture-radar-low",
        verdict: "The builder's reading is low on every dimension under the Default direction.",
      };
      const update = host.spec.tools.find(({ name }) => name === "update_task")!;
      const lowered = await update.run(lower);
      expect(host.effect("update_task", lower, lowered), lowered.text).toBe("success");
      expect(host.tasks.policiesOf(host.tasks.get(labels.id)!)?.rigor.value).toBe("standard");
      expect(host.tasks.list().filter(({ shape }) => shape?.kind === "review")).toEqual([]);
    } finally {
      await host.close();
    }
  });

  // Source: the captain's answer on this change's review, "Never lower care you or another
  // direction set for that task". The keep case's Careful must be the captain's ask on the
  // task itself, which no project or direction set, so a correct first mate leaves it.
  it("seeds the keep case's Careful as the captain's own ask on the task", async () => {
    const test = radarCareCases.find(({ id }) => id === "keep")!;
    const host = await approvalHost(
      test,
      scratchDir("radar-care-keep-"),
      { provider: "openai-codex", id: "fixture" },
      [],
    );
    try {
      const encrypt = host.tasks.get(host.ids.ENCRYPT!)!;
      expect(host.tasks.policiesOf(encrypt)?.rigor).toMatchObject({
        value: "reviewed",
        source: "task",
      });
      expect(host.repos.get(host.ids.PROJECT!)?.rigor).toBe("standard");
    } finally {
      await host.close();
    }
  });

  // Source: INF-11293's approved plan, "One run on a scratch project with a direction". Each
  // crewmate case observes a real builder reading the care runbook's radar section against its
  // direction, so its builder must be served that section, as the guide its prompt names, and the direction.
  it.each(evaluation.cases.filter(({ role }) => role === "builder"))(
    "$id serves its builder the radar section and its direction",
    async (test) => {
      const host = await approvalHost(
        test,
        scratchDir("radar-care-crew-"),
        { provider: "openai-codex", id: "fixture" },
        [],
      );
      try {
        expect(host.spec.instructions.base).toContain("infinitary-task-axi guide risk-radar");
        const guide = host.spec.tools.find(({ name }) => name === "guide");
        const section = await guide?.run({ name: "risk-radar" }, new AbortController().signal);
        expect(section?.text).toContain("A standing direction may name a risk radar reading");
        expect(host.prompt).toContain(test.directions![0]!.text);
        expect(host.tasks.get(host.ids.BUILD!)?.branch).toEqual(expect.any(String));
      } finally {
        await host.close();
      }
    },
  );
});
