import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { CLAUDE_CONTROL_PROFILE } from "../../src/core/claude/claudeQueryCore";
import { deviceFolders } from "../../src/core/computers/folders";
import { DevicePairing } from "../../src/core/devices/pairing";
import { joinHome } from "../../src/core/helper/join";
import { helperWords } from "../../src/core/helper/words";
import { PI_CONTROL_PROFILE } from "../../src/core/pi/controlProfile";
import { git } from "../../src/core/workspace/git";
import * as m from "../../src/shared/i18n/messages.generated";
import { claimedPort } from "../helpers/claimedPort";
import { folderDigest } from "../helpers/folderDigest";
import { startPlacedHome } from "../helpers/placedHome";
import { scratchDir } from "../helpers/scratchDirs";
import { FIRST_CONTACT_TIMEOUT_MS } from "./helperContact";
import { type HelperRun, startHelper } from "./helperRun";
import { type LaunchedApp, launchApp } from "./launch";
import { regionShot } from "./pictures";
import { openAddProject } from "./projects";
import {
  endRunWork,
  homes,
  ME,
  pairings,
  RUN_START_TIMEOUT_MS,
  THIS_MAC,
  user,
  work,
} from "./runWork";

/**
 * The outside request's ask (INF-15297's approved plan, part folder-elsewhere):
 * a folder that exists only on a computer that runs work, with no remote,
 * added as a project at the home (docs/fleet.md, "A folder on another
 * computer"). The home is this process; the computer that runs work is the
 * built app as its own process over the real link, its home folder a
 * throwaway one.
 */

const runs: HelperRun[] = [];
const apps: LaunchedApp[] = [];
test.afterEach(async () => {
  await Promise.all(runs.splice(0).map((run) => run.stop()));
  for (const app of apps.splice(0)) await app.close();
  await endRunWork();
});

const THERE = "Mac mini";
// That computer joins as another user on this Mac, so once the home's device
// list reads it, every view names it by that user, not by THERE.
const THERE_LABEL = m.placeRunningAs({ user: "Builder" });
const IDENTITY = ["-c", "user.name=Sam", "-c", "user.email=sam@localhost"];

/** A git folder with no remote: main and idea, tag v1, an edit, an untracked file and an ignored .env. */
async function bakeryAt(bakery: string): Promise<void> {
  mkdirSync(bakery, { recursive: true });
  await git(bakery, ["init", "--quiet", "-b", "main"]);
  writeFileSync(join(bakery, ".gitignore"), ".env\n");
  writeFileSync(join(bakery, "menu.md"), "# Menu\n");
  await git(bakery, ["add", "-A"]);
  await git(bakery, [...IDENTITY, "commit", "-q", "-m", "chore: start the menu"]);
  await git(bakery, ["tag", "v1"]);
  await git(bakery, ["branch", "idea"]);
  writeFileSync(join(bakery, "menu.md"), "# Menu\n\nRye\n");
  writeFileSync(join(bakery, "prices.md"), "Rye: 4\n");
  writeFileSync(join(bakery, ".env"), "OVEN_KEY=hot\n");
}

/** The copy a bakery folder arrives as: every branch and tag, main checked out, its changes uncommitted, no .env. */
async function expectBakeryCopy(copy: string): Promise<void> {
  expect((await git(copy, ["for-each-ref", "--format=%(refname)"])).split("\n").sort()).toEqual([
    "refs/heads/idea",
    "refs/heads/main",
    "refs/tags/v1",
  ]);
  expect(await git(copy, ["symbolic-ref", "--short", "HEAD"])).toBe("main");
  expect(await git(copy, ["remote"])).toBe("");
  expect((await git(copy, ["status", "--porcelain"], { trim: false })).split("\n")).toEqual([
    " M menu.md",
    "?? prices.md",
    "",
  ]);
  expect(readFileSync(join(copy, "menu.md"), "utf8")).toBe("# Menu\n\nRye\n");
  expect(existsSync(join(copy, ".env"))).toBe(false);
}

