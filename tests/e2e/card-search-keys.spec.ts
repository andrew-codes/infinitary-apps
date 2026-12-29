import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { hostEnv } from "../../src/core/hostEnv";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { FIRSTMATE_CARD_META } from "../../src/shared/cards";
import { refuseNoCardsAreOpen } from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { shownCard, shownEntry } from "./stack";
import { commandSearch, focusOn, pressKey, pressWindowKey, runFromSearch } from "./windowKeys";

const SHOWN = "Review the release checklist";
const ASIDE = "Review offline sync before release";
const HELD = "Review the pricing page";

function seedDecisions(userDataDir: string): string {
  const db = openDatabase(userDataDir);
  try {
    for (const [key, name] of [
      ["APP", "Desktop client"],
      ["WEB", "Website"],
    ] as const) {
      const path = join(userDataDir, key);
      const git = (...args: string[]) =>
        execFileSync("git", args, {
          env: hostEnv({
            HOME: userDataDir,
            GIT_CONFIG_GLOBAL: join(userDataDir, ".gitconfig"),
            GIT_CONFIG_NOSYSTEM: "1",
            GIT_CONFIG_COUNT: "0",
            GIT_CONFIG_PARAMETERS: undefined,
          }),
          stdio: "pipe",
        });
      git("init", "--initial-branch=main", path);
      git(
        "-C",
        path,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@localhost",
        "-c",
        "commit.gpgSign=false",
        "-c",
        `core.hooksPath=${join(userDataDir, "disabled-hooks")}`,
        "commit",
        "--allow-empty",
        "-m",
        "Initial commit",
      );
      seedProject(db, { id: key, key, name, path, setupKind: "init" });
    }
    const tasks = new TaskService({ db, strict: true });
    const aside = seedTask(tasks, {
      id: "offline-sync",
      title: "Check offline sync",
      repoId: "APP",
      status: "idle",
    });
    const held = seedTask(tasks, {
      id: "pricing",
      title: "Refresh pricing",
      repoId: "WEB",
      status: "idle",
    });
    const store = new CardStore(db);
    const at = Date.now();
    store.upsert({
      id: "release-checklist",
      title: SHOWN,
      author: "firstmate",
      meta: FIRSTMATE_CARD_META,
      body: "<p>The checklist covers the desktop and website releases.</p>",
      actions: [],
      status: "ready",
      priority: 50,
      createdAt: at,
    });
    store.upsert({
      id: "offline-results",
      taskId: aside.id,
      title: ASIDE,
      author: "crewmate",
      meta: aside.title,
      body: "<p>The local queue keeps edits until the connection returns.</p>",
      actions: [{ id: "keep", label: "Keep the current behavior", default: true }],
      status: "ready",
      priority: 50,
      createdAt: at + 1,
      minimized: true,
    });
    store.upsert({
      id: "pricing-review",
      taskId: held.id,
      title: HELD,
      author: "crewmate",
      meta: held.title,
      body: "<p>The annual price now sits beside the monthly price.</p>",
      actions: [{ id: "approve", label: "Approve the pricing page", default: true }],
      status: "ready",
      priority: 50,
      createdAt: at + 2,
    });
    return aside.key;
  } finally {
    db.close();
  }
}

function cardPicker(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Search open cards", exact: true });
  return { dialog, field: dialog.getByRole("combobox"), rows: dialog.getByRole("option") };
}

