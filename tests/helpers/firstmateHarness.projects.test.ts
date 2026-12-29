/**
 * INF-16775: the first mate harness's task service reads each project's
 * settings from the harness's own project registry, as the app's does
 * (`src/core/services.ts`), so a task's merging, care and decision cards in a
 * first mate test follow its project rather than reading as no project.
 * Drives the first mate's own spawn tool and reads each crewmate's brief.
 */
import { expect, it, vi } from "vitest";
import { fakeClockEachTest, setup, tick, toolsOf } from "./firstmateHarness";

fakeClockEachTest();

/** The policies a crewmate's brief serves, as the crewmate reads them. */
function servedPolicies(brief: string) {
  const line = /Current task policies: (\{.*?\})\. Read current policies/.exec(brief);
  if (!line?.[1]) throw Error(`The brief serves no policies:\n${brief}`);
  return JSON.parse(line[1]) as { autonomy: unknown; rigor: unknown };
}

it("starts each project's crewmate under that project's merging, care and decision cards", async () => {
  const h = setup({ silent: true });
  const { repo: harbor } = await h.repos.setup({ kind: "init", name: "harbor" });
  const { repo: lighthouse } = await h.repos.setup({ kind: "init", name: "lighthouse" });
  h.repos.configure(harbor.id, { autonomy: false, rigor: "reviewed", decisionCards: "recommend" });
  h.repos.configure(lighthouse.id, { autonomy: true, rigor: "quick", decisionCards: "choose" });
  await h.agent.converse("Fix the harbor log and the lighthouse docs.");
  const spawn = toolsOf(h.specs).get("spawn_crewmate");
  if (!spawn) throw Error("Missing tool spawn_crewmate");
  const briefOf = async (goal: string, repoId: string) => {
    await spawn.execute("spawn_crewmate", { title: goal, goal, repo_id: repoId });
    await tick();
    let brief = "";
    await vi.waitFor(() => {
      brief =
        h.crewSessions
          .map((session) => session.prompts[0]?.text ?? "")
          .find((text) => text.includes(goal)) ?? "";
      expect(brief).not.toBe("");
    });
    return brief;
  };

  const asksFirst = await briefOf("Fix the harbor log's dropped lines.", harbor.id);
  expect(servedPolicies(asksFirst)).toMatchObject({
    autonomy: { value: false, source: "project" },
    rigor: { value: "reviewed", source: "project", requested: "reviewed" },
  });
  expect(asksFirst).toContain("Decision cards: Recommend defaults (its project's setting).");

  const mergesItself = await briefOf("Fix the lighthouse docs' broken links.", lighthouse.id);
  expect(servedPolicies(mergesItself)).toMatchObject({
    autonomy: { value: true, source: "project" },
    rigor: { value: "quick", source: "project", requested: "quick" },
  });
  expect(mergesItself).toContain("Decision cards: Decide automatically (its project's setting).");
});
