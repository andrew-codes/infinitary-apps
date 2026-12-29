import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { seedProject } from "../../src/core/workspace/seedProject";
import { COMPUTERS_PER_PAGE } from "../../src/renderer/src/character/crew/computers";
import type { DeviceGrant } from "../../src/shared/devices";
import { connectClient } from "../helpers/connectionClient";
import { scratchDir } from "../helpers/scratchDirs";
import { clusterFixture } from "./clusterFixture";
import { crewSummary } from "./crew";
import { launchApp } from "./launch";
import { expectClearOf, intersects, type Rect, resizeWindow, within } from "./layout";
import { promptInput } from "./prompt";
import { expandDock, expectRecordBody, hideRecord, recordCard } from "./rails";
import { settingRow } from "./settings";
import { focusOn, pressKey, runFromSearch } from "./windowKeys";

function crewTargets(page: import("@playwright/test").Page) {
  return page
    .locator("[data-crew-model-name]")
    .filter({ visible: true })
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return {
          computer: node.getAttribute("data-crew-computer") ?? "home",
          box: { x, y, width, height },
        };
      }),
    );
}

function union(boxes: Rect[]): Rect {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return {
    x,
    y,
    width: Math.max(...boxes.map((b) => b.x + b.width)) - x,
    height: Math.max(...boxes.map((b) => b.y + b.height)) - y,
  };
}

test("actual task placement groups work computers, and keyboard inspection opens the same records behind the stage", async () => {
  const peers: DeviceGrant[] = [];
  const userDataDir = clusterFixture([4, 6, 2], peers);
  // With crew labels off each crewmate's target is a box on its glyph, which
  // this test reads as where the crewmate sits; a label stands above its
  // glyph and is as wide as its words (docs/crew-orbits.md, "Crew labels").
  const db = openDatabase(userDataDir);
  const settings = new SettingsStore(db);
  settings.setAppearance({ ...settings.getAppearance(), crewLabels: "off" });
  db.close();
  const app = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { page } = app;
    const board = await page.evaluate(() => window.infinitary.tasks.board());
    const devices = await page.evaluate(() => window.infinitary.devices.list());
    expect(board.tasks.filter((task) => task.status === "active")).toHaveLength(12);
    await expect(page.locator("[data-computer-cluster]")).toHaveCount(3);
    // Another computer's crew sit beyond the home formation, never inside it
    // or on a home crewmate.
    await expect
      .poll(async () => {
        const targets = await crewTargets(page);
        const home = targets.filter((t) => t.computer === "home");
        const remote = targets.filter((t) => t.computer !== "home");
        if (home.length === 0 || remote.length === 0) return ["not painted yet"];
        const formation = union(home.map((t) => t.box));
        return remote
          .filter((r) => intersects(r.box, formation) || home.some((h) => intersects(h.box, r.box)))
          .map((r) => `${r.computer} at ${Math.round(r.box.x)},${Math.round(r.box.y)}`);
      })
      .toEqual([]);
    for (const device of devices) {
      const cluster = page.locator(`[data-computer-cluster="${device.id}"]`);
      await expect(cluster).toBeVisible();
      await expect(cluster).toContainText(device.name);
      const tasks = board.tasks.filter((task) => task.executionDeviceId === device.id);
      expect(tasks.length).toBeGreaterThan(0);
      for (const task of tasks) {
        const target = page.locator(`[data-crew-model-name="${task.id}"]`);
        await expect(target).toHaveAttribute("data-crew-computer", device.id);
        await focusOn(target);
        await expect(crewSummary(page)).toHaveAttribute("data-crew-summary", task.id);
        await pressKey(target, "Escape");
      }
    }
    const peer = peers[0];
    if (!peer) throw new Error("No reachable peer fixture");
    const connection = await connectClient({ ...peer, at: `127.0.0.1:${app.connectionPort}` });
    try {
      await expect(page.locator(`[data-computer-cluster="${peer.deviceId}"]`)).toHaveAttribute(
        "data-computer-reachable",
        "true",
      );
    } finally {
      await connection.close();
    }
    await expect(page.locator(`[data-computer-cluster="${peer.deviceId}"]`)).toHaveAttribute(
      "data-computer-reachable",
      "false",
    );
    const task = board.tasks.find((task) => task.executionDeviceId !== null);
    if (!task) throw new Error("Remote task fixture missing");
    const target = page.locator(`[data-crew-model-name="${task.id}"]`);
    await pressKey(target, "Enter");
    await expect(recordCard(page)).toHaveAttribute("data-task-record", task.id);
    await expectRecordBody(page);
    await expect(page.locator("[data-computer-cluster]").filter({ visible: true })).toHaveCount(0);
    await expect(crewSummary(page)).toHaveCount(0);
    await hideRecord(page).click();
    await expect(page.locator("[data-computer-cluster]").filter({ visible: true })).toHaveCount(3);
    await resizeWindow(app.app, page, { width: 960, height: 700 });
    await focusOn(target);
    await expect(crewSummary(page)).toHaveAttribute("data-crew-summary", task.id);
    await expectClearOf(page, crewSummary(page), promptInput(page));
  } finally {
    await app.close();
  }
});

