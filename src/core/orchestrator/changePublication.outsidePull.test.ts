import type { ChangePresentation } from "@shared/changePresentation";
import { describe, expect, it, vi } from "vitest";
import { saved } from "../../../tests/helpers/savedStory";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// The story opens on its Why heading; no hidden line of the app's comes before it.
const START = "## Why\n";
const OUTSIDE = "Opened by the project's own automation.";

// The reported order (INF-7519): the crewmate saves a story while no pull
// request is open, then something outside the app opens the branch's pull request.
async function storySavedThenOutsidePullRequest(
  outsideBody: string,
  { projectText = "", version = 1, outsideTitle = "feat: share the story" } = {},
) {
  const at = await saved();
  const story = {
    ...(at.tasks.delivery.changePresentation("ab12cd34")?.revisions[0] as ChangePresentation),
    title: "feat: share the story",
    projectText,
    ...(version === 2
      ? {
          version: 2 as const,
          checked: [{ check: "Publication", result: "The story and the pull request agree." }],
        }
      : {}),
  };
  seedDelivery(at.tasks, "ab12cd34", { presentation: undefined, prNumber: undefined });
  at.forge.change = null;
  Object.assign(at.forge, {
    branchHead: async () => story.head,
    pull: async () => ({
      number: 77,
      state: "open",
      merged: false,
      headSha: story.head,
      base: "main",
      readiness: "clean",
    }),
  });
  at.bringBranchHome.mockResolvedValue("");
  at.readHead.mockResolvedValue(story.head);
  vi.spyOn(at.service.publication, "presentationHead").mockResolvedValue(story.head);
  const prepared = await at.service.publication.preparePresentation("ab12cd34", story);
  expect(prepared).toContain("Prepared presentation 1");
  at.forge.change = {
    number: 77,
    url: "https://github.com/x/y/pull/77",
    branch: "fm/task-ab12cd34",
    headSha: story.head,
    title: outsideTitle,
    body: outsideBody,
  };
  return { ...at, story };
}

describe("a story saved before a pull request opened outside the app (INF-7519)", () => {
  it("open_change puts the story on that pull request below its own description", async () => {
    const at = await storySavedThenOutsidePullRequest(OUTSIDE);
    const opened = await at.service.publication.open("ab12cd34", {
      title: "feat: share the story",
      presentation: 1,
    });
    expect(opened).not.toContain("predates");
    expect(at.update).toHaveBeenCalledOnce();
    const body = at.forge.change?.body ?? "";
    expect(body.startsWith(`${OUTSIDE}\n\n${START}`)).toBe(true);
    expect(at.tasks.delivery.changePresentation("ab12cd34")?.published?.number).toBe(77);
  });

  it("open_change puts the story on that pull request when its description is empty", async () => {
    const at = await storySavedThenOutsidePullRequest("");
    await at.service.publication.open("ab12cd34", {
      title: "feat: share the story",
      presentation: 1,
    });
    expect(at.forge.change?.body?.startsWith(START)).toBe(true);
    expect(at.tasks.delivery.changePresentation("ab12cd34")?.published?.number).toBe(77);
  });

  it("open_change keeps the story's own words between that description and the story", async () => {
    const at = await storySavedThenOutsidePullRequest(OUTSIDE, { projectText: "Closes #12" });
    await at.service.publication.open("ab12cd34", {
      title: "feat: share the story",
      presentation: 1,
    });
    expect(at.forge.change?.body?.startsWith(`${OUTSIDE}\n\nCloses #12\n\n${START}`)).toBe(true);
  });

  // A titled story meets the title automation chose: the goal's other outcome, a true refusal
  // naming a step that works.
  it("open_change sends nothing to a pull request titled elsewhere, and the story with that title attaches", async () => {
    const outsideTitle = "chore: automated update";
    const at = await storySavedThenOutsidePullRequest(OUTSIDE, { version: 2, outsideTitle });
    const refused = await at.service.publication.open("ab12cd34", {
      title: "feat: share the story",
      presentation: 1,
    });
    expect(refused).toContain(
      `Nothing was sent: the pull request's title on GitHub reads "${outsideTitle}", not the story's "feat: share the story". The app has no record of setting that title. To keep that title, prepare the story with it and call infinitary-change-axi open again.`,
    );
    expect(at.update).not.toHaveBeenCalled();
    expect(at.forge.change?.body).toBe(OUTSIDE);
    const again = await at.service.publication.preparePresentation("ab12cd34", {
      ...at.story,
      title: outsideTitle,
    });
    expect(again).toContain("Prepared presentation 2");
    await at.service.publication.open("ab12cd34", { title: outsideTitle, presentation: 2 });
    expect(at.forge.change?.body?.startsWith(`${OUTSIDE}\n\n${START}`)).toBe(true);
    expect(at.forge.change?.title).toBe(outsideTitle);
    expect(at.tasks.delivery.changePresentation("ab12cd34")?.published?.number).toBe(77);
  });

  it("show_merge_card gets past publishing the story", async () => {
    const at = await storySavedThenOutsidePullRequest(OUTSIDE);
    const walk = await at.service.mergeCard.walk("ab12cd34");
    expect(walk.stop?.step).not.toBe("publish");
    expect(at.forge.change?.body?.startsWith(`${OUTSIDE}\n\n${START}`)).toBe(true);
  });
});