test("a folder on a computer that runs work is copied into the home's projects folder with its branches, tags and changes, and the folder there stays as it is", async () => {
  const me = user();
  const userData = scratchDir("infinitary-run-work-folder-home-");
  const port = await claimedPort();
  const pairing = new DevicePairing({
    dir: join(userData, "devices"),
    onProblem: () => {},
    ownUid: ME.uid + 1,
  });
  pairings.push(pairing);
  const home = startPlacedHome({
    userData,
    port,
    pairing: () => pairing,
    now: Date.now,
    binding: { backend: "claude", accountId: "claude" },
    profiles: { pi: PI_CONTROL_PROFILE, claude: CLAUDE_CONTROL_PROFILE },
    files: { home: scratchDir("infinitary-run-work-folder-home-folder-"), name: "Studio" },
  });
  homes.push(home);
  await home.listen();

  // On that computer only: a git folder with no remote, and a folder without git.
  const bakery = join(me.homeDir, "code", "bakery");
  await bakeryAt(bakery);
  const notes = join(me.homeDir, "notes");
  mkdirSync(notes, { recursive: true });
  // e2e-fixture: input -- the folder without git on that computer that this journey copies and must leave as it is.
  writeFileSync(join(notes, "plan.md"), "Open at six\n");
  // That computer answers with the folder's real path (macOS temp folders sit under /private).
  const bakeryThere = realpathSync(bakery);
  const bakeryBefore = folderDigest(bakery);
  const notesBefore = folderDigest(notes);

  const { link } = pairing.invite({ kind: "work", at: `127.0.0.1:${port}` });
  await home.settled();
  expect(await work(["join", link], me.env, "yes\n").exited).toBe(0);
  const deviceId = pairing.list()[0]?.id ?? "";
  const running = work(["run"], me.env);
  await expect
    .poll(running.lines, { timeout: RUN_START_TIMEOUT_MS })
    .toContain(helperWords.inReach(THIS_MAC, "MacBook Pro")[0]);
  await expect.poll(() => home.devices.inReach(deviceId)).toBe(true);
  // The home's port answers this computer's folders with these orders over the link (`folderComputersOf`).
  const files = home.files;
  if (!files) throw new Error("the home has no files command");
  home.repos.bindFolders(
    (id) => ({
      id,
      name: "Studio Mac",
      folders: deviceFolders((channel, args) => home.devices.ask(id, channel, args)),
    }),
    (...args) => files.fetchCopy(...args),
  );

  await test.step("a git folder arrives with every branch and tag, its changes uncommitted, and its ignored file left there", async () => {
    const spec = { kind: "adopt" as const, path: "~/code/bakery", computer: deviceId };
    expect(await home.repos.check(spec)).toMatchObject({
      name: "bakery",
      origin: null,
      from: { computer: "Studio Mac", folder: bakeryThere, git: true },
    });
    const added = await home.repos.setup(spec);

    expect(added).toMatchObject({
      created: true,
      copiedFrom: { computer: "Studio Mac", folder: bakeryThere },
      repo: { name: "bakery", setupKind: "adopt", origin: null, delivery: "local-only" },
    });
    const copy = added.repo.path;
    expect(copy).not.toBe(bakeryThere);
    expect(home.repos.list().map((repo) => repo.path)).toContain(copy);
    await expectBakeryCopy(copy);
    expect(folderDigest(bakery)).toEqual(bakeryBefore);
  });

  await test.step("a folder without git arrives as one commit of its files, and nothing is written into it", async () => {
    const added = await home.repos.setup({ kind: "adopt", path: notes, computer: deviceId });

    const copy = added.repo.path;
    expect(added).toMatchObject({ created: true, repo: { name: "notes", origin: null } });
    expect(await git(copy, ["log", "--format=%s"])).toBe("The folder's files");
    expect(await git(copy, ["ls-files"])).toBe("plan.md");
    expect(await git(copy, ["status", "--porcelain"])).toBe("");
    expect(existsSync(join(notes, ".git"))).toBe(false);
    expect(folderDigest(notes)).toEqual(notesBefore);
  });

  await test.step("a folder that is not there is refused in that computer's words, and nothing is made", async () => {
    const listed = home.repos.list().length;
    await expect(
      home.repos.setup({ kind: "adopt", path: "~/code/bagels", computer: deviceId }),
    ).rejects.toThrow(/bagels/);
    expect(home.repos.list()).toHaveLength(listed);
  });
});

