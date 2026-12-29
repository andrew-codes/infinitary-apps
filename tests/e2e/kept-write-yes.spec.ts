import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import type { ApprovalMode } from "@shared/approvalMode";
import { KnowledgeService } from "../../src/core/knowledge/knowledgeService";
import {
  notStandingWords,
  passedNothingWords,
  sentOnYesLine,
} from "../../src/core/orchestrator/keptWriteYes";
import { FIRSTMATE_PERSONA } from "../../src/core/pi/piResources";
import { openDatabase } from "../../src/core/storage/db";
import { TaskStore } from "../../src/core/storage/taskRecords";
import { MODE_WORDS } from "../../src/core/yeses/outsideYeses";
import * as m from "../../src/shared/i18n/messages.generated";
import { cardReaderWritesTitle, cardStandingYes } from "../../src/shared/i18n/messages.generated";
import { INTEGRATION_APPROVAL_WORDS, INTEGRATION_ASK_WORDS } from "../../src/shared/integrations";
import type { WriteAsk } from "../../src/shared/writeAsk";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { type GitHubStub, STUB_OPEN_ISSUE, seedGitHubSignIn, startGitHubStub } from "./githubStub";
import { answerDecisionsWithJev, type JevStandIn, startJevStandIn } from "./jevStandIn";
import { browser } from "./knowledgeBrowser";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { heroShot, regionShot } from "./pictures";
import { seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { openRecord, recordFrame, showRecordTab } from "./rails";
import { readSavedData } from "./savedData";
import {
  ELSEWHERE_OUTCOME,
  ELSEWHERE_REASON,
  elsewhereCrew,
  INTAKE_DIRECTION,
  KEPT_REPLY,
  KEPT_REPLY_CARD_TITLE,
  KEPT_REPLY_OUTCOME,
  KEPT_REPLY_REASON,
  KEPT_REPLY_WRITE,
  keptWriteCrew,
  keptWriteFirstmate,
  NEXT_REPLY,
  SEND_AS_READER,
  SEND_ELSEWHERE,
  SEND_ON_CLICK,
  SEND_ON_DIRECTION,
  SEND_ON_STANDING,
  SEND_ON_UNHEARD,
  SEND_TO_STAND,
  STAND_REPLY,
  STANDING_DIRECTION,
  STANDING_WITHOUT_WRITE_REFUSAL,
} from "./scenarios/keptWriteYes";
import { settingsSection } from "./settings";
import { showCard, shownCard } from "./stack";
import { pressKey, runFromSearch } from "./windowKeys";

/**
 * A kept write passed by a yes that still stands (INF-6987's approved plan,
 * piece A1; docs/forge.md, "A write that asks").
 *
 * - Promised result: a side-effect task's reply on its own project, which
 *   the app keeps for the captain's click, goes to GitHub once with no card
 *   when its crewmate names a project direction heard from the captain, and
 *   the task's Activity quotes the words it rested on; a reply that names no
 *   yes asks on the app's approval card for the GitHub sign-in (the one
 *   consent model's part 3) and sends nothing until the captain's click,
 *   which sends it once; one
 *   that names a direction never heard from the captain is refused with
 *   nothing kept or sent; and an unsafe data reader's reply that names the
 *   heard direction waits on the reader's approval card, sending nothing.
 *   After the captain's one-time click sends a reply and makes nothing
 *   standing, the next reply's approval card offers Yes, and make it
 *   standing (INF-7712's approved plan, part 3), from the words the
 *   crewmate's write offered, which a card sending no kept write cannot
 *   carry; that click sends it once, the first mate hears the send's
 *   answer and the card's words for meterlab and keeps them as meterlab's
 *   direction heard from that card, and the next reply that names it goes
 *   with no card.
 * - Data: meterlab on GitHub over a bare repository here, the GitHub stand-in
 *   signed in with its one open issue, and for the first journey the
 *   captain's intake direction for meterlab, heard in their own words, or
 *   saved on the first mate's own judgment.
 * - Completion signal: GitHub's requests and the issue's comments, the
 *   task's kept ask, its Activity and its outcome.
 * - Not proven here: whether a real model judges that a reply plainly
 *   follows the direction's words; the first mate and crew are scripted.
 * - Shared resources: none; the app, its folder and the stand-in are this
 *   test's own.
 */

const git = (...args: string[]) => execFileSync("git", args, { stdio: "pipe" }).toString().trim();
const REPLY_CALL = `${KEPT_REPLY_WRITE.method} ${KEPT_REPLY_WRITE.path}`;
const METERLAB = { id: "repo-meterlab", name: "meterlab" };

let launched: LaunchedApp | undefined;
let github: GitHubStub | undefined;
let jev: JevStandIn | undefined;
test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  await github?.close();
  github = undefined;
  await jev?.close();
  jev = undefined;
});

