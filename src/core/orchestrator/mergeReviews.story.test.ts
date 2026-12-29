import { describe, expect, it, vi } from "vitest";
import {
  AUTHOR_MEDIA,
  AUTHOR_URLS,
  authorDescription,
  playsWithPoster,
} from "../../../tests/helpers/authorStory";
import { HEAD, onGitHub, openPull } from "../../../tests/helpers/mergeReviewsHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { theirChangeOf } from "./theirChange";
import { TheirStories } from "./theirStory";

// Integration budget (docs/test-cohorts/merge-reviews-harness.md): a real git init per case.
vi.setConfig({ testTimeout: 10_000 });

// Intent: INF-16705's approved plan, part 2: the host reads the description when the crew names
// the pull request, and "the crewmate never reads it and learns only a typed fact that a story
// was found"; it is drawn only for a pull request someone else opened.
describe("the author's own story when a pull request is named", () => {
  const MINE = "583231";
  const held = (host: string) => [{ key: "gh", host, user: MINE, createdAt: 1 }];
  async function named(author: { id: string; handle: string }, description: string) {
    const dir = scratchDir("infinitary-their-story-");
    const theirStories = new TheirStories({ dir: () => dir, probe: playsWithPoster });
    const at = await onGitHub(undefined, undefined, undefined, {
      forgeAccounts: held,
      theirStories,
    });
    const download = vi.fn(async (url: string) => {
      const name = Object.entries(AUTHOR_URLS.github).find(([, known]) => known === url)?.[0];
      return AUTHOR_MEDIA[name as keyof typeof AUTHOR_MEDIA].bytes;
    });
    Object.assign(at.forge, { attachments: { download } });
    at.host.pull = openPull({ author, description });
    const answer = await at.service.checkTool.checkForCrew(at.task.id, { pull: 23 });
    return { at, answer, download };
  }
  const theirs = { id: "9919", handle: "octo-crew" };

  it("keeps someone else's story and tells the crewmate only that there is one", async () => {
    const { at, answer, download } = await named(theirs, authorDescription());
    const review = at.reviews()[0];
    expect(review?.authorStory).toEqual({
      file: expect.stringMatching(/^ab12cd34-[0-9a-f]{32}\.json$/),
      head: HEAD,
    });
    expect(download).toHaveBeenCalledTimes(3);
    expect(answer).toContain("Its description holds its author's own Infinitary story.");
    for (const word of ["footer", "Every card draws", "user-attachments", "Android"])
      expect(answer).not.toContain(word);
  });

  it("reads none on the captain's own pull request or from an ordinary description", async () => {
    const own = await named({ id: MINE, handle: "captain" }, authorDescription());
    expect(own.at.reviews()[0]?.authorStory).toBeUndefined();
    expect(own.download).not.toHaveBeenCalled();
    const plain = await named(theirs, "Fixes the footer.");
    expect(plain.at.reviews()[0]?.authorStory).toBeUndefined();
    expect(plain.answer).not.toContain("own Infinitary story");
  });

  it("shows the story on a review past the branch rules too, at the version it is about", async () => {
    const { at } = await named(theirs, authorDescription());
    at.host.pull = { ...at.host.pull, readiness: "blocked" };
    const skip = await at.prepareSkip();
    const delivery = at.tasks.get(at.task.id)?.delivery;
    const file = at.reviews().find((review) => !review.skips)?.authorStory?.file;
    expect(theirChangeOf(delivery, skip.id, held)?.story).toEqual({
      handle: "octo-crew",
      file,
      earlier: false,
    });
    expect(theirChangeOf(delivery, skip.id, held, "f".repeat(40))?.story?.earlier).toBe(true);
  });
});
