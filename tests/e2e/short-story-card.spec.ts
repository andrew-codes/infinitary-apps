import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { FIRSTMATE_PERSONA } from "../../src/core/pi/piResources";
import { openDatabase } from "../../src/core/storage/db";
import { scratchDir } from "../helpers/scratchDirs";
import { baseEnv } from "../helpers/standInGh";
import { cardBody } from "./frames";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { regionShot } from "./pictures";
import { seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { providerMessages } from "./providerRequest";
import { reportLine } from "./rails";
import { mergeShellTurn } from "./scenarios/mergeShell";
import {
  CAREFUL_SHORT_STORY_MARKER,
  FULL_STORY_MARKER,
  FULL_STORY_TITLE,
  SHORT_STORY_MARKER,
  SHORT_STORY_OPEN,
  SHORT_STORY_TITLE,
  shortStoryCard,
} from "./scenarios/shortStoryCard";
import { showCard, shownCard, stageAtRest } from "./stack";

/**
 * INF-15990's approved plan, "One story, one report": a builder ends a change with one command
 * holding six short fields, the app reads the versions itself and draws the same merge card, and
 * what the builder leaves open goes in that one report for the first mate to file. A change the
 * captain called careful keeps the full story (docs/forge.md, "The short story").
 *
 * Its data is a disposable local project and the scripted crewmate in scenarios/shortStoryCard.ts.
 */

let launched: LaunchedApp | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

async function start(): Promise<LaunchedApp> {
  const userDataDir = scratchDir("infinitary-short-story-");
  const dir = join(userDataDir, "meterlab");
  const git = (...args: string[]) =>
    execFileSync("git", args, { env: baseEnv(userDataDir), stdio: "pipe" });
  git("init", "--initial-branch=main", dir);
  git("-C", dir, "config", "user.name", "Test");
  git("-C", dir, "config", "user.email", "test@localhost");
  git("-C", dir, "commit", "--allow-empty", "-m", "chore: seed the meter");
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-meterlab",
    path: dir,
    name: "meterlab",
    setupKind: "init",
    origin: null,
    runsOn: null,
    delivery: "local-only",
    autonomy: false,
    rigor: "quick",
    addedAt: 1,
  });
  db.close();
  launched = await launchApp({
    withMockProvider: true,
    scenarios: [shortStoryCard],
    userDataDir,
  });
  await resizeWindow(launched.app, launched.page, { width: 1280, height: 1400 });
  return launched;
}

async function commission(page: Page, marker: string): Promise<void> {
  const input = promptInput(page);
  await input.fill(`${SPAWN_PROMPT_MARKER} meterlab ${marker}`);
  await input.press("Enter");
}

/** What each shell command of the crewmate answered, in the order it ran them. */
function answers(app: LaunchedApp, marker: string): string[] {
  const bodies = app.mockProvider?.requestBodies() ?? [];
  const last = bodies.filter((b) => b.includes(marker) && !b.includes(FIRSTMATE_PERSONA)).at(-1);
  if (!last) return [];
  const { results, pending } = mergeShellTurn(last, marker);
  return pending ? [] : results;
}

const taskKey = (page: Page, marker: string) =>
  page.evaluate(
    async (words) =>
      (await window.infinitary.tasks.board()).tasks.find((task) => task.title.includes(words))
        ?.key ?? null,
    marker,
  );

/** What a person decides on: the headings, the risk chart and the choices under the card. */
async function decidedOn(page: Page, title: string) {
  await showCard(page, title);
  await stageAtRest(page);
  const card = shownCard(page, title);
  return {
    headings: await cardBody(page, title).locator("h3").allTextContents(),
    risks: await card
      .locator("[data-risk-dot]")
      .evaluateAll((dots) => dots.map((dot) => dot.getAttribute("data-risk-level"))),
    choices: await card.locator("[data-card-actions] button").allTextContents(),
  };
}

test("the served command shows the merge card a full story shows, and is the one report", async () => {
  test.setTimeout(4 * 60_000);
  const app = await start();
  const { page } = app;
  await commission(page, SHORT_STORY_MARKER);
  await expect(shownCard(page, SHORT_STORY_TITLE)).toBeVisible({ timeout: 90_000 });
  await expect.poll(() => answers(app, SHORT_STORY_MARKER).length, { timeout: 60_000 }).toBe(4);

  // A dimension left out is refused by name; the next call's story is still the first revision.
  const [, refused, shown, again] = answers(app, SHORT_STORY_MARKER);
  expect(refused).toContain("deps");
  expect(refused).not.toContain("Showed the merge card");
  expect(shown).toContain("Showed the merge card from story revision 1");
  expect(shown).toContain("Story revision 1 is your report");
  expect(again).toContain("Story revision 1 is your report");

  const key = (await taskKey(page, SHORT_STORY_MARKER)) as string;
  await expect(reportLine(page, key)).toHaveCount(1);
  const wakes = () =>
    (app.mockProvider?.requestBodies() ?? []).filter(
      (body) =>
        body.includes(FIRSTMATE_PERSONA) &&
        providerMessages(body).at(-1)?.text.includes(SHORT_STORY_OPEN),
    );
  await expect.poll(() => wakes().length, { timeout: 60_000 }).toBeGreaterThan(0);

  await commission(page, FULL_STORY_MARKER);
  await expect
    .poll(() => answers(app, FULL_STORY_MARKER).at(-1) ?? "", { timeout: 90_000 })
    .toContain("Showed the merge card from story revision 1");

  const short = await decidedOn(page, SHORT_STORY_TITLE);
  const evidence =
    test.info().repeatEachIndex === 0 ? process.env.INFINITARY_TASK_EVIDENCE_DIR : undefined;
  if (evidence)
    await regionShot(shownCard(page, SHORT_STORY_TITLE), join(evidence, "short-story-card.png"));
  await expect(cardBody(page, SHORT_STORY_TITLE).locator("body")).toContainText(SHORT_STORY_OPEN);
  const full = await decidedOn(page, FULL_STORY_TITLE);
  if (evidence)
    await regionShot(shownCard(page, FULL_STORY_TITLE), join(evidence, "full-story-card.png"));
  expect(short.headings).toEqual(["Why", "What changed", "Before and after", "Checked"]);
  expect(short.risks).toEqual(["low", "medium", "low", "low", "low", "low", "low"]);
  expect(short.choices.length).toBeGreaterThan(0);
  expect(short).toEqual(full);
});

test("careful work is told to pass the full story, and nothing is saved", async () => {
  test.setTimeout(3 * 60_000);
  const app = await start();
  await commission(app.page, CAREFUL_SHORT_STORY_MARKER);
  await expect
    .poll(() => answers(app, CAREFUL_SHORT_STORY_MARKER).at(-1) ?? "", { timeout: 90_000 })
    .toContain("This task is Careful, so its story keeps the full form");
  expect(answers(app, CAREFUL_SHORT_STORY_MARKER).at(-1)).not.toContain("story revision");
  await expect(shownCard(app.page, SHORT_STORY_TITLE)).toHaveCount(0);
});
