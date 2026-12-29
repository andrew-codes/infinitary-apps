import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, type Locator, test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import * as m from "../../src/shared/i18n/messages.generated";
import {
  COST_MIN_TASKS,
  COST_WINDOW_DAYS,
  type CostSelection,
  costDayEnds,
  costSeries,
  USAGE_TASK_PAGE,
  usageCategoryValue,
} from "../../src/shared/usage";
import {
  drawnDays,
  placeChoices,
  presentNumbers,
  shownNumbers,
  swapNumbers,
  WRAPPED_DEFAULTS,
  type WrappedLook,
  type WrappedNumber,
} from "../../src/shared/wrappedPicture";
import { scratchDir } from "../helpers/scratchDirs";
import { askFirstmate } from "./lastTurn";
import { launchApp } from "./launch";
import { promptInput } from "./prompt";
import { shownCard } from "./stack";
import {
  focusOnModel,
  focusOnTask,
  SEEDED_COST_PROJECT,
  SEEDED_TASKS,
  SEEDED_USAGE_TASKS,
  seedCostPerTaskLedger,
  seedTokenCoverageLedger,
  seedUsageLedger,
  usageSummary,
  usageTab,
  usageTaskCosts,
  usageTasks,
  usageWrapped,
  wrappedView,
} from "./usage";
import { focusOn, pressKey, runFromSearch, typeInto, untilWindowCommands } from "./windowKeys";

/**
 * Settings → Usage, end to end and by keys alone (docs/usage.md): a real
 * Firstmate turn through the mock provider writes the usage ledger, and the
 * captain opens Usage from command search in estimated dollars, switches
 * to tokens, narrows the period and the work, opens the model's details and
 * leaves them with Escape, and finds the unit they chose after a reload.
 */
test("Usage shows the recorded model usage and keeps the chosen unit, all from the keyboard", async () => {
  const launched = await launchApp({ withMockProvider: true });
  try {
    const { app, page } = launched;
    const usage = usageTab(page);

    await test.step("a Firstmate turn lands in the usage ledger", async () => {
      // The turn's answer, never the character looking idle, which it does before the turn starts.
      await askFirstmate(page, "how much have we used");
      await expect
        .poll(
          async () =>
            (await usageSummary(page, { period: "all", scope: "firstmate" })).total.records,
        )
        .toBeGreaterThan(0);
    });

    await test.step("Open Usage from command search lands on the unit switch, in estimated dollars", async () => {
      await runFromSearch(app, page, "settings.usage");
      await expect(usage.unit("usd")).toBeChecked();
      await expect(usage.unit("usd")).toBeFocused();
      const { models } = await usageSummary(page, { period: "30d", scope: "all" });
      expect(models.length).toBeGreaterThan(0);
      for (const model of models) await expect(usage.model(model.id)).toBeVisible();
    });

    // INF-17677, candidate 24: one total leads, and Cost per task is one line until enough tasks finish.
    await test.step("the period's total leads, the models follow, and Cost per task is one line", async () => {
      const size = (readout: string) =>
        usage.section
          .locator(`[data-usage-readout="${readout}"]`)
          .evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize));
      expect(await size("usage")).toBeGreaterThan(2 * (await size("finished")));
      expect(await size("usage")).toBeGreaterThan(2 * (await size("models")));
      await expect(usage.costEmpty).toHaveText(
        m.settingsUsageCostWaits({
          tasks: String(COST_MIN_TASKS),
          days: String(COST_WINDOW_DAYS),
        }),
      );
      await expect(usage.costReadout("now")).toHaveCount(0);
      const top = async (part: Locator) => (await part.boundingBox())?.y ?? Number.NaN;
      expect(await top(usage.models.first())).toBeLessThan(await top(usage.cost));
    });

    await test.step("the arrows switch every amount to tokens, and the core keeps it", async () => {
      await page.keyboard.press("ArrowLeft");
      await expect(usage.unit("tokens")).toBeChecked();
      await expect
        .poll(
          async () =>
            (await page.evaluate(() => window.infinitary.settings.getPreferences())).appearance
              .usageUnit,
        )
        .toBe("tokens");
    });

    await test.step("Shift+Tab reaches the work and the period on the unit's line, and typing picks one", async () => {
      await page.keyboard.press("Shift+Tab");
      await typeInto(usage.scope, "First mate");
      await expect(usage.scope).toHaveValue("firstmate");
      await page.keyboard.press("Shift+Tab");
      await typeInto(usage.period, "All");
      await expect(usage.period).toHaveValue("all");
      const { models } = await usageSummary(page, { period: "all", scope: "firstmate" });
      await expect(usage.models).toHaveCount(models.length);
    });

    await test.step("a model's details open with Enter and Escape takes focus back to it", async () => {
      for (let step = 0; step < 8 && (await focusOnModel(page)) === null; step++) {
        await page.keyboard.press("Tab");
      }
      const model = await focusOnModel(page);
      expect(model).not.toBeNull();
      await page.keyboard.press("Enter");
      await expect(usage.detail).toHaveAttribute("data-usage-detail", model ?? "");
      await expect(usage.close).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(usage.detail).toHaveCount(0);
      await expect.poll(() => focusOnModel(page)).toBe(model);
      // Escape closed the details alone; Settings is still open.
      await expect(usage.section).toBeVisible();
    });

    await test.step("Usage opens again in the unit chosen, with the period and work started over", async () => {
      await page.reload();
      await untilWindowCommands(page);
      await runFromSearch(app, page, "settings.usage");
      await expect(usage.unit("tokens")).toBeChecked();
      await expect(usage.period).toHaveValue("30d");
      await expect(usage.scope).toHaveValue("all");
    });

    await test.step("Switch Usage units goes back to estimated dollars from command search", async () => {
      await runFromSearch(app, page, "usage.unit");
      await expect(usage.unit("usd")).toBeChecked();
      await expect
        .poll(
          async () =>
            (await page.evaluate(() => window.infinitary.settings.getPreferences())).appearance
              .usageUnit,
        )
        .toBe("usd");
    });
  } finally {
    await launched.close();
  }
});

