import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { panelConsentTitle } from "../../src/core/plugins/consentWords";
import * as m from "../../src/shared/i18n/messages.generated";
import { projectPanelItemId, projectPanelShownId } from "../../src/shared/projectPanels";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody, panelBody } from "./frames";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { heroShot, regionShot, windowShot } from "./pictures";
import { settingRow } from "./settings";
import { expectNoCard, shownCard } from "./stack";
import { focusOn as focusControl, pressKey, pressWindowKey, runFromSearch } from "./windowKeys";

/** A panel's files: a manifest asking for `reads`, and a page that shows which version draws. */
function panelFiles(folder: string, version: string, reads: string[]): Record<string, string> {
  return {
    [`.infinitary/panels/${folder}/manifest.json`]: JSON.stringify({
      title: "Deploys",
      placement: { x: "left", y: "top" },
      size: "content",
      reads,
    }),
    [`.infinitary/panels/${folder}/panel.tsx`]: `export default function Panel() {\n  return <p data-fixture="deploys">Deploys ${version}</p>;\n}\n`,
  };
}

/** A repository on `main` with the files given, which a later push changes as a teammate's would. */
function repository(name: string, files: Record<string, string>) {
  const dir = realpathSync(scratchDir(`infinitary-project-panels-${name}-`));
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-C", dir, "-c", `user.name=${name}`, "-c", `user.email=${name}@example.com`, ...args],
      { encoding: "utf8" },
    ).trim();
  const write = (changes: Record<string, string>) => {
    for (const [path, body] of Object.entries(changes)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), body);
    }
    git("add", "-A");
  };
  git("init", "-q", "-b", "main");
  write({ "README.md": `# ${name}\n`, ...files });
  git("commit", "-q", "-m", "Start");
  return {
    dir,
    head: () => git("rev-parse", "HEAD"),
    /** Files changed straight on `main`, as a teammate's push lands; answers its commit. */
    push(changes: Record<string, string>) {
      write(changes);
      git("commit", "-q", "-m", "Change the panels");
      return git("rev-parse", "HEAD");
    },
  };
}

const pill = (page: Page) => page.locator("[data-project-focus-pill]");
async function focusProject(page: Page, key: string) {
  await pressKey(pill(page), "Enter");
  await pressKey(page.locator(`[data-project-focus-option="${key}"]`), "Enter");
  await expect(page.locator("[data-project-focus-row]")).toHaveCount(0);
}

