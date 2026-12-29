import { expect, type Locator, type Page, test } from "@playwright/test";
import { FORGE_CLI_WORDS } from "../../src/shared/forges";
import * as m from "../../src/shared/i18n/messages.generated";
import { organizationCardId } from "../../src/shared/projectBlocks";
import { type GitHttpHost, startGitHttpHost } from "../helpers/gitHttpHost";
import { scratchDir } from "../helpers/scratchDirs";
import { arrangeSignin, codeOf, openProjects, section, send } from "./forgeSigninFixtures";
import { gitToken, hostedRepository, standInGitHubCli } from "./forgeStandIns";
import { cardBody } from "./frames";
import { GITHUB_STUB_KEY, type GitHubStub } from "./githubStub";
import { leaveSettings } from "./handoverCards";
import type { LaunchedApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { recordOpened } from "./openedPages";
import { regionShot } from "./pictures";
import { holdCpuBusy, homeReading, replayedCpu } from "./placementCpu";
import { replayedMemory, replayMemoryWithRoom } from "./placementMemory";
import { openAddProject } from "./projects";
import { shownCard } from "./stack";
import { pressKey } from "./windowKeys";

/**
 * Outside issues #679 and #1731: a GitHub organization that has not approved
 * the app hides its projects from the app's sign-in, and neither Add project
 * nor a waiting task said so (docs/forge.md, "An organization that blocks
 * the app"). The GitHub stand-in and a local `git http-backend` answer that
 * sign-in as GitHub does, 404 for the project and the restriction by name on
 * the organization, and answer GitHub CLI's own sign-in as ever.
 */

const APP_PAGE = "https://github.com/settings/connections/applications/Ov23li7sdJT3pjNDf3E7";
const APP_PAGE_WORDS = APP_PAGE.replace("https://", "");
const CLI_KEY = "gho_e2e_github_cli";
const PROJECT = "acme/atlas";
/** A project neither the stand-in nor its git host holds. */
const MISSING = "octo/nowhere";
const CARD_ID = organizationCardId("forge-org:github.com/acme");
const CARD_TITLE = m.cardOrganizationApproveTitle({ organization: "acme", host: "GitHub" });

let launched: LaunchedApp | undefined;
let github: GitHubStub | undefined;
let gitHost: GitHttpHost | undefined;

test.afterEach(async () => {
  await launched?.close();
  await github?.close();
  await gitHost?.close();
  launched = undefined;
  github = undefined;
  gitHost = undefined;
});

/** An app signed in to GitHub, where acme's projects open until `limits` says acme limits apps. */
async function arrange(githubCli?: string) {
  const root = scratchDir("infinitary-blocked-organization-host-");
  hostedRepository(root, PROJECT);
  const host = await startGitHttpHost((authorization) =>
    [GITHUB_STUB_KEY, CLI_KEY].includes(gitToken(authorization) ?? ""),
  );
  gitHost = host;
  host.setRoot(root);
  let limited = false;
  host.hides(
    (path, authorization) =>
      limited && path.startsWith("/acme/") && gitToken(authorization) !== CLI_KEY,
  );
  const arranged = await arrangeSignin(
    { signedIn: true, gitUpstream: host.origin, ...(githubCli ? { githubCli } : {}) },
    [],
  );
  launched = arranged.launched;
  const stub = arranged.github;
  github = stub;
  stub.setProjects([{ fullName: "octo/meterlab", private: true }, { fullName: PROJECT }]);
  // The recorded processor and memory readings have room for a task on any machine this runs on.
  await (await holdCpuBusy(arranged.launched))();
  await replayMemoryWithRoom(arranged.launched);
  await expect
    .poll(() => homeReading(arranged.launched), { timeout: 90_000 })
    .toMatchObject({
      status: "fresh",
      observation: { cpu: replayedCpu("available"), memory: replayedMemory() },
    });
  const limits = (on: boolean) => {
    limited = on;
    stub.limitApps(on ? ["acme"] : [], [CLI_KEY]);
  };
  return { launched: arranged.launched, page: arranged.launched.page, limits };
}

/** Opens Add project's address field, and answers the form it is in. */
async function openAddress(page: Page) {
  const add = await openAddProject(page);
  await add.getByRole("button", { name: "GitHub repo", exact: true }).click();
  return add;
}

async function paste(add: Locator, fullName: string) {
  const link = add.getByPlaceholder("https://github.com/owner/project");
  await link.fill(`https://github.com/${fullName}`);
  await link.press("Enter");
}

/** Adds acme's project while acme still lets the app in, then has it limit apps and asks for a task there. */
async function holdTask(page: Page, limits: (on: boolean) => void): Promise<string> {
  await openProjects(page);
  await paste(await openAddress(page), PROJECT);
  await expect(page.locator("[data-repository-notice]")).toContainText(
    m.settingsAddProjectAdded({ name: "atlas" }),
    { timeout: 60_000 },
  );
  await leaveSettings(page);
  limits(true);
  const title = "check atlas";
  await send(page, `${SPAWN_PROMPT_MARKER} ${title}`);
  await expect(shownCard(page, CARD_TITLE)).toBeVisible({ timeout: 90_000 });
  return title;
}

const taskStatus = async (page: Page, title: string) =>
  (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find((task) =>
    task.title.includes(title),
  )?.status;
const cardIds = async (page: Page) =>
  (await page.evaluate(() => window.infinitary.cards.list())).map((card) => card.id);

test("Add project names the organization that limits apps, its page and GitHub CLI", async () => {
  test.setTimeout(180_000);
  const { launched, page, limits } = await arrange();
  const opened = await recordOpened(launched.app);
  limits(true);
  await openProjects(page);
  const add = await openAddress(page);
  await paste(add, PROJECT);
  const refusal = add.getByRole("status");
  await expect(refusal).toHaveText(
    m.settingsAddProjectNotApproved({
      host: "GitHub",
      organization: "acme",
      page: APP_PAGE_WORDS,
    }),
    { timeout: 60_000 },
  );
  await regionShot(add, test.info().outputPath("add-project-organization.png"));
  await pressKey(refusal.getByRole("button", { name: APP_PAGE_WORDS }), "Enter");
  await expect.poll(opened).toEqual([APP_PAGE]);

  // A project that is not there names no organization.
  await paste(add, MISSING);
  await expect(refusal).toContainText(MISSING, { timeout: 60_000 });
  await expect(refusal).not.toContainText("acme");
});

test("a task an organization stops waits on a card that names it, and GitHub CLI chosen there starts it", async () => {
  test.setTimeout(300_000);
  const cli = standInGitHubCli(CLI_KEY);
  const { launched, page, limits } = await arrange(cli.path);
  const opened = await recordOpened(launched.app);
  const title = await holdTask(page, limits);
  expect(await taskStatus(page, title)).toBe("open");
  const card = shownCard(page, CARD_TITLE);
  await regionShot(card, test.info().outputPath("organization-card.png"));

  const link = cardBody(page, CARD_TITLE).getByRole("link", {
    name: m.cardOrganizationApproveLink({ host: "GitHub" }),
  });
  await pressKey(link, "Enter");
  await expect.poll(opened).toEqual([APP_PAGE]);

  await pressKey(card.getByRole("button", { name: m.integrationsConnectOfferButton() }), "Enter");
  await expect(codeOf(page)).toBeVisible({ timeout: 15_000 });
  // GitHub CLI is asked only once the person chooses it.
  expect(cli.calls()).toEqual([]);
  await section(page)
    .locator('[data-forge-cli="github.com"]')
    .getByRole("button", { name: FORGE_CLI_WORDS.use })
    .click();
  await expect.poll(() => cardIds(page), { timeout: 60_000 }).not.toContain(CARD_ID);
  await expect.poll(() => taskStatus(page, title), { timeout: 90_000 }).not.toBe("open");
  expect(cli.calls()).toContain("auth token --hostname github.com");
});

test("a task an organization stops starts by itself once the organization approves the app", async () => {
  test.setTimeout(420_000);
  const { page, limits } = await arrange();
  const title = await holdTask(page, limits);
  limits(false);
  // Nothing tells the app, so it asks again every two minutes, on a minute's tick.
  await expect.poll(() => cardIds(page), { timeout: 240_000 }).not.toContain(CARD_ID);
  await expect.poll(() => taskStatus(page, title), { timeout: 90_000 }).not.toBe("open");
});