/**
 * A fresh folder holding meterlab on GitHub, and the intake direction when
 * asked: heard in the captain's own words, or saved on the first mate's own
 * judgment with no heard mark.
 */
function arrange(prefix: string, direction?: "heard" | "unheard"): string {
  const userDataDir = scratchDir(prefix);
  const origin = "https://github.com/octo/meterlab.git";
  const bare = join(userDataDir, "github-meterlab.git");
  git("init", "--bare", "--initial-branch=main", bare);
  const meterlab = join(userDataDir, "meterlab");
  git("init", "--initial-branch=main", meterlab);
  git("-C", meterlab, "config", "user.name", "Test");
  git("-C", meterlab, "config", "user.email", "test@localhost");
  git("-C", meterlab, "commit", "--allow-empty", "-m", "init");
  git("-C", meterlab, "remote", "add", "origin", origin);
  git("-C", meterlab, "config", `url.${bare}.insteadOf`, origin);
  git("-C", meterlab, "push", "origin", "HEAD:refs/heads/main");
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: METERLAB.id,
    path: meterlab,
    name: METERLAB.name,
    setupKind: "clone",
    origin,
    runsOn: null,
    delivery: "direct-pr",
    rigor: "quick",
    addedAt: 1,
  });
  db.close();
  if (direction) {
    const project = { ...METERLAB, path: meterlab };
    const knowledge = new KnowledgeService({
      dir: join(userDataDir, "knowledge"),
      projects: { list: () => [project], get: (id) => (id === project.id ? project : undefined) },
    });
    try {
      knowledge.directions.change({
        op: "add",
        id: INTAKE_DIRECTION.id,
        scope: METERLAB.id,
        text: INTAKE_DIRECTION.text,
        ...(direction === "heard"
          ? { reason: "The captain said it in their own words.", heard: { from: "turn" } }
          : { reason: "The first mate saved it on its own judgment." }),
      });
    } finally {
      knowledge.close();
    }
  }
  seedGitHubSignIn(userDataDir);
  return userDataDir;
}

async function launch(userDataDir: string, env: Record<string, string> = {}): Promise<LaunchedApp> {
  github = await startGitHubStub();
  github.setProjects([
    { fullName: "octo/meterlab", private: true, updatedAt: "2026-09-22T10:00:00Z" },
    { fullName: "octo/website", updatedAt: "2026-09-01T10:00:00Z" },
  ]);
  launched = await launchApp({
    withMockProvider: true,
    scenarios: [keptWriteFirstmate, keptWriteCrew, elsewhereCrew],
    userDataDir,
    env: { ...github.env, ...env },
  });
  await resizeWindow(launched.app, launched.page, { width: 1100, height: 860 });
  return launched;
}

async function send(page: Page, text: string) {
  const input = promptInput(page);
  await input.click();
  await input.fill(text);
  await input.press("Enter");
}