/** Eight computers with work: this Mac and seven others, past one page. */
const ROSTER = [2, 1, 1, 1, 1, 1, 1, 1];

test("computer paging keeps every task reachable by keyboard without limiting the roster", async () => {
  const app = await launchApp({
    userDataDir: clusterFixture(ROSTER),
    withMockProvider: true,
  });
  // Each page shows this Mac and the next others, up to the stage's own page size.
  const others = ROSTER.length - 1;
  const shownOn = (pageIndex: number) =>
    1 + Math.min(COMPUTERS_PER_PAGE - 1, others - pageIndex * (COMPUTERS_PER_PAGE - 1));
  try {
    const { page } = app;
    const board = await page.evaluate(() => window.infinitary.tasks.board());
    const seen = new Set<string>();
    for (let pageIndex = 0; pageIndex < 2; pageIndex++) {
      await expect(page.locator("[data-computer-cluster]")).toHaveCount(shownOn(pageIndex));
      const computerIds = await page
        .locator("[data-computer-cluster]")
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-computer-cluster")));
      const pageTasks = board.tasks.filter(
        (task) =>
          task.status === "active" && computerIds.includes(task.executionDeviceId ?? "home"),
      );
      const targets = page.locator("[data-crew-model-name]").filter({ visible: true });
      await expect(targets).toHaveCount(pageTasks.length);
      for (const task of pageTasks) {
        const target = page.locator(`[data-crew-model-name="${task.id}"]`);
        seen.add(task.id);
        await focusOn(target);
        await expect(crewSummary(page)).toHaveAttribute("data-crew-summary", task.id);
        await pressKey(target, "Escape");
      }
      if (pageIndex === 0) await runFromSearch(app.app, page, "computers.next");
    }
    expect(seen).toEqual(
      new Set(board.tasks.filter((task) => task.status === "active").map((task) => task.id)),
    );
    await runFromSearch(app.app, page, "computers.previous");
    await expect(page.locator("[data-computer-cluster]")).toHaveCount(6);
  } finally {
    await app.close();
  }
});

test("a crowded last-known fleet retains all 64 inspectable crew at minimum width", async () => {
  const app = await launchApp({
    userDataDir: clusterFixture([24, 16, 12, 8, 4, 0]),
    withMockProvider: true,
  });
  try {
    const { page } = app;
    await resizeWindow(app.app, page, { width: 960, height: 700 });
    const board = await page.evaluate(() => window.infinitary.tasks.board());
    const active = board.tasks.filter((task) => task.status === "active");
    expect(active).toHaveLength(64);
    await expect(page.locator("[data-crew-model-name]").filter({ visible: true })).toHaveCount(64);
    // The whole scene shrinks to the narrow window: every crewmate stays inside it.
    const viewport = await page.evaluate(() => ({
      x: 0,
      y: 0,
      width: innerWidth,
      height: innerHeight,
    }));
    await expect
      .poll(async () =>
        (await crewTargets(page)).flatMap((t) =>
          within(t.box, viewport).map((edge) => `${t.computer}: ${edge}`),
        ),
      )
      .toEqual([]);
    // INF-8767's approved plan: with the Tasks panel expanded the scene fits
    // the room its rail leaves, so no crewmate sits under the panel.
    await expandDock(page, "now");
    const rail = page.locator('[data-rail="right"]');
    await expect
      .poll(async () => {
        const panel = await rail.boundingBox();
        if (!panel || panel.width === 0) return ["the Tasks rail is not drawn yet"];
        return (await crewTargets(page))
          .filter((t) => intersects(t.box, panel))
          .map((t) => `${t.computer} at ${Math.round(t.box.x)},${Math.round(t.box.y)}`);
      })
      .toEqual([]);
    for (const task of active.filter((task) => task.id.endsWith("-0"))) {
      const target = page.locator(`[data-crew-model-name="${task.id}"]`);
      await expect(target).toHaveAttribute("data-crew-computer", task.executionDeviceId ?? "home");
      await focusOn(target);
      await expect(crewSummary(page)).toHaveAttribute("data-crew-summary", task.id);
      await pressKey(target, "Escape");
    }
  } finally {
    await app.close();
  }
});

