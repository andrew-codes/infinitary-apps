import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  buildCrewmateSystemPrompt,
  crewmateProcedureFor,
  FIRSTMATE_PERSONA,
} from "../../src/core/pi/piResources";
import { crewRunbookText, Runbooks } from "../../src/core/runbooks/runbooks";
import { openDatabase } from "../../src/core/storage/db";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import { TaskStore } from "../../src/core/storage/taskRecords";
import { RepoRegistry } from "../../src/core/workspace/repoRegistry";
import { COMPLETION_CARD_HEADINGS } from "../../src/shared/cardHeadings";
import { reportSummary } from "../../src/shared/feed";
import { CHECK_WORDS, DEFAULT_WORKSPACE_WORD, MERGE_WORDS } from "../../src/shared/vocabulary";
import { scratchDir } from "../helpers/scratchDirs";
import { waitForFirstmateIdle } from "./crew";
import {
  MOCK_STANDARD_AFTER,
  MOCK_STANDARD_CARD_BODY,
  MOCK_STANDARD_INVENTED_LABEL,
  MOCK_STANDARD_REPORT,
} from "./crewCards";
import { cardBody } from "./frames";
import { type GitHubStub, seedGitHubSignIn, seedRepo, startGitHubStub } from "./githubStub";
import { type LaunchedApp, launchApp } from "./launch";
import {
  SPAWN_PROMPT_MARKER,
  STANDARD_TIER_HOST_BUTTONS_MARKER,
  STANDARD_TIER_PROMPT_MARKER,
} from "./mockProvider";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { reportLine, startedLine, taskKey } from "./rails";
import { readSavedData } from "./savedData";
import {
  MOCK_STANDARD_CARD_TITLE,
  MOCK_STANDARD_HOST_BUTTONS_CARD_TITLE,
  STANDARD_TIER_MISSING_HEADING_MARKER,
  standardTier,
} from "./scenarios/standardTier";
import { asScripted } from "./scriptedView";
import { authoredFirst, factsStrip, shownCard } from "./stack";

/**
 * The report keeps its five evidence headings; the completion card uses the
 * loose four-heading outline. The real emit -> lint -> checks -> frame path
 * accepts it, rejects a missing heading and publishes the correction. The
 * scripted model proves boundary behavior and rendering, not model obedience.
 * Host buttons and facts remain unchanged, for local and direct-pr work.
 */

const REPO_NAME = "meterlab";

let launched: LaunchedApp;
let github: GitHubStub;

test.beforeEach(async () => {
  const userDataDir = scratchDir("infinitary-rigor-standard-");
  const repo = seedRepo(userDataDir);
  github = await startGitHubStub();
  github.servePull({ number: 56, title: "fix: the meter reads on the first paint" });
  github.headOf((branch) =>
    execFileSync("git", ["-C", repo.repoDir, "rev-parse", `refs/heads/${branch}`], {
      encoding: "utf8",
    }).trim(),
  );
  seedGitHubSignIn(userDataDir);
  // The repository's standing rigor (phase 3, migration 36): standard, so
  // the unclassified spawn's high tier does not make the task reviewed and
  // the completion card is the lint's to refuse.
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-meterlab",
    path: repo.repoDir,
    name: REPO_NAME,
    setupKind: "clone",
    origin: "https://github.com/o/meterlab.git",
    runsOn: null,
    delivery: "direct-pr",
    rigor: "standard",
  });
  seedHostedOrigins(db, userDataDir);
  db.close();
  launched = await launchApp({
    withMockProvider: true,
    scenarios: [standardTier],
    userDataDir,
    env: github.env,
  });
});

test.afterEach(async () => {
  await launched.close();
  await github.close();
});