test("Recent tasks sort by cost before paging, using the keyboard", async () => {
  const userDataDir = scratchDir("usage-sort-");
  seedUsageLedger(userDataDir, { reverseChronology: true });
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { app, page } = launched;
    const usage = usageTab(page);
    await runFromSearch(app, page, "settings.usage");
    const sort = usage.section.locator("[data-usage-sort]");
    const highestCostTitle = SEEDED_TASKS[0]?.[0];
    const newestTitle = SEEDED_TASKS[SEEDED_TASKS.length - 1]?.[0];
    if (!highestCostTitle || !newestTitle) throw new Error("The usage ledger needs seeded tasks");
    await expect(sort).toHaveValue("newest");
    await expect(usage.tasks.first()).toContainText(newestTitle);
    await focusOn(sort);
    await typeInto(sort, "h");
    await expect(sort).toHaveValue("highest-cost");
    await expect(usage.tasks.first()).toContainText(highestCostTitle);
    await expect(usage.tasks).toHaveCount(10);
    await pressKey(usage.more, "Enter");
    await expect(usage.tasks).toHaveCount(20);
    await expect(usage.tasks.first()).toContainText(highestCostTitle);
    const firstAdded = await usage.tasks.nth(10).getAttribute("data-usage-task");
    expect(firstAdded).not.toBeNull();
    await expect.poll(() => focusOnTask(page)).toBe(firstAdded);
    await runFromSearch(app, page, "usage.unit");
    await expect(usage.tasks).toHaveCount(20);
    await expect(sort).toHaveValue("highest-cost");
    await focusOn(usage.period);
    await typeInto(usage.period, "All");
    await expect(usage.period).toHaveValue("all");
    await expect(usage.tasks).toHaveCount(10);
    await expect(sort).toHaveValue("highest-cost");
    await expect(usage.tasks.first()).toContainText(highestCostTitle);
    await focusOn(sort);
    await typeInto(sort, "n");
    await expect(sort).toHaveValue("newest");
    await expect(usage.tasks.first()).toContainText(newestTitle);
    await focusOn(usage.period);
    await focusOn(sort);
    await typeInto(sort, "h");
    await expect(sort).toHaveValue("highest-cost");
    await pressKey(sort, "Escape");
    await expect(usage.section).toBeHidden();
    await runFromSearch(app, page, "settings.usage");
    await expect(sort).toHaveValue("newest");
  } finally {
    await launched.close();
  }
});