/**
 * The arrows the near crew layer drew, as the stage names each one it paints
 * (`data-crew-arrows`, `kind:from>to`, stageReadings.ts), sorted. Which color
 * each kind is drawn in is `drawDependencyLink`'s, held by its unit test in
 * `crewmate.test.ts`; this journey holds which arrows the stage draws
 * between computers (INF-2456, in place of counting canvas pixel hues).
 */
async function drawnArrows(page: import("@playwright/test").Page): Promise<string[]> {
  const arrows = await page
    .locator('canvas[data-crew-layer="near"]')
    .getAttribute("data-crew-arrows");
  return (arrows ?? "").split(" ").filter(Boolean).sort();
}

// Captain (INF-556): "i do think drawing a wait between computers may be helpful",
// chosen as "Solid gray, like every other wait"; "for a reviewer relationship, it
// should use the orange color that we use as active", with "the same reach as waits".
test("a wait and a review between computers draw their arrows across the stage", async () => {
  const app = await launchApp({
    userDataDir: clusterFixture([2, 2], undefined, (tasks, ids) => {
      // This Mac's first task waits on both of the other computer's tasks.
      tasks.graph.link("sample-1-0", "sample-0-0", "blocks", "host");
      tasks.graph.link("sample-1-1", "sample-0-0", "blocks", "host");
      // The other computer reviews this Mac's second task.
      const worktreeDir = join(scratchDir("fm-cluster-review-"), "review");
      mkdirSync(worktreeDir, { recursive: true });
      seedTask(tasks, {
        id: "review",
        title: "Review the work on computer 0, task 1",
        parentId: "sample-0-1",
        shape: { kind: "review", kind_source: "host:review" },
        status: "idle",
        worktreeDir,
        deviceId: ids[1],
        sessionFile: "placed-review.jsonl",
      });
    }),
    withMockProvider: true,
  });
  try {
    const { page } = app;
    const board = await page.evaluate(() => window.infinitary.tasks.board());
    const byId = new Map(board.tasks.map((task) => [task.id, task]));
    expect(byId.get("sample-0-0")?.blockedBy.sort()).toEqual(
      [byId.get("sample-1-0")?.key, byId.get("sample-1-1")?.key].sort(),
    );
    expect(byId.get("review")?.reviewOf).toBe("sample-0-1");
    await expect(page.locator("[data-computer-cluster]")).toHaveCount(2);
    const other = byId.get("review")?.executionDeviceId;
    if (!other) throw new Error("The review fixture is not on the other computer");
    for (const id of ["sample-1-0", "sample-1-1", "review"])
      await expect(page.locator(`[data-crew-model-name="${id}"]`)).toHaveAttribute(
        "data-crew-computer",
        other,
      );
    await expect
      .poll(() => drawnArrows(page))
      .toEqual(
        [
          "wait:sample-0-0>sample-1-0",
          "wait:sample-0-0>sample-1-1",
          "review:review>sample-0-1",
        ].sort(),
      );
  } finally {
    await app.close();
  }
});

/**
 * Two projects' crew on two computers: this Mac and another, each running
 * one task of the website and one or two of the shop.
 */