// INF-7877 part 3: find a put-aside card by its words, focus it with Enter,
// then use Go to a card to find every card, including one the project focus holds back.
test("search restores a put-aside card and the cards-only picker finds another project's card", async () => {
  const userDataDir = scratchDir("infinitary-card-search-");
  const key = seedDecisions(userDataDir);
  const { app, page, close } = await launchApp({ userDataDir, withMockProvider: true });
  try {
    await expect(shownCard(page, SHOWN)).toBeVisible();
    const pill = page.locator("[data-project-focus-pill]");
    await pressKey(pill, "Enter");
    await pressKey(page.locator('[data-project-focus-option="APP"]'), "Enter");
    await expect(pill).toHaveAttribute("data-pf-focused", "");

    const search = commandSearch(page);
    await pressWindowKey(app, "k", ["meta"]);
    await expect(search.field).toBeFocused();
    await expect(search.dialog.locator("[data-command-card]")).toHaveCount(0);
    await search.field.fill("jump");
    await expect(search.rows.first()).toHaveAttribute("data-command", "cards.next-new");
    await expect(search.rows.first()).toHaveAttribute("aria-selected", "true");
    await expect(search.row("cards.go-to")).toBeVisible();

    await search.field.fill("release");
    await expect(search.rows.first()).toHaveAttribute("data-command", /^.+$/);
    await expect(search.rows.last()).toHaveAttribute("data-command-card", "offline-results");
    await search.field.fill(`offline ${key}`);
    await expect(search.rows.first()).toHaveText(
      new RegExp(`${ASIDE}.*Desktop client.*${key}.*Put aside`),
    );
    await expect(search.rows.first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(search.dialog).toHaveCount(0);
    await expect(shownCard(page, ASIDE)).toBeVisible();
    await expect(shownEntry(page)).toBeFocused();

    await focusOn(promptInput(page));
    await expect(promptInput(page)).toBeFocused();
    await pressWindowKey(app, "k", ["meta"]);
    await expect(search.field).toBeFocused();
    await search.field.fill(`offline ${key}`);
    await expect(search.rows.first()).toHaveAttribute("data-command-card", "offline-results");
    await page.keyboard.press("Enter");
    await expect(search.dialog).toHaveCount(0);
    await expect(shownEntry(page)).toBeFocused();

    await runFromSearch(app, page, "cards.go-to");
    const picker = cardPicker(page);
    await expect(picker.field).toBeFocused();
    await expect(picker.field).toHaveValue("");
    await expect(picker.rows).toHaveText([
      new RegExp(`${SHOWN}.*First mate`),
      new RegExp(`${ASIDE}.*Desktop client.*Shown`),
      new RegExp(`${HELD}.*Website.*Other project`),
    ]);
    await picker.field.fill("website");
    await expect(picker.rows).toHaveText([new RegExp(HELD)]);
    await page.keyboard.press("Enter");
    await expect(picker.dialog).toHaveCount(0);
    await expect(shownCard(page, HELD)).toBeVisible();
    await expect(shownEntry(page)).toBeFocused();
    await expect(pill).toHaveAttribute("data-pf-focused", "");
    await expect(pill).toContainText("Desktop client");
  } finally {
    await close();
  }
});

// INF-7877 part 3: Enter cannot open a replacement when the selected card ends.
test("Enter leaves card search open when the selected card ends", async () => {
  const userDataDir = scratchDir("infinitary-card-search-removal-");
  seedDecisions(userDataDir);
  const { app, page, close } = await launchApp({ userDataDir, withMockProvider: true });
  try {
    await expect(shownCard(page, SHOWN)).toBeVisible();
    await runFromSearch(app, page, "cards.go-to");
    const picker = cardPicker(page);
    await expect(picker.field).toBeFocused();
    await expect(picker.rows).toHaveCount(3);
    const selected = picker.rows.first();
    await expect(selected).toHaveAttribute("data-command-card", "release-checklist");
    await expect(selected).toHaveAttribute("aria-selected", "true");
    await page.evaluate(() => window.infinitary.cards.noteDone("release-checklist"));
    await expect(picker.rows).toHaveCount(2);
    await expect(picker.rows.first()).toHaveAttribute("data-command-card", "pricing-review");
    await page.keyboard.press("Enter");
    await expect(picker.field).toBeFocused();
  } finally {
    await close();
  }
});

// INF-7877 part 3: Go to a card is discoverable but unavailable with no open cards.
test("Go to a card says why it cannot run when no cards are open", async () => {
  const { app, page, close } = await launchApp({ withMockProvider: true });
  try {
    const search = commandSearch(page);
    await pressWindowKey(app, "k", ["meta"]);
    await expect(search.field).toBeFocused();
    await search.field.fill("go to a card");
    const go = search.row("cards.go-to");
    await expect(go).toHaveAttribute("aria-disabled", "true");
    await expect(go).toContainText(refuseNoCardsAreOpen());
    const rowCount = await search.rows.count();
    for (
      let step = 0;
      step < rowCount && (await go.getAttribute("aria-selected")) !== "true";
      step++
    )
      await page.keyboard.press("ArrowDown");
    await expect(go).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(search.dialog).toBeVisible();
    await expect(search.field).toBeFocused();
  } finally {
    await close();
  }
});