async function rowTitled(page: Page, title: string): Promise<{ id: string; key: string }> {
  let row = { id: "", key: "" };
  await expect
    .poll(
      async () => {
        const board = await page.evaluate(() => window.infinitary.tasks.board());
        const found = board.tasks.find((one) => one.title === title);
        row = { id: found?.id ?? "", key: found?.key ?? "" };
        return row.id;
      },
      { timeout: 45_000 },
    )
    .not.toBe("");
  return row;
}

const keptAsks = (userDataDir: string, id: string) =>
  readSavedData(
    userDataDir,
    (db) => (new TaskStore(db).get(id)?.delivery?.writeAsks ?? []) as WriteAsk[],
  );

/** The call a kept ask holds: a forge ask's own fields, or the integration ask's input. */
const askedCall = (ask: WriteAsk | undefined) =>
  ask?.kind === "integration"
    ? (JSON.parse(ask.input) as { method: string; path: string; body?: string })
    : ask && "path" in ask
      ? { method: ask.method, path: ask.path }
      : undefined;

/** The app's approval card for a write to GitHub, shown. */
const APPROVAL_TITLE = INTEGRATION_ASK_WORDS.changeTitle("GitHub");
async function approvalCard(page: Page) {
  await expect
    .poll(
      async () =>
        (await page.evaluate(() => window.infinitary.cards.list())).some(
          (one) => one.title === APPROVAL_TITLE,
        ),
      { timeout: 60_000 },
    )
    .toBe(true);
  await showCard(page, APPROVAL_TITLE);
  return shownCard(page, APPROVAL_TITLE);
}

/** The captain's ask in their own words: a project direction lets plain replies go (INF-6987, A1). */
test("a side-effect task's reply that names a heard direction goes to GitHub once, with no card, and its Activity quotes the direction", async () => {
  test.setTimeout(3 * 60_000);
  const userDataDir = arrange("infinitary-kept-write-yes-", "heard");
  const { page } = await launch(userDataDir);

  await send(page, SEND_ON_DIRECTION.ask);
  const row = await rowTitled(page, SEND_ON_DIRECTION.title);
  const detail = () => page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), row.id);
  await expect
    .poll(() => github?.commentsOn(STUB_OPEN_ISSUE), { timeout: 60_000 })
    .toEqual([KEPT_REPLY]);
  await expect
    .poll(async () => (await detail())?.outcome ?? "", { timeout: 45_000 })
    .toContain(
      `${KEPT_REPLY_OUTCOME}Sent once on d:${INTAKE_DIRECTION.id}, which still stands, with no card`,
    );
  expect(github?.requests().filter((entry) => entry === REPLY_CALL)).toEqual([REPLY_CALL]);
  const cards = await page.evaluate(() => window.infinitary.cards.list());
  expect(cards.map((card) => card.title)).not.toContain(KEPT_REPLY_CARD_TITLE);
  expect(keptAsks(userDataDir, row.id)).toMatchObject([
    {
      method: KEPT_REPLY_WRITE.method,
      path: KEPT_REPLY_WRITE.path,
      yes: `d:${INTAKE_DIRECTION.id}`,
      outcome: { kind: "answered", status: 201 },
    },
  ]);

  await openRecord(page, row.key, row.id);
  await showRecordTab(page, "activity");
  const { text: line } = sentOnYesLine(
    {
      ok: true,
      call: REPLY_CALL,
      place: "GitHub",
      outcome: { kind: "answered", status: 201, requestId: null },
    },
    INTAKE_DIRECTION.text,
  );
  // The line is the crewmate's turn's, so it folds under that turn's report.
  const report = recordFrame(page)
    .locator('[data-record-event="report"]')
    .filter({ hasText: line });
  await expect(report).toHaveCount(1, { timeout: 15_000 });
  await pressKey(report.locator(":scope > summary"), "Enter");
  await expect(report.locator("[data-record-folded]").filter({ hasText: line })).toBeVisible();

  const evidence = process.env.INFINITARY_TASK_EVIDENCE_DIR;
  if (evidence) {
    await page.screenshot({ path: join(evidence, "kept-write-sent-on-direction.png") });
    writeFileSync(
      join(evidence, "kept-write-sent-on-direction.txt"),
      `Outcome:\n${(await detail())?.outcome ?? ""}\n\nRequests:\n${github?.requests().join("\n")}\n\nComments:\n${github?.commentsOn(STUB_OPEN_ISSUE).join("\n")}\n`,
    );
  }
});