// Intent: INF-14675's approved plan, part 2 (INF-14683), done-when 1 to 4: a panel in a repository's
// own .infinitary/panels arrives off in Settings, Panels; turning it on shows the add card naming its
// reads, and Add it draws it on a rail set to its project, with the project's name as its owner word;
// a focus on another project takes it off its rail; a pushed change waits for Apply; one asking for
// another read keeps the agreed version drawing while the status mark offers Allow, and Allow then
// Add it draws the new one; a folder holding server.ts is refused by name; the panels switch takes it
// away and the off list names its project. Real git folders, isolated home, scripted first mate; no
// account or shared resource.
// biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured fixture argument before testInfo.
test("a project's own panel arrives off, draws only in its project, and asks before reading more", async ({}, testInfo) => {
  test.setTimeout(420_000);
  const harbour = repository("harbour", {
    ...panelFiles("deploys", "v1", ["tasks.board"]),
    ".infinitary/panels/relay/manifest.json": JSON.stringify({ title: "Relay" }),
    ".infinitary/panels/relay/panel.tsx":
      "export default function Panel() {\n  return <p>Relay</p>;\n}\n",
    ".infinitary/panels/relay/server.ts": "export const actions = {};\n",
  });
  const lighthouse = repository("lighthouse", {});
  const at = await launchApp({ withMockProvider: true });
  const { app, page } = at;
  try {
    const { repo } = await page.evaluate(
      (path) => window.infinitary.repos.setup({ kind: "adopt", path, name: "harbour" }),
      harbour.dir,
    );
    await page.evaluate(
      (path) => window.infinitary.repos.setup({ kind: "adopt", path, name: "lighthouse" }),
      lighthouse.dir,
    );
    const id = projectPanelItemId(repo.id, "deploys");
    const shown = projectPanelShownId(repo.id, "deploys");
    const view = () =>
      page.evaluate(
        async (id) =>
          (await window.infinitary.settings.getProjectPanels()).find((one) => one.id === id),
        id,
      );
    // The project files' reader looks at each repository once a minute, so a folder just added
    // shows its panels after the next look.
    await expect.poll(async () => (await view())?.commit, { timeout: 90_000 }).toBe(harbour.head());
    await resizeWindow(app, page, { width: 1600, height: 900 });
    const panel = page.locator(`[data-side-panel="${shown}"]`);
    await expect(panel).toHaveCount(0);

    await test.step("it arrives off under its project, and server.ts is refused by name", async () => {
      await runFromSearch(app, page, "settings.panels");
      const group = page.locator("[data-panels-from-projects]");
      const row = settingRow(page, `project-panel-${id}`);
      await expect(
        group.getByText(m.settingsRunbooksFromProjects(), { exact: true }),
      ).toBeVisible();
      await expect(row.locator("[data-project-panel-from]")).toHaveText(
        m.settingsRunbooksProjectFrom({
          repository: "harbour",
          commit: harbour.head().slice(0, 7),
        }),
      );
      await expect(row.getByRole("switch", { name: "Deploys" })).toHaveAttribute(
        "aria-checked",
        "false",
      );
      const relay = settingRow(page, `project-panel-${projectPanelItemId(repo.id, "relay")}`);
      await expect(relay).toContainText("server.ts");
      await expect(relay.getByRole("switch")).toHaveCount(0);
      await regionShot(group, testInfo.outputPath("project-panels-off.png"));
    });

    await test.step("its switch puts up the add card naming its reads; Add it draws it in its project", async () => {
      const control = settingRow(page, `project-panel-${id}`).getByRole("switch", {
        name: "Deploys",
      });
      await pressKey(control, "Space");
      const title = panelConsentTitle("Deploys", { project: "harbour" });
      await expect(shownCard(page, title)).toBeVisible();
      const rows = cardBody(page, title).locator("dl").first();
      await expect(rows).toContainText(
        `.infinitary/panels/deploys at ${harbour.head().slice(0, 12)}`,
      );
      await expect(rows.locator("dt", { hasText: m.cardConsentReads() })).toBeVisible();
      await expect(rows).toContainText("Your tasks");
      await expect(panel).toHaveCount(0);
      await regionShot(shownCard(page, title), testInfo.outputPath("project-panels-card.png"));
      await pressKey(page.getByRole("button", { name: "Add it", exact: true }), "Enter");
      await expectNoCard(page, title);
      await expect(panelBody(page, shown).locator("[data-fixture]")).toHaveText("Deploys v1", {
        timeout: 30_000,
      });
      await expect(panel.locator("[data-side-panel-attribution]")).toHaveText("harbour");
      const project = (await page.evaluate(() => window.infinitary.projects.list())).find((one) =>
        one.repos?.some((each) => each.id === repo.id),
      );
      await expect
        .poll(
          async () =>
            (await page.evaluate(() => window.infinitary.settings.getLayout())).panelProjects,
        )
        .toMatchObject({ [shown]: [project?.id] });
      await windowShot(page, testInfo.outputPath("project-panels-on.png"));
    });

    await test.step("a focus on another project takes it off its rail, and its own brings it back", async () => {
      const keys = await page.evaluate(() => window.infinitary.projects.list());
      const keyOf = (name: string) =>
        keys.find((one) => one.repos?.some((each) => each.name === name))?.key ?? "";
      await focusProject(page, keyOf("lighthouse"));
      await expect(panel).toBeHidden();
      await focusProject(page, keyOf("harbour"));
      await expect(panel).toBeVisible();
      await runFromSearch(app, page, "project-focus.clear");
    });

    await test.step("a pushed change waits for Apply, and Apply draws it", async () => {
      const changed = harbour.push(panelFiles("deploys", "v2", ["tasks.board"]));
      await expect
        .poll(async () => (await view())?.waiting?.commit, { timeout: 90_000 })
        .toBe(changed);
      await expect(panelBody(page, shown).locator("[data-fixture]")).toHaveText("Deploys v1");
      await runFromSearch(app, page, "settings.panels");
      const waiting = settingRow(page, `project-panel-${id}`).locator(
        "[data-project-panel-waiting]",
      );
      await expect(waiting).toContainText(
        m.settingsPanelsProjectWaiting({ commit: changed.slice(0, 7) }),
      );
      await pressKey(waiting.getByRole("button", { name: m.projectFilesApply() }), "Enter");
      await expect(waiting).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(panelBody(page, shown).locator("[data-fixture]")).toHaveText("Deploys v2", {
        timeout: 30_000,
      });
    });

    await test.step("a change asking for another read keeps v2 drawing; Allow and Add it draw v3", async () => {
      const changed = harbour.push(panelFiles("deploys", "v3", ["tasks.board", "feed.recent"]));
      await expect.poll(async () => (await view())?.waiting?.more, { timeout: 90_000 }).toBe(true);
      expect((await view())?.waiting?.commit).toBe(changed);
      await expect(panelBody(page, shown).locator("[data-fixture]")).toHaveText("Deploys v2");
      const mark = page.locator(`[data-panel-status-mark="${shown}"]`);
      await expect(mark).toHaveAttribute("aria-label", m.panelMarkMore());
      await pressKey(mark, "Enter");
      const details = page.locator(`[data-panel-status-details="${shown}"]`);
      const section = details.locator('[data-panel-status-section="more"]');
      await expect(section).toContainText(m.panelAsksMore({ project: "harbour" }));
      await regionShot(details, testInfo.outputPath("project-panels-asks-more.png"));
      await pressKey(section.getByRole("button", { name: m.panelAllow() }), "Enter");
      const title = panelConsentTitle("Deploys", { project: "harbour" }, true);
      await expect(shownCard(page, title)).toBeVisible();
      await expect(cardBody(page, title).locator("dl").first()).toContainText(
        m.panelReadsActivity(),
        { ignoreCase: true },
      );
      await pressKey(page.getByRole("button", { name: "Update it", exact: true }), "Enter");
      await expectNoCard(page, title);
      await expect(panelBody(page, shown).locator("[data-fixture]")).toHaveText("Deploys v3", {
        timeout: 30_000,
      });
      await expect(mark).toHaveCount(0);
    });

    await test.step("the panels switch takes it away, and the off list names its project", async () => {
      await pressWindowKey(app, ",", ["meta"]);
      const tab = page.locator('[role="tab"][id$="-tab-general"]');
      await focusControl(tab);
      await pressKey(tab, "Enter");
      const yours = page.locator('[data-setting="your-panels"] [role="switch"]');
      await pressKey(yours, "Space");
      await expect(yours).toHaveAttribute("aria-checked", "false");
      await expect(panel).toHaveCount(0);
      const row = page.locator(`[data-off-panel$="${shown}"]`);
      await expect(row.locator("[data-off-panel-project]")).toHaveText(
        m.settingsOffPanelFromProject({ project: "harbour" }),
      );
      await expect(row.locator("[data-panels-remove]")).toHaveCount(0);
      await regionShot(
        page.locator("[data-off-panel-list]"),
        testInfo.outputPath("project-panels-off-list.png"),
      );
      await pressKey(yours, "Space");
      await expect(yours).toHaveAttribute("aria-checked", "true");
      await page.keyboard.press("Escape");
      await expect(panelBody(page, shown).locator("[data-fixture]")).toHaveText("Deploys v3", {
        timeout: 30_000,
      });
    });

    const evidence =
      testInfo.repeatEachIndex === 0 ? process.env.INFINITARY_TASK_EVIDENCE_DIR : undefined;
    if (evidence) {
      await runFromSearch(app, page, "settings.panels");
      const group = page.locator("[data-panels-from-projects]");
      await heroShot(app, page, {
        region: settingRow(page, `project-panel-${id}`),
        anchors: [group.getByText(m.settingsRunbooksFromProjects(), { exact: true })],
        name: "project-panels",
      });
    }
  } finally {
    await at.close();
  }
});