test("a standard-tier crewmate's completion card renders the completion outline in order and its report is one feed line", async () => {
  const { page, mockProvider } = launched;
  const input = promptInput(page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${STANDARD_TIER_PROMPT_MARKER}`);
  await input.press("Enter");

  // The completion card, up through the real crewmate tool and lint. It is
  // the only card, so the stack shows it with no pager to page through.
  await expect(shownCard(page, MOCK_STANDARD_CARD_TITLE)).toBeVisible({ timeout: 30_000 });

  // The completion outline opens the body: no answer line ahead of Why.
  const frame = cardBody(page, MOCK_STANDARD_CARD_TITLE);
  await expect(frame.locator("h3")).toHaveText([...COMPLETION_CARD_HEADINGS]);
  await expect(authoredFirst(frame)).toHaveText(COMPLETION_CARD_HEADINGS[0]);
  for (const heading of COMPLETION_CARD_HEADINGS) {
    await expect(
      frame
        .getByRole("heading", { name: heading, exact: true })
        .locator("xpath=following-sibling::p[1]"),
    ).not.toBeEmpty();
  }
  await expect(
    frame
      .getByRole("heading", { name: COMPLETION_CARD_HEADINGS[3], exact: true })
      .locator("xpath=following-sibling::p[1]"),
  ).toContainText(MOCK_STANDARD_AFTER);
  // The host's facts strip stands above the buttons (ruling D4, the fact
  // strip at v2.7): the body never repeats the project's care, and the
  // strip names a rigor level only when it is not Default (INF-3709's plan,
  // the captain's answer 3).
  const facts = factsStrip(frame);
  await expect(facts.project).toHaveText(DEFAULT_WORKSPACE_WORD);
  await expect(facts.care).toHaveCount(0);
  await expect(page.getByRole("button", { name: MERGE_WORDS.land })).toBeVisible();
  await expect(page.getByRole("button", { name: "Discard" })).toBeVisible();

  // The report is one feed line carrying its summary, never a card of its
  // own. The words are `reportSummary`'s (the unit tests own them); here
  // the line is found by its event and task key.
  const report = reportLine(page, await taskKey(page, STANDARD_TIER_PROMPT_MARKER));
  await expect(report).toBeVisible({ timeout: 30_000 });
  await expect(report).toContainText(reportSummary(MOCK_STANDARD_REPORT));
  await page.screenshot({ path: test.info().outputPath("rigor-standard-activity.png") });
  await waitForFirstmateIdle(page);
  // Still one card: the report did not become a second one.
  await expect(page.locator("[data-card-pager]")).toHaveCount(0);

  // The crewmate was served the prompt that names its tier: the request
  // the real Pi session sent carries the standard-tier paragraph, and the
  // Firstmate's does not. The prompt is the one for the task's own
  // delivery and care, read from its record: this local task's omits the
  // pull-request passages its standard tier does not need.
  const taskView = await page.evaluate(async (title) => {
    const row = (await window.infinitary.tasks.board()).tasks.find((task) => task.title === title);
    if (!row) throw new Error(`No task "${title}"`);
    return {
      id: row.id,
      policies: (await window.infinitary.tasks.detail(row.id)).policies ?? null,
    };
  }, STANDARD_TIER_PROMPT_MARKER);
  const procedure = crewmateProcedureFor(taskView.policies);
  // INF-1177: prove the entire selected prompt, not the legacy unknown-selection
  // fallback. Read actual task, repository and switch facts through their owners.
  const runbookText = readSavedData(launched.userDataDir, (db) => {
    const task = new TaskStore(db).get(taskView.id);
    if (!task) throw new Error("The served task is missing.");
    const repo = task.repoId
      ? new RepoRegistry(db, launched.userDataDir).get(task.repoId)
      : undefined;
    const books = new Runbooks(join(process.cwd(), "resources/runbooks"), new SettingsStore(db));
    return crewRunbookText(
      books.crew({
        kind: task.shape?.kind ?? "unclear",
        place: repo?.kind === "personal" ? "personal" : "project",
        delivery: procedure.delivery,
        care: procedure.rigor,
        backend: "pi",
        ...(task.repoId ? { project: task.repoId } : {}),
      }),
    );
  });
  const prompt = buildCrewmateSystemPrompt(
    "pi",
    undefined,
    undefined,
    procedure,
    undefined,
    undefined,
    undefined,
    runbookText,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    // guides: the app this journey launches serves them, so the prompt names each one in place of its text.
    true,
  );
  const bodies = mockProvider?.requestBodies() ?? [];
  const crewmate = bodies.filter(
    (body) => !body.includes(FIRSTMATE_PERSONA) && body.includes("You are a crewmate"),
  );
  expect(crewmate.length).toBeGreaterThan(0);
  for (const body of crewmate) {
    // The focused prompt test owns the wording; this journey proves the
    // task's guidance reaches the provider whole, not that a model follows it.
    const request = JSON.parse(body) as { messages: { content: unknown }[] };
    const served = request.messages.find(
      (message) =>
        typeof message.content === "string" && message.content.includes("You are a crewmate"),
    )?.content;
    expect(served).toContain(prompt);
    await test.info().attach("served-crewmate-prompt", {
      body: String(served),
      contentType: "text/plain",
    });
  }
});

test("the host attaches completion buttons and facts after the outline", async () => {
  const { page, mockProvider } = launched;
  const title = `${REPO_NAME} ${STANDARD_TIER_HOST_BUTTONS_MARKER}`;
  const input = promptInput(page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
  await input.press("Enter");
  await expect(startedLine(page, await taskKey(page, title))).toBeVisible({ timeout: 30_000 });
  // The repository's standing rigor drove the derivation: standard, on a
  // spawn whose own tier would have read reviewed.
  await expect
    .poll(
      async () => {
        const board = await page.evaluate(() => window.infinitary.tasks.board());
        const row = board.tasks.find((task) => task.title === title);
        return row ? page.evaluate((id) => window.infinitary.tasks.detail(id), row.id) : null;
      },
      { timeout: 30_000 },
    )
    .toMatchObject({ rigor: "standard" });

  // The card publishes with its own outline, not the report's five headings.
  await expect
    .poll(
      () =>
        page.evaluate(async () => (await window.infinitary.cards.list()).map((card) => card.title)),
      { timeout: 30_000 },
    )
    .toEqual([MOCK_STANDARD_HOST_BUTTONS_CARD_TITLE]);
  await expect(shownCard(page, MOCK_STANDARD_HOST_BUTTONS_CARD_TITLE)).toBeVisible();
  const frame = cardBody(page, MOCK_STANDARD_HOST_BUTTONS_CARD_TITLE);
  await expect(frame.locator("h3")).toHaveText([...COMPLETION_CARD_HEADINGS]);
  await expect(authoredFirst(frame)).toHaveText(COMPLETION_CARD_HEADINGS[0]);
  await expect(frame.locator("figure svg")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("completion-outline-after.png") });

  // The buttons are the HOST's, from the task's posture: the direct-pr
  // repository makes the merge "Merge the pull request", the discard sits beside it, and
  // the label the crewmate invented for its one declared action is gone.
  await expect(page.getByRole("button", { name: MERGE_WORDS["merge-pr"] })).toBeVisible();
  await expect(page.getByRole("button", { name: "Discard" })).toBeVisible();
  await expect(page.getByRole("button", { name: MOCK_STANDARD_INVENTED_LABEL })).toHaveCount(0);

  const facts = factsStrip(frame);
  await expect(facts.project).toHaveText(REPO_NAME);
  await expect(facts.checks).toHaveText(CHECK_WORDS.green);
  await expect(facts.care).toHaveCount(0);
  await facts.strip.screenshot({ path: test.info().outputPath("completion-outline-facts.png") });

  expect((mockProvider?.requestBodies() ?? []).some((body) => body.includes("Card refused"))).toBe(
    false,
  );
  const report = reportLine(page, await taskKey(page, title));
  await expect(report).toBeVisible({ timeout: 30_000 });
  await expect(report).toContainText(reportSummary(MOCK_STANDARD_REPORT));
});

test("a missing completion heading is refused and the corrected outline publishes", async () => {
  const { page, mockProvider } = launched;
  const title = `${SPAWN_PROMPT_MARKER} ${STANDARD_TIER_MISSING_HEADING_MARKER}`;
  const input = promptInput(page);
  await input.fill(title);
  await input.press("Enter");
  await expect(shownCard(page, MOCK_STANDARD_CARD_TITLE)).toBeVisible({ timeout: 30_000 });
  const frame = cardBody(page, MOCK_STANDARD_CARD_TITLE);
  await expect(frame.locator("h3")).toHaveText([...COMPLETION_CARD_HEADINGS]);
  await expect(authoredFirst(frame)).toHaveText(COMPLETION_CARD_HEADINGS[0]);
  const cards = await page.evaluate(() => window.infinitary.cards.list());
  expect(cards).toHaveLength(1);
  expect(cards[0]?.body).toContain(MOCK_STANDARD_CARD_BODY);
  const refused = (mockProvider?.requestBodies() ?? []).filter((body) =>
    body.includes("Card refused"),
  );
  expect(refused.length).toBeGreaterThan(0);
  const request = JSON.parse(asScripted(refused[0] ?? "{}"));
  const refusal = request.messages
    .flatMap((message: { content: unknown }) =>
      typeof message.content === "string" ? [message.content] : [],
    )
    .find((text: string) => text.includes("Card refused"));
  expect(refusal).toBeTruthy();
  writeFileSync(
    test.info().outputPath("completion-outline-boundary.json"),
    JSON.stringify(
      {
        refusal,
        published: { title: cards[0]?.title, body: cards[0]?.body },
      },
      null,
      2,
    ),
  );
  await page.screenshot({ path: test.info().outputPath("completion-outline-corrected.png") });
});