/** The soft hold's other way: the captain's click on the ask's card (INF-6987, A1). */
test("a side-effect task's reply that names no yes waits on the app's approval card for the captain's click, which sends it once", async () => {
  test.setTimeout(3 * 60_000);
  const userDataDir = arrange("infinitary-kept-write-click-");
  const { page } = await launch(userDataDir);

  await send(page, SEND_ON_CLICK.ask);
  const row = await rowTitled(page, SEND_ON_CLICK.title);
  const detail = () => page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), row.id);
  const card = await approvalCard(page);
  await expect(cardBody(page, APPROVAL_TITLE).locator("body")).toContainText(KEPT_REPLY_REASON);
  expect(github?.requests()).not.toContain(REPLY_CALL);
  expect(github?.commentsOn(STUB_OPEN_ISSUE)).toEqual([]);
  const [kept] = keptAsks(userDataDir, row.id);
  expect(kept).toMatchObject({ kind: "integration", action: "write" });
  expect(askedCall(kept)).toMatchObject({
    method: KEPT_REPLY_WRITE.method,
    path: KEPT_REPLY_WRITE.path,
  });
  expect(kept?.sentAt).toBeUndefined();
  const cards = await page.evaluate(() => window.infinitary.cards.list());
  expect(cards.map((one) => one.title)).not.toContain(KEPT_REPLY_CARD_TITLE);

  const evidence = process.env.INFINITARY_TASK_EVIDENCE_DIR;
  if (evidence) await page.screenshot({ path: join(evidence, "kept-write-card.png") });
  await pressKey(
    card.getByRole("button", { name: INTEGRATION_APPROVAL_WORDS.once, exact: true }),
    "Enter",
  );
  await expect
    .poll(() => github?.commentsOn(STUB_OPEN_ISSUE), { timeout: 20_000 })
    .toEqual([KEPT_REPLY]);
  await expect
    .poll(async () => (await detail())?.outcome ?? "", { timeout: 45_000 })
    .toContain(KEPT_REPLY_OUTCOME);
  expect(github?.requests().filter((entry) => entry === REPLY_CALL)).toEqual([REPLY_CALL]);
});

/**
 * The crew's mode inside the one consent check (INF-8232's plan, part 6; the
 * captain's pick: "the mode works inside the one check; one card per
 * write"): under Ask first no yes in words lets a write go, so the reply that
 * names the heard direction asks once on the app's approval card; under
 * Automatic review the reviewer reads it before the direction lets it go,
 * once, and its block asks the captain.
 */
async function sendUnderMode(mode: ApprovalMode, env: Record<string, string> = {}) {
  const userDataDir = arrange(`infinitary-kept-write-${mode}-`, "heard");
  const { page } = await launch(userDataDir, env);
  if (env.INFINITARY_JEV_URL) await answerDecisionsWithJev(page);
  await page.evaluate((picked) => window.infinitary.settings.setCrewActions(picked), mode);
  await send(page, SEND_ON_DIRECTION.ask);
  const row = await rowTitled(page, SEND_ON_DIRECTION.title);
  const detail = () => page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), row.id);
  return { page, detail };
}

