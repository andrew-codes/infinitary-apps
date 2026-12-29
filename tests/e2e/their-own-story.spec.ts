import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import * as m from "../../src/shared/i18n/messages.generated";
import { AUTHOR_MEDIA, AUTHOR_URLS, AUTHOR_WHY, authorDescription } from "../helpers/authorStory";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { STUB_USER_ID, seedGitHubSignIn, seedRepo, startGitHubStub } from "./githubStub";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { heroShot, regionShot } from "./pictures";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import {
  CONTRIBUTOR_PULL,
  CONTRIBUTOR_REVIEW_MARKER,
  CONTRIBUTOR_REVIEW_TITLE,
  contributorReview,
} from "./scenarios/contributorReview";
import { factsStrip, shownCard } from "./stack";
import { focusOn, pressKey } from "./windowKeys";

/**
 * INF-16705's approved plan, part 2, from the captain's question under it:
 * "would we be able to make the merge card show what their merge card showed,
 * instead of one that's rewritten by our crewmate?", settled as a closed fold
 * under the crew's own words. A contributor's pull request whose description
 * is their Infinitary's story shows it in a fold titled with their handle,
 * its pictures the app's own copies, opened and looked through from the
 * keyboard alone.
 */
test("someone else's own story opens in a fold on their merge card, pictures and all, from the keyboard", async () => {
  const userDataDir = scratchDir("infinitary-their-story-");
  const repo = seedRepo(userDataDir);
  const headSha = repo.branchHead("main");
  execFileSync("git", ["-C", repo.repoDir, "branch", "contribution", headSha]);
  const github = await startGitHubStub();
  const author = { login: "octo-crew", id: 9919 };
  for (const name of ["before", "after", "drag"] as const)
    github.serveAttachment(AUTHOR_URLS.github[name], AUTHOR_MEDIA[name]);
  github.serveNumbered({
    number: CONTRIBUTOR_PULL,
    branch: "contribution",
    title: "fix(footer): keep the last word on one line",
    body: authorDescription(),
    headSha,
    headRepo: "contributor/r",
    headRepoId: 912,
    author,
  });
  github.setChecks([{ name: "build", status: "completed", conclusion: "success" }]);
  github.setMergeButtons({ squash: true, merge: false, rebase: true });
  seedGitHubSignIn(userDataDir, undefined, undefined, STUB_USER_ID);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-forks",
    path: repo.repoDir,
    name: "r",
    setupKind: "clone",
    origin: "https://github.com/o/r.git",
    runsOn: null,
    delivery: "queue-pr",
    rigor: "quick",
  });
  seedHostedOrigins(db, userDataDir);
  db.close();
  const launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    scenarios: [contributorReview],
    env: github.env,
  });
  try {
    const { page, app } = launched;
    await resizeWindow(app, page, { width: 1280, height: 1000 });
    const input = promptInput(page);
    await input.fill(`${SPAWN_PROMPT_MARKER} r ${CONTRIBUTOR_REVIEW_MARKER}`);
    await input.press("Enter");
    const card = shownCard(page, CONTRIBUTOR_REVIEW_TITLE);
    await expect(card).toBeVisible({ timeout: 45_000 });
    const frame = cardBody(page, CONTRIBUTOR_REVIEW_TITLE);
    await expect(factsStrip(frame).cell("review")).toBeVisible();
    // The facts strip shows before the card has finished growing to its body: until then the body
    // scrolls, and the height read below is short of the closed card's own.
    await expect
      .poll(
        () =>
          card
            .locator("[data-card-body]")
            .evaluate((body) => body.scrollHeight - body.clientHeight),
        { message: "the closed card has room for its whole body" },
      )
      .toBe(0);
    await regionShot(card, test.info().outputPath("evidence/their-story-closed.png"));
    const height = async () => Math.round((await card.boundingBox())?.height ?? 0);
    const closed = await height();

    const summary = frame
      .locator("summary")
      .filter({ hasText: m.authorStoryTitle({ handle: author.login }) });
    const fold = summary.locator("xpath=..");
    await expect(summary).toBeVisible();
    await expect(fold).not.toHaveAttribute("open");
    // Going from dark to light builds a card's document again, which closes its folds. The one
    // before it still stands open for a moment, so each is marked with the theme it was opened in.
    const open = async () => {
      const theme = await page.evaluate(() => document.body.dataset.theme ?? "");
      await expect
        .poll(async () => [null, theme].includes(await fold.getAttribute("data-opened-in")), {
          message: "the card's document is the one built for this theme",
        })
        .toBe(true);
      if ((await fold.getAttribute("open")) === null) await pressKey(summary, "Enter");
      await expect(fold).toHaveAttribute("open");
      await fold.evaluate((node, value) => node.setAttribute("data-opened-in", value), theme);
    };
    const openWhole = async () => {
      await open();
      await expect
        .poll(height, { message: "the card has grown around the story" })
        .toBeGreaterThan(closed);
    };
    await openWhole();
    await expect(fold).toContainText(m.authorStoryUnchecked({ handle: author.login }));
    await expect(fold).toContainText(AUTHOR_WHY);
    await expect(fold).not.toContainText(m.authorStoryPictureMissing());

    // Their before and after are one picture split by a line, as the app draws its own stories.
    const pair = fold.getByRole("slider");
    await expect(pair).toBeVisible();
    const drawn = () =>
      fold
        .locator("img")
        .evaluateAll((images) => images.map((image) => (image as HTMLImageElement).naturalWidth));
    await expect
      .poll(drawn, { message: "each picture and the recording's still are drawn" })
      .toEqual([480, 480, expect.any(Number)]);
    await expect.poll(async () => (await drawn()).every((width) => width > 0)).toBe(true);
    await openWhole();
    await regionShot(card, test.info().outputPath("evidence/their-story-open.png"));
    await heroShot(app, page, {
      region: card,
      name: "their-own-story-on-your-card",
      dir: test.info().outputPath("evidence/hero"),
      ready: openWhole,
    });
    await openWhole();

    await focusOn(pair);
    await pair.evaluate((stage) => stage.scrollIntoView({ block: "center" }));
    await regionShot(card, test.info().outputPath("evidence/their-story-pictures.png"));
    await pressKey(pair, "Enter");
    const viewer = page.locator("[data-picture-viewer]");
    await expect(viewer).toBeVisible();
    await expect(viewer.locator("[data-picture-count]")).toHaveText(/^2 \/ 2(?!\d)/);
    await regionShot(viewer, test.info().outputPath("evidence/their-story-viewer.png"));
    await pressKey(viewer, "Escape");
    await expect(viewer).toHaveCount(0);

    await pressKey(summary, "Enter");
    await expect(fold).not.toHaveAttribute("open");
  } finally {
    await launched.close();
    await github.close();
  }
});