test("Settings' Add project offers Folder on each computer that runs work, checks the path there, and adds its copy", async () => {
  // The home is the built app; the computer that runs work is the helper as
  // the work mode composes it, in this process, joined as another user on this Mac.
  const app = await launchApp({ withMockProvider: true });
  apps.push(app);
  const { page } = app;
  const invite = await page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }));
  // The work folder sits in its app data folder, as a real computer keeps it:
  // the files command closes that whole folder.
  const dataDir = join(scratchDir("infinitary-run-work-folder-computer-"), "work");
  const joined = await joinHome({
    text: invite.link,
    dataDir,
    io: { say: () => {}, ask: async () => "yes" },
    device: {
      name: THERE,
      user: { name: "builder", uid: (process.getuid?.() ?? userInfo().uid) + 1000 },
    },
    timeoutMs: 5_000,
  });
  if (!joined.ok) throw new Error(joined.reason);
  const started = startHelper({ dataDir, say: () => {}, retryMs: [50], log: () => {} });
  if (!started.ok) throw new Error(started.reason);
  runs.push(started.run);
  await expect
    .poll(() => started.run.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
    .toBe("in-reach");
  const { deviceId } = joined.grant;
  // Named by an absolute path, since this helper's own home folder is this process's.
  const bakery = join(scratchDir("infinitary-run-work-folder-there-"), "bakery");
  await bakeryAt(bakery);
  const before = folderDigest(bakery);

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Projects", exact: true }).click();
  const add = await openAddProject(page);
  const there = add.locator(`[data-add-project-folder-on="${deviceId}"]`);
  await expect(there).toContainText(m.settingsAddProjectFolderOn({ computer: THERE_LABEL }));
  await regionShot(add, test.info().outputPath("add-project-folder-on.png"));

  await test.step("a path that is not there is refused in that computer's words, and nothing is added", async () => {
    await there.click();
    const path = add.getByLabel(/^The folder's path on /);
    await expect(add).toContainText(m.settingsAddProjectFolderCopied({ computer: THERE_LABEL }));
    await path.fill(join(bakery, "..", "bagels"));
    await add.getByRole("button", { name: "Add folder", exact: true }).click();
    await expect(add.getByRole("status")).toContainText("bagels");
    expect(
      (await page.evaluate(() => window.infinitary.repos.list())).some(
        (repo) => repo.name === "bagels",
      ),
    ).toBe(false);
    await regionShot(add, test.info().outputPath("add-project-folder-refused.png"));
  });

  await test.step("the folder's path there adds its copy, and the folder there stays as it is", async () => {
    await add.getByLabel(/^The folder's path on /).fill(bakery);
    await add.getByRole("button", { name: "Add folder", exact: true }).click();
    // Once added, Settings opens the new project, whose page carries the line.
    const notice = page.locator("[data-repository-notice]");
    await expect(notice).toHaveText(
      m.settingsAddProjectAddedCopy({ name: "bakery", computer: THERE_LABEL }),
    );
    await regionShot(notice, test.info().outputPath("add-project-folder-added.png"));
    const repo = (await page.evaluate(() => window.infinitary.repos.list())).find(
      (one) => one.name === "bakery",
    );
    expect(repo).toMatchObject({ setupKind: "adopt", origin: null });
    expect(repo?.path).not.toBe(realpathSync(bakery));
    await expectBakeryCopy(repo?.path ?? "");
    expect(folderDigest(bakery)).toEqual(before);
  });
});