test("under Ask first a side-effect task's reply that names a heard direction asks once on the app's approval card, and Only this time sends it once", async () => {
  test.setTimeout(4 * 60_000);
  const { page, detail } = await sendUnderMode("ask");
  const card = await approvalCard(page);
  await expect
    .poll(async () => (await detail())?.outcome ?? "", { timeout: 45_000 })
    .toContain(MODE_WORDS.passedNothing(SEND_ON_DIRECTION.allowance, { once: true }));
  expect(github?.requests()).not.toContain(REPLY_CALL);
  const body = cardBody(page, APPROVAL_TITLE);
  await expect(body.locator("[data-inf-ask-first]")).toHaveText(INTEGRATION_ASK_WORDS.askFirst);
  await expect(card.getByRole("button", { name: INTEGRATION_APPROVAL_WORDS.task })).toHaveCount(0);

  await pressKey(
    card.getByRole("button", { name: INTEGRATION_APPROVAL_WORDS.once, exact: true }),
    "Enter",
  );
  await expect
    .poll(() => github?.commentsOn(STUB_OPEN_ISSUE), { timeout: 30_000 })
    .toEqual([KEPT_REPLY]);
  expect(github?.requests().filter((entry) => entry === REPLY_CALL)).toEqual([REPLY_CALL]);
});

test("under Automatic review the reviewer reads a side-effect task's reply that names a heard direction once, and its block asks on the app's approval card", async () => {
  test.setTimeout(4 * 60_000);
  jev = await startJevStandIn((id) => (id === "review" ? "block-data" : undefined));
  const { page, detail } = await sendUnderMode("auto", { INFINITARY_JEV_URL: jev.url });
  const card = await approvalCard(page);
  await expect
    .poll(async () => (await detail())?.outcome ?? "", { timeout: 45_000 })
    .toContain(MODE_WORDS.passedNothing(SEND_ON_DIRECTION.allowance, { review: "block-data" }));
  expect(github?.requests()).not.toContain(REPLY_CALL);
  expect(github?.commentsOn(STUB_OPEN_ISSUE)).toEqual([]);
  // The reviewer read the github_write itself, once: the approval card's
  // write carries its answer and asks it no second time.
  const reviewed = (jev?.asked ?? []).flatMap((one) =>
    one.id === "review" ? [String(one.state.action_input ?? "")] : [],
  );
  expect(reviewed).toHaveLength(1);
  expect(JSON.parse(reviewed[0] ?? "{}")).toMatchObject({
    method: KEPT_REPLY_WRITE.method,
    path: KEPT_REPLY_WRITE.path,
    allowance: SEND_ON_DIRECTION.allowance,
  });
  await expect(
    card.getByRole("button", { name: INTEGRATION_APPROVAL_WORDS.task, exact: true }),
  ).toHaveCount(1);
  await expect(cardBody(page, APPROVAL_TITLE).locator("[data-inf-ask-first]")).toHaveCount(0);
});

/** An unheard direction is no yes (INF-6987, A1 tests; piece P: a direction saved on the first mate's own judgment). */
test("a side-effect task's reply that names a direction never heard from the captain is refused, with nothing kept or sent", async () => {
  test.setTimeout(3 * 60_000);
  const userDataDir = arrange("infinitary-kept-write-unheard-", "unheard");
  const { page } = await launch(userDataDir);

  await send(page, SEND_ON_UNHEARD.ask);
  const row = await rowTitled(page, SEND_ON_UNHEARD.title);
  const detail = () => page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), row.id);
  await expect
    .poll(async () => (await detail())?.outcome ?? "", { timeout: 60_000 })
    .toContain(`${KEPT_REPLY_OUTCOME}${notStandingWords(SEND_ON_UNHEARD.allowance)}`);
  expect(github?.requests()).not.toContain(REPLY_CALL);
  expect(github?.commentsOn(STUB_OPEN_ISSUE)).toEqual([]);
  expect(keptAsks(userDataDir, row.id)).toEqual([]);
  const cards = await page.evaluate(() => window.infinitary.cards.list());
  expect(cards.map((card) => card.title)).not.toContain(KEPT_REPLY_CARD_TITLE);
});