function twoProjectFixture(peers?: DeviceGrant[]): string {
  let ids: (string | undefined)[] = [];
  const dir = clusterFixture([0, 0], peers, (_tasks, deviceIds) => {
    ids = deviceIds;
  });
  const db = openDatabase(dir);
  seedProject(db, { id: "repo-web", name: "website", path: join(dir, "website"), addedAt: 1 });
  seedProject(db, { id: "repo-shop", name: "shop", path: join(dir, "shop"), addedAt: 2 });
  const tasks = new TaskService({ db, strict: true });
  for (const [id, repoId, computer] of [
    ["web-home", "repo-web", 0],
    ["shop-home", "repo-shop", 0],
    ["web-studio", "repo-web", 1],
    ["shop-studio", "repo-shop", 1],
  ] as const) {
    const worktreeDir = join(dir, "crew", id);
    mkdirSync(worktreeDir, { recursive: true });
    seedTask(tasks, {
      id,
      title: `Work ${id}`,
      status: "idle",
      repoId,
      worktreeDir,
      deviceId: ids[computer],
      sessionFile: ids[computer] ? `placed-${id}.jsonl` : undefined,
      outcome: "Waiting for the captain.",
    });
  }
  db.close();
  return dir;
}

/** How lit a crewmate is on the stage as painted: its name anchor's opacity. */
function crewLight(page: Page, taskId: string): Promise<number> {
  return page
    .locator(`[data-crew-model-anchor="${taskId}"]`)
    .evaluate((anchor) => Number((anchor as HTMLElement).style.opacity || "1"));
}

// INF-6951, the captain's approved plan: while a crewmate's summary is open
// the stage lights its project on every computer with the project focus's
// light; letting the summary go puts the window's own light back.
test("a crewmate's open summary lights its project's crew on another computer", async () => {
  const app = await launchApp({ userDataDir: twoProjectFixture(), withMockProvider: true });
  try {
    const { page } = app;
    await expect(page.locator("[data-computer-cluster]")).toHaveCount(2);
    // The other computer is out of reach, which draws its crew fainter on
    // its own, so each crewmate is read against its light before the summary.
    const before = new Map<string, number>();
    for (const id of ["web-studio", "shop-studio", "shop-home"]) {
      await expect.poll(() => crewLight(page, id)).toBeGreaterThan(0.05);
      before.set(id, await crewLight(page, id));
    }
    const was = (id: string) => before.get(id) ?? 0;
    const target = page.locator('[data-crew-model-name="web-home"]');
    await focusOn(target);
    await expect(crewSummary(page)).toHaveAttribute("data-crew-summary", "web-home");
    await expect.poll(() => crewLight(page, "shop-studio")).toBeLessThan(was("shop-studio") * 0.4);
    await expect.poll(() => crewLight(page, "shop-home")).toBeLessThan(was("shop-home") * 0.4);
    expect(await crewLight(page, "web-studio")).toBeGreaterThan(was("web-studio") * 0.7);
    await pressKey(target, "Escape");
    await expect(crewSummary(page)).toHaveCount(0);
    await expect
      .poll(() => crewLight(page, "shop-studio"))
      .toBeGreaterThan(was("shop-studio") * 0.7);
  } finally {
    await app.close();
  }
});