/**
 * Where it went and the recent tasks over a seeded ledger (FI3-993): the
 * Firstmate first, each project with its kinds of work, other work last,
 * and the newest tasks ten at a time, all by keys - See more adds the next
 * ten and takes focus to the first of them, the unit keeps the list as it
 * is, and a new period starts it over at ten.
 */
test("Usage groups where it went by project and lists recent tasks ten at a time, from the keyboard", async () => {
  const userDataDir = scratchDir("infinitary-usage-recent-");
  seedUsageLedger(userDataDir);
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { app, page } = launched;
    const usage = usageTab(page);
    const listed = () =>
      usage.tasks.evaluateAll((rows) => rows.map((row) => row.getAttribute("data-usage-task")));
    const newest = async (limit: number) =>
      (await usageTasks(page, { period: "30d", scope: "all", limit })).tasks.map(
        (each) => each.task.key,
      );
    /** Tab on until See more holds focus: every task's key before it is a stop. */
    const tabToMore = async () => {
      for (
        let step = 0;
        step < 40 && !(await usage.more.evaluate((more) => more === document.activeElement));
        step++
      ) {
        await page.keyboard.press("Tab");
      }
      await expect(usage.more).toBeFocused();
    };

    await test.step("Where it went lists the Firstmate, each project with its kinds of work, then other work", async () => {
      await expect(promptInput(page)).toBeVisible();
      await runFromSearch(app, page, "settings.usage");
      await expect(usage.unit("usd")).toBeFocused();
      const { where } = await usageSummary(page, { period: "30d", scope: "all" });
      expect(where.projects.length).toBe(2);
      await expect(usage.where).toHaveCount(where.projects.length + 2);
      await expect(usage.where.first()).toHaveAttribute("data-usage-place", "firstmate");
      await expect(usage.where.last()).toHaveAttribute("data-usage-place", "other");
      for (const project of where.projects) {
        await expect(
          usage.project(project.project?.id ?? "").locator("[data-usage-kind]"),
        ).toHaveCount(project.kinds.length);
      }
    });

    await test.step("the newest ten tasks are listed, and See more adds ten and takes focus to the first of them", async () => {
      await expect.poll(listed).toEqual(await newest(USAGE_TASK_PAGE));
      await tabToMore();
      await page.keyboard.press("Enter");
      const twenty = await newest(2 * USAGE_TASK_PAGE);
      await expect.poll(listed).toEqual(twenty);
      await expect.poll(() => focusOnTask(page)).toBe(twenty[USAGE_TASK_PAGE]);
    });

    await test.step("the rest comes with the next See more, and See more goes", async () => {
      // Each listed task's key is a Tab stop of its own on the way (FI3-1271).
      await tabToMore();
      await page.keyboard.press(" ");
      await expect(usage.tasks).toHaveCount(SEEDED_USAGE_TASKS);
      expect(new Set(await listed()).size).toBe(SEEDED_USAGE_TASKS);
      await expect(usage.more).toHaveCount(0);
    });

    await test.step("switching the unit keeps every task listed, in the same order", async () => {
      const before = await listed();
      await runFromSearch(app, page, "usage.unit");
      await expect(usage.unit("tokens")).toBeChecked();
      await expect.poll(listed).toEqual(before);
    });

    await test.step("a new period starts the list over at ten", async () => {
      await runFromSearch(app, page, "settings.usage");
      await expect(usage.unit("tokens")).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Shift+Tab");
      await typeInto(usage.period, "All");
      await expect(usage.period).toHaveValue("all");
      await expect(usage.tasks).toHaveCount(USAGE_TASK_PAGE);
      await expect(usage.more).toBeVisible();
    });
  } finally {
    await launched.close();
  }
});