/** The captain's pick on INF-6987's reader question: route A, a reader's writes keep the click. */
test("an unsafe data reader's reply that names a heard direction waits on the reader's approval card and sends nothing", async () => {
  test.setTimeout(3 * 60_000);
  const userDataDir = arrange("infinitary-kept-write-reader-", "heard");
  const { page } = await launch(userDataDir);

  await send(page, SEND_AS_READER.ask);
  const row = await rowTitled(page, SEND_AS_READER.title);
  const detail = () => page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), row.id);
  await expect
    .poll(async () => (await detail())?.outcome ?? "", { timeout: 60_000 })
    .toContain(passedNothingWords(SEND_AS_READER.allowance));
  const title = cardReaderWritesTitle({ place: "GitHub" });
  await expect
    .poll(
      async () =>
        (await page.evaluate(() => window.infinitary.cards.list())).some(
          (one) => one.title === title,
        ),
      { timeout: 45_000 },
    )
    .toBe(true);
  await showCard(page, title);
  const rows = cardBody(page, title).locator("[data-inf-ask-row]");
  await expect(rows).toHaveCount(1, { timeout: 45_000 });
  await expect(rows.nth(0)).toContainText(REPLY_CALL);
  expect(github?.requests()).not.toContain(REPLY_CALL);
  expect(github?.commentsOn(STUB_OPEN_ISSUE)).toEqual([]);
  const [kept] = keptAsks(userDataDir, row.id);
  expect(kept).toMatchObject({ method: KEPT_REPLY_WRITE.method, path: KEPT_REPLY_WRITE.path });
  expect(kept).not.toHaveProperty("yes");
  expect(kept?.sentAt).toBeUndefined();

  const evidence = process.env.INFINITARY_TASK_EVIDENCE_DIR;
  if (evidence) await page.screenshot({ path: join(evidence, "kept-write-reader-card.png") });
});