// INF-6955, the captain's approved plan: Group crew animation By project
// seats each project's crew together, whichever computer runs them, and
// command search sets it too; a project group's crewmate opens its record by
// keys, and a computer out of reach keeps its own frozen group. INF-14053, the
// captain's approved plan: No grouping seats every crewmate in reach on the
// first mate's one ring, chosen in Settings → Appearance with the arrow keys
// or from command search, as By computer is, while a computer out of reach
// keeps its own group.
test("grouping the crew animation by project or not at all, and back by computer", async () => {
  const peers: DeviceGrant[] = [];
  const app = await launchApp({ userDataDir: twoProjectFixture(peers), withMockProvider: true });
  try {
    const { page } = app;
    const peer = peers[0];
    if (!peer) throw new Error("The fixture paired no work computer");
    const connection = await connectClient({ ...peer, at: `127.0.0.1:${app.connectionPort}` });
    let connected = true;
    try {
      const studio = page.locator(`[data-computer-cluster="${peer.deviceId}"]`);
      await expect(studio).toHaveAttribute("data-computer-reachable", "true");
      const projectGroups = page.locator('[data-computer-cluster^="project:"]');
      await expect(projectGroups).toHaveCount(0);

      await runFromSearch(app.app, page, "crew-grouping.project");
      await expect
        .poll(async () => (await projectGroups.allTextContents()).sort())
        .toEqual(["shop", "website"]);
      await expect(studio).toHaveCount(0);
      const middle = await page.evaluate(() => window.innerWidth / 2);
      const side = async (selector: string) => {
        const box = await page.locator(selector).boundingBox();
        if (!box) throw new Error(`${selector} is not on the stage`);
        return box.x + box.width / 2 < middle ? "left" : "right";
      };
      const website = await side('[data-computer-cluster^="project:"]:has-text("website")');
      const shop = await side('[data-computer-cluster^="project:"]:has-text("shop")');
      expect(website).not.toBe(shop);
      for (const [id, group] of [
        ["web-home", website],
        ["web-studio", website],
        ["shop-home", shop],
        ["shop-studio", shop],
      ] as const)
        await expect
          .poll(() => side(`[data-crew-model-anchor="${id}"]`), { message: id })
          .toBe(group);

      const grouped = page.locator('[data-crew-model-name="web-studio"]');
      await expect(grouped).toHaveAttribute("data-crew-computer", /^project:/);
      await focusOn(grouped);
      await expect(crewSummary(page)).toHaveAttribute("data-crew-summary", "web-studio");
      await pressKey(grouped, "Enter");
      await expect(recordCard(page)).toHaveAttribute("data-task-record", "web-studio");
      await hideRecord(page).click();
      await expect(recordCard(page)).toHaveCount(0);

      // Each of the three commands from search sets its choice.
      await runFromSearch(app.app, page, "crew-grouping.none");
      await expect(page.locator("[data-computer-cluster]")).toHaveCount(0);
      await runFromSearch(app.app, page, "crew-grouping.computer");
      await expect(studio).toHaveAttribute("data-computer-reachable", "true");
      await expect(projectGroups).toHaveCount(0);
      await runFromSearch(app.app, page, "crew-grouping.project");
      await expect
        .poll(async () => (await projectGroups.allTextContents()).sort())
        .toEqual(["shop", "website"]);

      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("tab", { name: "Appearance", exact: true }).click();
      const row = settingRow(page, "crew-grouping");
      const choice = (name: string) => row.getByRole("radio", { name, exact: true });
      await expect(choice("By project")).toBeChecked();
      await pressKey(choice("By project"), "ArrowRight");
      await expect(choice("No grouping")).toBeChecked();
      await page.keyboard.press("Escape");
      await expect(row).toHaveCount(0);
      // One ring draws no clusters and every crewmate on it, none naming a computer. With
      // crew labels off, one ring draws no name buttons, so the orbit's own count says who is on it.
      await expect(page.locator("[data-computer-cluster]")).toHaveCount(0);
      await expect(page.locator("[data-crew-computer]")).toHaveCount(0);
      await expect
        .poll(async () => {
          const label =
            (await page.locator('[data-crew-layer="near"]').getAttribute("aria-label")) ?? "";
          return [...label.matchAll(/\d+/g)].reduce((sum, [n]) => sum + Number(n), 0);
        })
        .toBe(4);

      await connection.close();
      connected = false;
      await expect(studio).toHaveAttribute("data-computer-reachable", "false");
      for (const id of ["web-studio", "shop-studio"])
        await expect(page.locator(`[data-crew-model-name="${id}"]`)).toHaveAttribute(
          "data-crew-computer",
          peer.deviceId,
        );
      for (const id of ["web-home", "shop-home"])
        await expect(page.locator(`[data-crew-model-name="${id}"]`)).toHaveAttribute(
          "data-crew-computer",
          "home",
        );
      await expect(projectGroups).toHaveCount(0);

      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("tab", { name: "Appearance", exact: true }).click();
      await expect(choice("No grouping")).toBeChecked();
      await pressKey(choice("No grouping"), "ArrowRight");
      await expect(choice("By computer")).toBeChecked();
      await page.keyboard.press("Escape");
      await expect(row).toHaveCount(0);
      await expect(projectGroups).toHaveCount(0);
      await expect(page.locator("[data-computer-cluster]")).toHaveCount(2);
      await expect(studio).toHaveAttribute("data-computer-reachable", "false");
    } finally {
      if (connected) await connection.close();
    }
  } finally {
    await app.close();
  }
});