test("Usage preserves category coverage through the ledger, filters and model details", async () => {
  const userDataDir = scratchDir("infinitary-token-coverage-");
  seedTokenCoverageLedger(userDataDir);
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { app, page } = launched;
    const usage = usageTab(page);
    await expect(promptInput(page)).toBeVisible();
    await runFromSearch(app, page, "settings.usage");
    // Usage opens in dollars; category coverage is a token reading.
    await runFromSearch(app, page, "usage.unit");
    await expect(usage.unit("tokens")).toBeChecked();
    const summary = await usageSummary(page, { period: "30d", scope: "all" });
    expect(summary.total.tokenReported).toEqual({
      input: 3,
      output: 2,
      cacheRead: 1,
      cacheWrite: 1,
    });
    // Each model includes genuinely missing categories, explicit zeros, or complete coverage.
    for (const model of summary.models) {
      await pressKey(usage.model(model.id), "Enter");
      await expect(usage.detail).toHaveAttribute("data-usage-detail", model.id);
      for (const category of ["input", "output", "cacheRead", "cacheWrite"] as const) {
        await expect(usage.categoryValue(category)).toHaveAttribute(
          "data-usage-value",
          String(usageCategoryValue(model.amount, category, "tokens") ?? ""),
        );
        await expect(usage.tokenCoverage(category)).toHaveAttribute(
          "data-usage-reported",
          String(model.amount.tokenReported?.[category] ?? ""),
        );
        await expect(usage.tokenCoverage(category)).toHaveAttribute(
          "data-usage-records",
          String(model.amount.records),
        );
      }
      await page.keyboard.press("Escape");
    }
    await runFromSearch(app, page, "usage.unit");
    await expect(usage.unit("usd")).toBeChecked();
    const first = summary.models[0];
    if (!first) throw new Error("Missing seeded models");
    await usage.model(first.id).click();
    await expect(usage.tokenCoverage("input")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await runFromSearch(app, page, "usage.unit");
    await expect(usage.unit("tokens")).toBeChecked();
    await usage.scope.selectOption("firstmate");
    expect(
      (await usageSummary(page, { period: "30d", scope: "firstmate" })).total.tokenReported,
    ).toEqual(summary.total.tokenReported);
    await usage.scope.selectOption("other");
    await expect(usage.models).toHaveCount(0);
  } finally {
    await launched.close();
  }
});

/**
 * Cost per task over five seeded weeks of finished work (docs/usage.md):
 * the median line of each finished task with its reviews, in dollars, its
 * readouts checked against the core's own read, a project and a kind
 * picked from the filters by keys alone, Escape closing a filter onto its
 * row, the Values table giving every day's window, and the filters back at
 * All when Usage opens again.
 */