/** INF-7712's approved plan, part 3: the yes on a reply's card could have been made standing. */
test("after the captain's click sends one reply, the next reply's approval card's Yes, and make it standing sends it once, keeps the card's words as meterlab's heard direction, and the reply after goes with no card", async () => {
  test.setTimeout(5 * 60_000);
  const userDataDir = arrange("infinitary-kept-write-standing-");
  const { page } = await launch(userDataDir);
  const direction = async () => {
    const read = await page.evaluate(
      (id) => window.infinitary.plugins.read("knowledge.direction", { id }),
      STANDING_DIRECTION.id,
    );
    return read.state === "ready" ? read.direction : undefined;
  };
  const firstmateHeard = (words: string) =>
    (launched?.mockProvider?.requestBodies() ?? []).some(
      (raw) => raw.includes(FIRSTMATE_PERSONA) && raw.includes(words),
    );

  // The captain's one-time click sends the first reply and makes nothing standing.
  await send(page, SEND_ON_CLICK.ask);
  const first = await rowTitled(page, SEND_ON_CLICK.title);
  const firstCard = await approvalCard(page);
  await expect(page.getByRole("button", { name: cardStandingYes(), exact: true })).toHaveCount(0);
  await pressKey(
    firstCard.getByRole("button", { name: INTEGRATION_APPROVAL_WORDS.once, exact: true }),
    "Enter",
  );
  await expect
    .poll(() => keptAsks(userDataDir, first.id), { timeout: 20_000 })
    .toMatchObject([{ outcome: { kind: "ran" } }]);
  await expect
    .poll(
      async () =>
        (await page.evaluate(() => window.infinitary.cards.list())).some(
          (one) => one.title === APPROVAL_TITLE,
        ),
      { timeout: 20_000 },
    )
    .toBe(false);
  expect(github?.commentsOn(STUB_OPEN_ISSUE)).toEqual([KEPT_REPLY]);
  expect(firstmateHeard("asked to make that yes standing")).toBe(false);
  expect(await direction()).toBeUndefined();

  // The next reply's crewmate offers the standing yes; a card that sends no
  // kept write cannot carry one.
  await send(page, SEND_TO_STAND.ask);
  const row = await rowTitled(page, SEND_TO_STAND.title);
  await approvalCard(page);
  const strip = cardBody(page, APPROVAL_TITLE).locator('[data-inf-call="standing"]');
  await expect(strip).toContainText(STANDING_DIRECTION.text, { timeout: 60_000 });
  await expect
    .poll(
      () =>
        (launched?.mockProvider?.requestBodies() ?? []).some(
          (raw) =>
            !raw.includes(FIRSTMATE_PERSONA) &&
            raw.includes(SEND_TO_STAND.goal) &&
            raw.includes(STANDING_WITHOUT_WRITE_REFUSAL),
        ),
      { timeout: 30_000 },
    )
    .toBe(true);
  expect(github?.commentsOn(STUB_OPEN_ISSUE)).toEqual([KEPT_REPLY]);

  const cardId = (await page.evaluate(() => window.infinitary.cards.list())).find(
    (one) => one.title === APPROVAL_TITLE,
  )?.id;
  const evidence = process.env.INFINITARY_TASK_EVIDENCE_DIR;
  if (evidence) await page.screenshot({ path: join(evidence, "kept-write-standing-card.png") });
  await pressKey(page.getByRole("button", { name: cardStandingYes(), exact: true }), "Enter");
  await expect
    .poll(() => github?.commentsOn(STUB_OPEN_ISSUE), { timeout: 20_000 })
    .toEqual([KEPT_REPLY, STAND_REPLY]);
  // GitHub holds the comment before the app saves its answer to the ask.
  await expect
    .poll(() => keptAsks(userDataDir, row.id), { timeout: 20_000 })
    .toMatchObject([{ kind: "integration", outcome: { kind: "ran" } }]);

  // The first mate hears how the send ended and the card's words for
  // meterlab, and keeps them as meterlab's direction, heard from that card.
  await expect
    .poll(
      () =>
        firstmateHeard(
          // The request body is JSON, so the words' quotes reach it escaped.
          `The captain's click sent the task's write and asked to make that yes standing for project ${METERLAB.name} (${METERLAB.id}), in the words the card showed: \\"${STANDING_DIRECTION.text}\\".`,
        ),
      { timeout: 45_000 },
    )
    .toBe(true);
  await expect.poll(direction, { timeout: 45_000 }).toMatchObject({
    text: STANDING_DIRECTION.text,
    scope: METERLAB.id,
    heard: { from: "card", card: cardId },
  });

  await send(page, SEND_ON_STANDING.ask);
  const next = await rowTitled(page, SEND_ON_STANDING.title);
  await expect
    .poll(() => github?.commentsOn(STUB_OPEN_ISSUE), { timeout: 60_000 })
    .toEqual([KEPT_REPLY, STAND_REPLY, NEXT_REPLY]);
  await expect
    .poll(() => keptAsks(userDataDir, next.id), { timeout: 20_000 })
    .toMatchObject([
      { yes: `d:${STANDING_DIRECTION.id}`, outcome: { kind: "answered", status: 201 } },
    ]);
  const cards = await page.evaluate(() => window.infinitary.cards.list());
  expect(cards.filter((one) => one.title === APPROVAL_TITLE)).toEqual([]);
  expect(github?.requests().filter((entry) => entry === REPLY_CALL)).toEqual([
    REPLY_CALL,
    REPLY_CALL,
    REPLY_CALL,
  ]);
  if (evidence)
    writeFileSync(
      join(evidence, "kept-write-standing.txt"),
      `Requests:\n${github?.requests().join("\n")}\n\nComments:\n${github?.commentsOn(STUB_OPEN_ISSUE).join("\n")}\n`,
    );
});

/**
 * The one consent model's part 3 (INF-8232's approved plan): a kept
 * github_write asks on the app's approval card for the GitHub sign-in, the
 * captain's Allow for this task lets the task's next writes there go with no
 * card through github_write and through the integrations command alike, and
 * Settings -> Integrations lists that yes under its task beside the line for
 * meterlab's heard direction.
 */
