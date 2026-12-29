import { expect, type Page, test } from "@playwright/test";
import { accountWaitTarget } from "../../src/shared/forgeAccounts";
import { forgeSignInCardId } from "../../src/shared/forges";
import * as m from "../../src/shared/i18n/messages.generated";
import { INTEGRATIONS_WORDS } from "../../src/shared/integrations";
import { type GitHttpHost, startGitHttpHost } from "../helpers/gitHttpHost";
import { scratchDir } from "../helpers/scratchDirs";
import {
  arrangeSignin,
  codeOf,
  openIntegrations,
  openProjects,
  section,
  send,
  signInStates,
} from "./forgeSigninFixtures";
import { gitToken, hostedRepository } from "./forgeStandIns";
import { GITHUB_STUB_KEY, type GitHubStub, STUB_LOGIN, STUB_USER_ID } from "./githubStub";
import type { LaunchedApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { holdCpuBusy, homeReading, replayedCpu } from "./placementCpu";
import { replayedMemory, replayMemoryWithRoom } from "./placementMemory";
import { openAddProject, projectSettings } from "./projects";
import { shownCard } from "./stack";

/**
 * Several GitHub accounts, one for each project (`docs/forge.md`, "Several
 * accounts on one host"). The app starts signed in to GitHub as octo, signs
 * in a second account, octo-work, through GitHub's device flow, and adds a
 * project from each account's list and three by pasted links. Every request a project makes - its
 * clone through the app's git endpoint and its API reads - carries that
 * project's account's sign-in, and once octo-work is signed out its project's
 * work waits for octo-work rather than going out as octo, until octo-work
 * signs in again; signing it out once more moves its projects to octo. The GitHub
 * stand-in answers each token as its own account; a local `git http-backend`
 * stands in for github.com behind the app's git endpoint
 * (`INFINITARY_GIT_UPSTREAM_URL`). Every sign-in is made up. This
 * computer's processor and memory readings are recorded ones with room
 * (`placementCpu.ts`, `placementMemory.ts`).
 */

/** The second account, as GitHub knows it. */
const WORK = { token: "gho_e2e_work_sign_in", login: "octo-work", id: 7310442 };
/** Each account's own project on the git host, and one more of octo-work's it does not add. */
const OCTO_PROJECT = "octo/website";
const WORK_PROJECT = "octo-work/atlas";
const WORK_OTHER = "octo-work/charts";
/** Pasted links: one octo-work alone can open, one both open and only octo-work can push to, one both can push to. */
const WORK_ONLY = "octo-work/charts";
const WORK_PUSHES = "acme/roadmap";
const BOTH_PUSH = "acme/handbook";
/** The task asked for in octo-work's project once octo-work is signed out; its title names the project. */
const WAITING_TASK = "check atlas";

const accountName = (login: string) => `GitHub (${login})`;
/** Each account's GitHub row, found by its actions menu, which names the account's connection. */
const rowOf = (page: Page, login: string) =>
  section(page)
    .locator('[data-forge-row="github.com"]')
    .filter({
      has: page.getByRole("button", {
        name: m.settingsIntegrationsActionsLabel({ name: accountName(login) }),
        exact: true,
      }),
    });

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

/**
 * The tokens the git host received for one repository, one per request,
 * refused ones included. A pasted link's address has no `.git`, and git's
 * server finds the same repository under both paths.
 */
function gitTokensFor(host: GitHttpHost, fullName: string): (string | undefined)[] {
  return host.seen
    .filter(
      (exchange) =>
        exchange.url.startsWith(`/${fullName}.git/`) || exchange.url.startsWith(`/${fullName}/`),
    )
    .map((exchange) => gitToken(exchange.headers.authorization as string | undefined));
}

/** The tokens GitHub's API received for one repository's own paths. */
function apiTokensFor(stub: GitHubStub, fullName: string): string[] {
  return stub
    .signedRequests()
    .filter(
      ({ request }) =>
        request.split(" ")[1]?.startsWith(`/repos/${fullName}/`) ||
        request.endsWith(`/repos/${fullName}`),
    )
    .map(({ token }) => token);
}

async function repoNamed(page: Page, name: string) {
  const repo = (await page.evaluate(() => window.infinitary.repos.list())).find(
    (row) => row.name === name,
  );
  if (!repo) throw new Error(`No project named ${name}`);
  return repo;
}

/** Adds `fullName` from `login`'s list in Add project, and returns the added project. */
async function addFromAccount(page: Page, login: string, fullName: string, hidden: string) {
  const add = await openAddProject(page);
  await add.getByRole("button", { name: "GitHub repo", exact: true }).click();
  // The host holds two accounts, so Add project asks which account's list to show.
  const account = add.locator("[data-add-project-account] select");
  await expect(account).toBeVisible();
  await account.selectOption({ label: login });
  // Only that account's repositories are listed.
  await expect(add.getByText(fullName, { exact: false })).toBeVisible({ timeout: 15_000 });
  await expect(add.getByText(hidden, { exact: false })).toHaveCount(0);
  await add.getByLabel(m.settingsAddProjectFind()).fill(fullName.split("/")[1] as string);
  await add.getByRole("button", { name: m.settingsAddProjectAdd(), exact: true }).first().click();
  const name = fullName.split("/")[1] as string;
  await expect(page.locator("[data-repository-notice]")).toContainText(
    m.settingsAddProjectAdded({ name }),
    { timeout: 60_000 },
  );
  return repoNamed(page, name);
}

// Intent: the task's ask, "Connect several GitHub accounts, one for each
// project", and its rule, "a project's request is sent with that project's
// account or not sent" (docs/forge.md, "Several accounts on one host").
test("two GitHub accounts: each project's requests carry its own account, and a signed-out account's project waits for it", async () => {
  test.setTimeout(300_000);
  const root = scratchDir("infinitary-two-accounts-host-");
  hostedRepository(root, OCTO_PROJECT);
  hostedRepository(root, WORK_PROJECT);
  hostedRepository(root, WORK_ONLY);
  hostedRepository(root, WORK_PUSHES);
  hostedRepository(root, BOTH_PUSH);
  // The host takes either account's sign-in; which one each request carried is the subject.
  const host = await startGitHttpHost((authorization) =>
    [GITHUB_STUB_KEY, WORK.token].includes(gitToken(authorization) ?? ""),
  );
  gitHost = host;
  host.setRoot(root);
  const arranged = await arrangeSignin({ signedIn: true, gitUpstream: host.origin }, []);
  launched = arranged.launched;
  github = arranged.github;
  const stub = arranged.github;
  const { page } = launched;
  // The runner is not the computer this journey describes: on a hosted Mac's
  // three processors and 7 GB, its own load can leave no room for a standard
  // task, and the task octo-work's sign-in resumes then rightly waits for
  // room instead of starting. So the home reads the recorded available
  // processor counters and a memory reading with room before any task is
  // asked for.
  await (await holdCpuBusy(arranged.launched))();
  await replayMemoryWithRoom(arranged.launched);
  await expect
    .poll(() => homeReading(arranged.launched), { timeout: 90_000 })
    .toMatchObject({
      status: "fresh",
      observation: { cpu: replayedCpu("available"), memory: replayedMemory() },
    });
  stub.addAccount({
    ...WORK,
    projects: [
      { fullName: WORK_PROJECT, updatedAt: "2026-09-23T10:00:00Z" },
      { fullName: WORK_OTHER, updatedAt: "2026-09-21T10:00:00Z" },
      { fullName: WORK_ONLY, updatedAt: "2026-09-19T10:00:00Z" },
      {
        fullName: WORK_PUSHES,
        updatedAt: "2026-09-18T10:00:00Z",
        sharedWithFirst: { push: false },
      },
      { fullName: BOTH_PUSH, updatedAt: "2026-09-17T10:00:00Z", sharedWithFirst: { push: true } },
    ],
  });
  const octoId = String(STUB_USER_ID);
  const workId = String(WORK.id);
  const githubRows = () => section(page).locator('[data-forge-row="github.com"]');
  // Git's first request carries no key, and the endpoint asks the host
  // for a renamed repository's redirect with no sign-in at all; only
  // requests that carry a sign-in are counted.
  const signedFor = (fullName: string) =>
    gitTokensFor(host, fullName).filter((token) => token !== undefined);
  const waitingCardId = forgeSignInCardId(accountWaitTarget("github.com", workId));
  const waitingCard = async () =>
    (await page.evaluate(() => window.infinitary.cards.list())).find(
      (card) => card.id === waitingCardId,
    );
  const waitingTask = async () =>
    (await page.evaluate(() => window.infinitary.tasks.board())).tasks
      .filter((task) => task.title.includes(WAITING_TASK))
      .map((task) => ({ project: task.repo?.name, status: task.status }));
  let atlasRequestsBefore = 0;

  await test.step("a second account signs in through GitHub's device flow, and the existing projects keep the first", async () => {
    // Both projects there were added while the host held one account, so they record none.
    expect((await repoNamed(page, "meterlab")).forgeAccount).toBeUndefined();
    await openIntegrations(page);
    await page.locator('[data-integration-add="github"]').getByRole("button").click();
    await expect(codeOf(page)).toBeVisible({ timeout: 15_000 });
    stub.device.approve(WORK.token);
    await expect
      .poll(() => signInStates(page), { timeout: 30_000 })
      .toEqual([
        ["github.com", "ok"],
        ["github.com", "ok"],
      ]);
    // One GitHub row per account, each named by its login.
    await expect(githubRows()).toHaveCount(2);
    await expect(rowOf(page, STUB_LOGIN)).toHaveCount(1);
    await expect(rowOf(page, WORK.login)).toHaveCount(1);
    // Adding the second account gave every existing project the account it used until now.
    expect((await repoNamed(page, "meterlab")).forgeAccount).toBe(octoId);
    expect((await repoNamed(page, "ledger")).forgeAccount).toBe(octoId);
    await page.keyboard.press("Escape");
  });

  await test.step("Add project lists each account's projects, and a project added from one records it", async () => {
    await openProjects(page);
    const atlas = await addFromAccount(page, WORK.login, WORK_PROJECT, OCTO_PROJECT);
    expect(atlas.forgeAccount).toBe(workId);
    // Its page says which account it uses.
    await expect(projectSettings(page, atlas.id).locator("[data-forge-account]")).toHaveValue(
      workId,
    );
    await page.locator("[data-project-back]").click();
    const website = await addFromAccount(page, STUB_LOGIN, OCTO_PROJECT, WORK_PROJECT);
    expect(website.forgeAccount).toBe(octoId);
    await expect(projectSettings(page, website.id).locator("[data-forge-account]")).toHaveValue(
      octoId,
    );
    // Settings stays open on the added project; Integrations is its own tab.
  });

  await test.step("a pasted link uses the only account that can open it, else the only one that can push, and asks when both can push", async () => {
    const add = page.locator("[data-add-project]");
    const paste = async (fullName: string) => {
      await page.locator("[data-project-back]").click();
      await openAddProject(page);
      await add.getByRole("button", { name: "GitHub repo", exact: true }).click();
      const link = add.getByPlaceholder("https://github.com/owner/project");
      await link.fill(`https://github.com/${fullName}`);
      await link.press("Enter");
    };
    await paste(WORK_ONLY);
    await expect(page.locator("[data-repository-notice]")).toContainText(
      m.settingsAddProjectAdded({ name: "charts" }),
      { timeout: 60_000 },
    );
    expect((await repoNamed(page, "charts")).forgeAccount).toBe(workId);
    await paste(WORK_PUSHES);
    await expect(page.locator("[data-repository-notice]")).toContainText(
      m.settingsAddProjectAdded({ name: "roadmap" }),
      { timeout: 60_000 },
    );
    expect((await repoNamed(page, "roadmap")).forgeAccount).toBe(workId);
    // Each clone went out with octo-work's sign-in alone.
    expect(signedFor(WORK_ONLY)).not.toContain(GITHUB_STUB_KEY);
    expect(signedFor(WORK_ONLY)).toContain(WORK.token);
    expect(signedFor(WORK_PUSHES)).not.toContain(GITHUB_STUB_KEY);
    expect(signedFor(WORK_PUSHES)).toContain(WORK.token);
    // Both can push: nothing is added, and the person is asked to choose one under Account.
    await paste(BOTH_PUSH);
    await expect(add.getByRole("status")).toContainText(
      m.settingsAddProjectChooseAccount({ accounts: `${STUB_LOGIN}, ${WORK.login}` }),
      { timeout: 30_000 },
    );
    expect(
      (await page.evaluate(() => window.infinitary.repos.list())).map((repo) => repo.name),
    ).not.toContain("handbook");
    // Added again with octo-work chosen under Account, it uses octo-work.
    await add.locator("[data-add-project-account] select").selectOption({ label: WORK.login });
    await add.getByPlaceholder("https://github.com/owner/project").press("Enter");
    await expect(page.locator("[data-repository-notice]")).toContainText(
      m.settingsAddProjectAdded({ name: "handbook" }),
      { timeout: 60_000 },
    );
    expect((await repoNamed(page, "handbook")).forgeAccount).toBe(workId);
    expect(signedFor(BOTH_PUSH)).toContain(WORK.token);
    expect(signedFor(BOTH_PUSH)).not.toContain(GITHUB_STUB_KEY);
  });

  await test.step("each project's requests carry its own account's sign-in, never the other's", async () => {
    // The clone through the app's git endpoint reached the host with the project's account.
    const atlasGit = gitTokensFor(host, WORK_PROJECT);
    const websiteGit = gitTokensFor(host, OCTO_PROJECT);
    expect(atlasGit).toContain(WORK.token);
    expect(atlasGit).not.toContain(GITHUB_STUB_KEY);
    expect(websiteGit).toContain(GITHUB_STUB_KEY);
    expect(websiteGit).not.toContain(WORK.token);
    // GitHub's API: each account's list was read with its own sign-in, and no
    // read of a project went out with the other account's.
    expect(
      stub
        .signedRequests()
        .filter(({ request }) => request === "GET /user/repos")
        .map(({ token }) => token),
    ).toEqual(expect.arrayContaining([GITHUB_STUB_KEY, WORK.token]));
    expect(apiTokensFor(stub, WORK_PROJECT)).not.toContain(GITHUB_STUB_KEY);
    expect(apiTokensFor(stub, OCTO_PROJECT)).not.toContain(WORK.token);
    test.info().annotations.push({
      type: "requests per project",
      description: JSON.stringify({
        git: { [WORK_PROJECT]: atlasGit.length, [OCTO_PROJECT]: websiteGit.length },
        api: {
          [WORK_PROJECT]: apiTokensFor(stub, WORK_PROJECT).length,
          [OCTO_PROJECT]: apiTokensFor(stub, OCTO_PROJECT).length,
        },
      }),
    });
  });

  await test.step("signed out, octo-work's project waits for octo-work and never goes out as octo", async () => {
    await page.getByRole("tab", { name: INTEGRATIONS_WORDS.title }).click();
    const workRow = rowOf(page, WORK.login);
    await workRow
      .getByRole("button", {
        name: m.settingsIntegrationsActionsLabel({ name: accountName(WORK.login) }),
      })
      .click();
    await page.getByRole("menuitem", { name: m.settingsIntegrationsSignOutRemove() }).click();
    // The account's projects are named before it goes; they are left waiting for it.
    const removal = page.locator("[data-account-removal]");
    await expect(removal).toContainText("atlas");
    await expect(removal).toContainText("charts");
    await expect(removal).toContainText("roadmap");
    await expect(removal).toContainText("handbook");
    await removal.locator("[data-account-leave]").click();
    await expect
      .poll(() => signInStates(page), { timeout: 30_000 })
      .toEqual([["github.com", "ok"]]);
    expect((await repoNamed(page, "atlas")).forgeAccount).toBe(workId);
    await page.keyboard.press("Escape");

    atlasRequestsBefore = signedFor(WORK_PROJECT).length;
    // A task in octo-work's project: its start fetches the project first.
    await send(page, `${SPAWN_PROMPT_MARKER} ${WAITING_TASK}`);
    await expect.poll(waitingCard, { timeout: 90_000 }).toBeDefined();
    const card = await waitingCard();
    test
      .info()
      .annotations.push({ type: "waiting card", description: `${card?.id}: ${card?.title}` });
    // The card names the account it waits for, signed out as it is.
    expect(card?.title).toContain(WORK.login);
    await expect(shownCard(page, card?.title ?? "")).toBeVisible({ timeout: 30_000 });
    // The task is in octo-work's project, and went back to the line rather
    // than starting with another account.
    expect(await waitingTask()).toEqual([{ project: "atlas", status: "open" }]);
    // The endpoint refused it before the host: nothing more reached atlas, and never as octo.
    expect(signedFor(WORK_PROJECT)).toHaveLength(atlasRequestsBefore);
    expect(gitTokensFor(host, WORK_PROJECT)).not.toContain(GITHUB_STUB_KEY);
    expect(apiTokensFor(stub, WORK_PROJECT)).not.toContain(GITHUB_STUB_KEY);
  });
  await test.step("octo-work signing in again resumes its project's waiting task, with octo-work's sign-in", async () => {
    await openIntegrations(page);
    await page.locator('[data-integration-add="github"]').getByRole("button").click();
    await expect(codeOf(page)).toBeVisible({ timeout: 15_000 });
    stub.device.approve(WORK.token);
    await expect
      .poll(() => signInStates(page), { timeout: 30_000 })
      .toEqual([
        ["github.com", "ok"],
        ["github.com", "ok"],
      ]);
    await page.keyboard.press("Escape");
    // The card comes down and the task leaves the line, its start fetching atlas as octo-work.
    await expect.poll(waitingCard, { timeout: 60_000 }).toBeUndefined();
    await expect
      .poll(async () => (await waitingTask()).map((task) => task.status), { timeout: 90_000 })
      .not.toEqual(["open"]);
    await expect
      .poll(() => signedFor(WORK_PROJECT).length, { timeout: 60_000 })
      .toBeGreaterThan(atlasRequestsBefore);
    expect(gitTokensFor(host, WORK_PROJECT)).not.toContain(GITHUB_STUB_KEY);
  });

  await test.step("signing octo-work out once more can move its projects to octo", async () => {
    await openIntegrations(page);
    const workRow = rowOf(page, WORK.login);
    await workRow
      .getByRole("button", {
        name: m.settingsIntegrationsActionsLabel({ name: accountName(WORK.login) }),
      })
      .click();
    await page.getByRole("menuitem", { name: m.settingsIntegrationsSignOutRemove() }).click();
    const removal = page.locator("[data-account-removal]");
    await expect(removal).toContainText("atlas");
    await removal.locator(`[data-account-move="${octoId}"]`).click();
    await expect
      .poll(() => signInStates(page), { timeout: 30_000 })
      .toEqual([["github.com", "ok"]]);
    for (const name of ["atlas", "charts", "roadmap", "handbook"])
      expect((await repoNamed(page, name)).forgeAccount).toBe(octoId);
    // Projects that were octo's keep it.
    expect((await repoNamed(page, "website")).forgeAccount).toBe(octoId);
  });
});