test("Cost per task draws the median finished task and filters by project and kind, from the keyboard", async () => {
  const userDataDir = scratchDir("infinitary-usage-cost-");
  seedCostPerTaskLedger(userDataDir);
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { app, page } = launched;
    const usage = usageTab(page);
    /** The readout's figure matches the core's read, worked by the same shared math. */
    const readsAs = async (selection: CostSelection) => {
      await expect
        .poll(async () => {
          const costs = await usageTaskCosts(page, { period: "30d" });
          const expected = costSeries(costs, selection, "usd").now.median;
          const shown = await usage.costReadout("now").getAttribute("data-usage-value");
          return expected !== null && shown === String(expected);
        })
        .toBe(true);
    };
    /** Tab on until the element holds focus. */
    const tabTo = async (target: ReturnType<typeof usage.costFilter>) => {
      for (
        let step = 0;
        step < 60 && !(await target.evaluate((element) => element === document.activeElement));
        step++
      ) {
        await page.keyboard.press("Tab");
      }
      await expect(target).toBeFocused();
    };
    const projects = usage.costFilter("projects");
    const kinds = usage.costFilter("kinds");

    await test.step("Usage opens in dollars and draws the median of every finished task", async () => {
      await expect(promptInput(page)).toBeVisible();
      await runFromSearch(app, page, "settings.usage");
      await expect(usage.unit("usd")).toBeFocused();
      await expect(usage.cost).toBeVisible();
      await expect(usage.costLines.first()).toBeVisible();
      await expect(usage.costEmpty).toHaveCount(0);
      await readsAs({ projects: null, kinds: null });
    });

    await test.step("a project picked from the Projects filter by keys redraws the median for it alone", async () => {
      await tabTo(projects.locator("summary"));
      await page.keyboard.press("Enter");
      await expect(projects).toHaveAttribute("open", "");
      await page.keyboard.press("Tab");
      await expect(projects.locator("[data-usage-cost-all]")).toBeFocused();
      await expect(projects.locator("[data-usage-cost-all]")).toBeChecked();
      // The project's id on the record, as the read names it.
      const { tasks } = await usageTaskCosts(page, { period: "30d" });
      const fm = tasks.find((task) => task.project?.name === SEEDED_COST_PROJECT)?.project?.id;
      if (!fm) throw new Error("The seeded project has no finished task");
      const firstmate = projects.locator(`input[value="${fm}"]`);
      await tabTo(firstmate);
      await page.keyboard.press(" ");
      await expect(firstmate).toBeChecked();
      await expect(projects.locator("[data-usage-cost-all]")).not.toBeChecked();
      await readsAs({ projects: new Set([fm]), kinds: null });
    });

    await test.step("Escape closes the filter onto its row and leaves Settings open", async () => {
      await page.keyboard.press("Escape");
      await expect(projects).not.toHaveAttribute("open", "");
      await expect(projects.locator("summary")).toBeFocused();
      await expect(usage.section).toBeVisible();
    });

    await test.step("a kind picked too narrows the line to that project's implementation work", async () => {
      await tabTo(kinds.locator("summary"));
      await page.keyboard.press(" ");
      const implement = kinds.locator('input[value="implement"]');
      await expect(kinds.locator('input[value="review"]')).toHaveCount(0);
      await tabTo(implement);
      await page.keyboard.press(" ");
      await expect(implement).toBeChecked();
      const { tasks } = await usageTaskCosts(page, { period: "30d" });
      const fm = tasks.find((task) => task.project?.name === SEEDED_COST_PROJECT)?.project?.id;
      await readsAs({ projects: new Set([fm ?? ""]), kinds: new Set(["implement"]) });
      await page.keyboard.press("Escape");
      await expect(kinds.locator("summary")).toBeFocused();
    });

    await test.step("Values gives every day's window, today last", async () => {
      const summary = usage.costValues.locator("summary");
      await tabTo(summary);
      await page.keyboard.press("Enter");
      const costs = await usageTaskCosts(page, { period: "30d" });
      await expect(usage.costValues.locator("tbody tr")).toHaveCount(costDayEnds(costs).length);
    });

    await test.step("the filters are back at All when Usage opens again", async () => {
      await page.reload();
      await untilWindowCommands(page);
      await runFromSearch(app, page, "settings.usage");
      await expect(projects.locator("[data-usage-cost-all]")).toBeChecked();
      await expect(kinds.locator("[data-usage-cost-all]")).toBeChecked();
      await readsAs({ projects: null, kinds: null });
    });
  } finally {
    await launched.close();
  }
});

/**
 * Usage's Wrapped view by keys alone (docs/usage.md, "Wrapped"): Open
 * Wrapped from command search lands on its first option with the picture
 * drawn in the plan's order; a number on the picture opens a menu of the
 * numbers that fit its place and picking one swaps the two; each look shows
 * only what it has room for; Reset numbers brings the order back; Save
 * picture opens the save sheet in Downloads and keeps a 1080 x 1350 PNG
 * where the person chose; Escape leaves for Usage with focus on the Wrapped
 * button, which opens the view again on the options left there (the
 * approved plan: "The app remembers them").
 */