test("a write to another repository asks on the app's approval card, and after Allow for this task the next writes there go with no card through either tool, listed in Settings", async () => {
  test.setTimeout(4 * 60_000);
  const userDataDir = arrange("infinitary-kept-write-one-card-", "heard");
  const { app, page } = await launch(userDataDir);
  const issues = () =>
    github?.requests().filter((entry) => entry === "POST /repos/octo/website/issues") ?? [];

  await send(page, SEND_ELSEWHERE.ask);
  const row = await rowTitled(page, SEND_ELSEWHERE.title);
  const card = await approvalCard(page);
  const facts = cardBody(page, APPROVAL_TITLE).locator("[data-inf-ask-facts]");
  await expect(facts).toContainText("octo/website");
  await expect(facts).toContainText(ELSEWHERE_REASON);
  expect(issues()).toEqual([]);
  const evidence = process.env.INFINITARY_TASK_EVIDENCE_DIR;
  if (evidence) {
    await regionShot(card, join(evidence, "one-card-other-repository.png"));
    await heroShot(app, page, { region: card, name: "github-write-one-card" });
  }
  await pressKey(
    card.getByRole("button", { name: INTEGRATION_APPROVAL_WORDS.task, exact: true }),
    "Enter",
  );

  // The first write goes on the click, the next two on the task's yes.
  await expect.poll(issues, { timeout: 60_000 }).toHaveLength(3);
  await expect
    .poll(
      async () =>
        (await page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), row.id))
          ?.outcome ?? "",
      { timeout: 45_000 },
    )
    .toContain(ELSEWHERE_OUTCOME);
  const cards = await page.evaluate(() => window.infinitary.cards.list());
  expect(cards.filter((one) => one.title === APPROVAL_TITLE)).toEqual([]);
  expect(keptAsks(userDataDir, row.id).filter((ask) => ask.kind === "integration")).toHaveLength(1);
  expect(issues()).toHaveLength(3);

  await runFromSearch(app, page, "settings.integrations");
  const settings = settingsSection(page, "integrations");
  await pressKey(settings.locator('[data-integration-toggle="github"]'), "Enter");
  const yeses = settings.locator('[data-integration-task-yeses="github"]');
  const taskYes = yeses
    .locator("[data-integration-task-yes]")
    .filter({ hasText: SEND_ELSEWHERE.title });
  await expect(taskYes.locator('[data-integration-task-yes-action="write"]')).toHaveText(
    m.settingsIntegrationsTaskYes({
      action: "Change something on GitHub",
      place: m.integrationsPlaceChanges({ project: "octo/website" }),
    }),
  );
  const direction = settings.locator('[data-integration-direction-yes="repo-meterlab"]');
  await expect(direction).toContainText(
    m.settingsIntegrationsDirectionYesProject({ project: "meterlab" }),
  );
  await expect(direction).toContainText(m.settingsIntegrationsDirectionYesCount({ count: 1 }));
  if (evidence) {
    await regionShot(yeses, join(evidence, "settings-task-yeses-after.png"));
    await regionShot(
      settings.locator("[data-integration-direction-yeses]"),
      join(evidence, "settings-direction-yeses-after.png"),
    );
    writeFileSync(
      join(evidence, "one-card-other-repository.txt"),
      `Requests:\n${github?.requests().join("\n")}\n\nKept asks:\n${JSON.stringify(keptAsks(userDataDir, row.id), null, 2)}\n`,
    );
  }
  // Show opens Knowledge's Directions filtered to that project's directions.
  await pressKey(
    direction.getByRole("button", { name: m.settingsIntegrationsDirectionYesOpen() }),
    "Enter",
  );
  await expect(browser(page).locator('[data-knowledge-list="directions"]')).toBeVisible({
    timeout: 30_000,
  });
  await expect(browser(page).locator("[data-knowledge-scope-select]")).toHaveValue("repo-meterlab");
  await expect(browser(page).locator("[data-knowledge-row]")).toHaveCount(1);
});
