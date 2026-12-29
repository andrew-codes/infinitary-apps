import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { SETTLE_FACTS_OPEN } from "../../src/shared/cards";
import { checkQueuedWords } from "../../src/shared/checkSnapshot";
import { scratchDir } from "../helpers/scratchDirs";
import { seedDelivery } from "../helpers/taskDelivery";
import { cardBody } from "./frames";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { regionShot } from "./pictures";
import { factsStrip, showCard } from "./stack";

// The approved plan for a CI that takes few runs at once: a change whose checks wait in its CI's
// own queue reads as waiting there on its merge card, with how long, never as running.
// biome-ignore lint/correctness/noEmptyPattern: Playwright requires the fixture argument before testInfo.
test("a merge card whose checks wait in its CI's queue says so in its Checks state", async ({}, testInfo) => {
  const home = scratchDir("infinitary-ci-queue-");
  const db = openDatabase(home);
  const tasks = new TaskService({ db });
  const worktreeDir = join(home, "worktree");
  mkdirSync(worktreeDir);
  seedTask(tasks, { id: "ci-queue", title: "Fix the meter", status: "completed", worktreeDir });
  const headSha = "a".repeat(40);
  const now = Date.now();
  seedDelivery(tasks, "ci-queue", {
    mode: "direct-pr",
    prNumber: 58,
    prUrl: "https://github.com/octo/meterlab/pull/58",
    headSha,
    ci: "pending",
    ciAt: now,
    checks: {
      headSha,
      prNumber: 58,
      // As GitHub reads a run its concurrency group holds behind another run.
      items: [
        { name: "unit-tests", state: "pending", queued: true, queuedAt: now - 40 * 60_000 },
        { name: "typecheck", state: "pending", queued: true, queuedAt: now - 40 * 60_000 },
      ],
      complete: true,
      absenceDeclared: false,
    },
  });
  new CardStore(db).upsert({
    id: "card-queue",
    taskId: "ci-queue",
    author: "crewmate",
    meta: "crewmate",
    priority: 30,
    title: "The meter fix is ready",
    body: `<h2>Why</h2><p>The meter read the wrong unit.</p>${SETTLE_FACTS_OPEN}</div>`,
    status: "ready",
    createdAt: now,
    actions: [
      { id: "merge", label: "Merge", default: true, effect: { kind: "merge", after: "close" } },
    ],
  });
  db.close();
  const launched = await launchApp({ userDataDir: home, withMockProvider: true });
  try {
    await resizeWindow(launched.app, launched.page, { width: 1280, height: 900 });
    await showCard(launched.page, "The meter fix is ready");
    const facts = factsStrip(cardBody(launched.page, "The meter fix is ready"));
    // Read 40 minutes after the runs were created, or 41 once the launch crossed a minute.
    await expect(facts.cell("checks")).toContainText(
      new RegExp(`${checkQueuedWords().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} for 4[01]m`),
    );
    await expect(facts.cell("checks")).not.toContainText("running");
    const evidence = process.env.INFINITARY_TASK_EVIDENCE_DIR;
    await regionShot(
      facts.strip,
      evidence ? join(evidence, "merge-card-queued-after.png") : testInfo.outputPath("queued.png"),
    );
  } finally {
    await launched.close();
  }
});