test("Wrapped draws the crew's numbers, swaps them on the picture and saves the PNG, all from the keyboard", async () => {
  const userDataDir = scratchDir("infinitary-usage-wrapped-");
  seedCostPerTaskLedger(userDataDir);
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { app, page } = launched;
    const wrapped = wrappedView(page);
    const read = await usageWrapped(page, { period: "year" });
    const present = presentNumbers(read);
    const shownAs = (look: WrappedLook, order: readonly WrappedNumber[]) =>
      expect(wrapped.picture).toHaveAttribute(
        "data-wrapped-shown",
        shownNumbers(look, order, present).join(","),
      );

    await test.step("Open Wrapped from command search draws the plan's order, on Tiles", async () => {
      await expect(promptInput(page)).toBeVisible();
      await runFromSearch(app, page, "usage.wrapped");
      await expect(wrapped.picture).toBeVisible();
      await expect(wrapped.option("look", "tiles")).toBeFocused();
      await expect(wrapped.picture).toHaveAttribute("data-wrapped-look", "tiles");
      await shownAs("tiles", WRAPPED_DEFAULTS.order);
      // The seeded five weeks are well under 100 days, so the picture draws only its own days.
      await expect(wrapped.picture).toHaveAttribute(
        "data-wrapped-days",
        String(drawnDays(read).length),
      );
    });

    await test.step("the lead's menu offers only numbers that fit there, and picking one swaps the two", async () => {
      const lead = shownNumbers("tiles", WRAPPED_DEFAULTS.order, present)[0] as WrappedNumber;
      const offered = placeChoices("tiles", WRAPPED_DEFAULTS.order, present, 0);
      await pressKey(wrapped.place(0), "Enter");
      await expect(wrapped.menu).toBeVisible();
      await expect(wrapped.choices).toHaveCount(offered.length + 1);
      expect(
        await wrapped.choices.evaluateAll((items) =>
          items.map((item) => item.getAttribute("data-wrapped-choice")),
        ),
      ).toEqual([lead, ...offered]);
      await expect(wrapped.choices.first()).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(wrapped.menu).toHaveCount(0);
      await expect(wrapped.place(0)).toBeFocused();
      await expect(wrapped.view).toBeVisible();

      await page.keyboard.press("Enter");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await expect(wrapped.menu).toHaveCount(0);
      await shownAs(
        "tiles",
        swapNumbers(WRAPPED_DEFAULTS.order, lead, offered[0] as WrappedNumber),
      );
      await expect(wrapped.place(0)).toBeFocused();
    });

    await test.step("each look shows only what it has room for, and Crew orbit leads with peak crew", async () => {
      const order = swapNumbers(
        WRAPPED_DEFAULTS.order,
        shownNumbers("tiles", WRAPPED_DEFAULTS.order, present)[0] as WrappedNumber,
        placeChoices("tiles", WRAPPED_DEFAULTS.order, present, 0)[0] as WrappedNumber,
      );
      await pressKey(wrapped.option("look", "tiles"), "ArrowRight");
      await expect(wrapped.option("look", "ring")).toBeChecked();
      await shownAs("ring", order);
      await page.keyboard.press("ArrowRight");
      await expect(wrapped.option("look", "orbit")).toBeChecked();
      await shownAs("orbit", order);
      await expect(wrapped.picture).toHaveAttribute("data-wrapped-shown", /^peak,/);
    });

    await test.step("Reset numbers brings back the plan's order", async () => {
      await pressKey(wrapped.reset, "Enter");
      await shownAs("orbit", WRAPPED_DEFAULTS.order);
    });

    await test.step("colors, a name and the period redraw the picture", async () => {
      await pressKey(wrapped.option("colors", "space"), "ArrowRight");
      await expect(wrapped.picture).toHaveAttribute("data-wrapped-colors", "ember");
      const before = await wrapped.picture.evaluate((canvas: HTMLCanvasElement) =>
        canvas.toDataURL(),
      );
      await focusOn(wrapped.name);
      await typeInto(wrapped.name, "@crew");
      await expect
        .poll(() => wrapped.picture.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL()))
        .not.toBe(before);
      const recent = await usageWrapped(page, { period: "30d" });
      await pressKey(wrapped.option("period", "year"), "ArrowRight");
      await expect(wrapped.option("period", "30d")).toBeChecked();
      await expect(wrapped.picture).toHaveAttribute(
        "data-wrapped-days",
        String(drawnDays(recent).length),
      );
    });

    await test.step("Save picture opens the save sheet in Downloads and keeps a 1080 x 1350 PNG where it was pointed", async () => {
      const downloads = await app.evaluate(({ app: electron }) => electron.getPath("downloads"));
      const chosen = join(scratchDir("infinitary-usage-wrapped-saved-"), "My Wrapped.png");
      // The system sheet cannot be driven by keys here: it answers the path a person would choose.
      await app.evaluate(({ dialog }, filePath) => {
        const asked: unknown[] = [];
        (globalThis as { wrappedSheet?: unknown[] }).wrappedSheet = asked;
        dialog.showSaveDialog = (async (...args: unknown[]) => {
          asked.push(args.at(-1));
          return { canceled: false, filePath };
        }) as never;
      }, chosen);
      await pressKey(wrapped.save, "Enter");
      await expect(wrapped.status).toHaveText(
        m.settingsUsageWrappedSaved({ name: "My Wrapped.png" }),
      );
      const sheet = await app.evaluate(
        () => (globalThis as { wrappedSheet?: { defaultPath?: string }[] }).wrappedSheet ?? [],
      );
      expect(sheet).toHaveLength(1);
      expect(dirname(sheet[0]?.defaultPath ?? "")).toBe(downloads);
      expect(sheet[0]?.defaultPath).toMatch(/\.png$/);
      // A hermetic home on a Mac has no Downloads folder until something is written there.
      const inDownloads = existsSync(downloads) ? readdirSync(downloads) : [];
      expect(inDownloads.filter((file) => file.endsWith(".png"))).toEqual([]);
      const png = readFileSync(chosen);
      // A PNG's header: the signature, then the IHDR chunk's width and height as big-endian words.
      expect(png.subarray(1, 4).toString("ascii")).toBe("PNG");
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1080, 1350]);
    });

    await test.step("Escape leaves for Usage on the Wrapped button, which opens the view again on the options left there", async () => {
      await pressKey(wrapped.name, "Escape");
      await expect(wrapped.view).toHaveCount(0);
      await expect(wrapped.open).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(wrapped.picture).toBeVisible();
      await expect(wrapped.option("look", "orbit")).toBeChecked();
      await expect(wrapped.option("colors", "ember")).toBeChecked();
      await expect(wrapped.option("period", "30d")).toBeChecked();
      await expect(wrapped.name).toHaveValue("@crew");
      const recent = presentNumbers(await usageWrapped(page, { period: "30d" }));
      await expect(wrapped.picture).toHaveAttribute(
        "data-wrapped-shown",
        shownNumbers("orbit", WRAPPED_DEFAULTS.order, recent).join(","),
      );
    });
  } finally {
    await launched.close();
  }
});

const WRAPPED_CARD_TITLE = "Your Wrapped is ready";

/**
 * Wrapped's doors by keys (docs/usage.md, "The December door"; INF-9541's
 * plan, part 1, answer "In December only"): in December, with work finished,
 * the top bar shows "Wrapped {year}"; Enter on it opens Wrapped, and Escape
 * comes back to it, now an icon that stays one after a reload. Usage carries
 * its Wrapped button in its header, not on the milestone strip. The first
 * mate's Open Wrapped button opens the view too. In November the door is gone.
 */
test("the top bar's Wrapped door opens Wrapped in December and quiets once used, by keys", async () => {
  const userDataDir = scratchDir("infinitary-usage-wrapped-door-");
  seedCostPerTaskLedger(userDataDir);
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert({
      id: "card-open-wrapped",
      author: "firstmate",
      priority: 40,
      title: WRAPPED_CARD_TITLE,
      meta: "now",
      body: "<p>Your year in work is ready to look at.</p>",
      status: "ready",
      createdAt: Date.now(),
      actions: [
        {
          id: "open-wrapped",
          label: m.commandUsageWrapped(),
          default: true,
          effect: { kind: "open", target: "wrapped" },
        },
      ],
    });
  } finally {
    db.close();
  }
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { app, page } = launched;
    const wrapped = wrappedView(page);
    const door = page.locator("[data-topbar] [data-wrapped-door]");
    // A December other than the runner's own, so the label's year proves the window's clock.
    await page.clock.install({ time: new Date(2027, 11, 3, 10, 0, 0) });
    await page.reload();
    await expect(promptInput(page)).toBeVisible();

    await test.step("in December the top bar offers Wrapped 2027, and Enter opens it", async () => {
      await expect(door).toHaveAttribute("data-wrapped-door", "label");
      await expect(door).toHaveText(m.shellTopBarWrapped({ year: "2027" }));
      // Tab from the project pill, the top bar's stop before the door.
      await focusOn(page.locator("[data-topbar] [data-project-focus-pill]"));
      await page.keyboard.press("Tab");
      await expect(door).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(wrapped.picture).toBeVisible();
    });

    await test.step("Escape comes back to the door, now an icon, and it stays one after a reload", async () => {
      await page.keyboard.press("Escape");
      await expect(wrapped.view).toHaveCount(0);
      await expect(door).toHaveAttribute("data-wrapped-door", "icon");
      await expect(door).toBeFocused();
      await expect(door).toHaveAccessibleName(m.commandUsageWrapped());
      await page.reload();
      await expect(promptInput(page)).toBeVisible();
      await expect(door).toHaveAttribute("data-wrapped-door", "icon");
    });

    await test.step("Back to Usage on a view the door opened stays in Usage", async () => {
      await pressKey(door, "Enter");
      await expect(wrapped.picture).toBeVisible();
      await pressKey(page.locator("[data-wrapped-back]"), "Enter");
      await expect(wrapped.view).toHaveCount(0);
      await expect(wrapped.open).toBeFocused();
      await expect(door).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(promptInput(page)).toBeVisible();
    });

    await test.step("Usage's Wrapped button sits in its header, and the milestone strip has none", async () => {
      await runFromSearch(app, page, "settings.usage");
      const usage = page.locator('[data-settings-section="usage"]');
      await expect(usage.locator("[data-usage-milestone]")).toBeVisible();
      await expect(usage.locator("[data-usage-milestone] [data-usage-wrapped-open]")).toHaveCount(
        0,
      );
      await expect(usage.locator("[data-usage-header] [data-usage-wrapped-open]")).toBeVisible();
      await pressKey(wrapped.open, "Enter");
      await expect(wrapped.picture).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(wrapped.open).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(promptInput(page)).toBeVisible();
    });

    await test.step("the first mate's Open Wrapped button opens the view", async () => {
      const card = shownCard(page, WRAPPED_CARD_TITLE);
      await expect(card).toBeVisible();
      await pressKey(
        card.getByRole("button", { name: m.commandUsageWrapped(), exact: true }),
        "Enter",
      );
      await expect(wrapped.picture).toBeVisible();
      await page.keyboard.press("Escape");
    });

    await test.step("in November the top bar shows no door", async () => {
      await page.clock.setSystemTime(new Date(2027, 10, 20, 10, 0, 0));
      await page.reload();
      await expect(promptInput(page)).toBeVisible();
      await expect(page.locator("[data-topbar]")).toBeVisible();
      // The door could draw only after a summary read; wait for one so a door shown in November is seen.
      expect(
        (await usageSummary(page, { period: "7d", scope: "task" })).finishedEver,
      ).toBeGreaterThan(0);
      await expect(door).toHaveCount(0);
    });
  } finally {
    await launched.close();
  }
});

// A home where nothing has finished yet has no Wrapped to show, so December brings no door.
test("a home with nothing finished shows no Wrapped door in December", async () => {
  const userDataDir = scratchDir("infinitary-usage-wrapped-none-");
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { page } = launched;
    await page.clock.install({ time: new Date(2027, 11, 3, 10, 0, 0) });
    await page.reload();
    await expect(promptInput(page)).toBeVisible();
    await expect(page.locator("[data-topbar]")).toBeVisible();
    expect((await usageSummary(page, { period: "7d", scope: "task" })).finishedEver).toBe(0);
    await expect(page.locator("[data-wrapped-door]")).toHaveCount(0);
  } finally {
    await launched.close();
  }
});
