import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import {
  INTEGRATION_APPROVAL_WORDS,
  integrationApprovalsTitle,
  NOT_ALLOWED_WHY,
} from "../../src/shared/integrations";
import { type NotesBook, toolCallNote } from "../helpers/mcpStandIn";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody, panelBody } from "./frames";
import { askFirstmate } from "./lastTurn";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { seedPersonalWorkspace } from "./personalFixtures";
import { heroShot, regionShot } from "./pictures";
import { promptInput } from "./prompt";
import {
  CLUB_DESK_CALLS,
  CLUB_DESK_CHANGED,
  CLUB_DESK_CHANGED_LINE,
  CLUB_DESK_CREW_MARKER,
  CLUB_DESK_JOINS,
  CLUB_DESK_MARKERS,
  CLUB_DESK_NAME,
  CLUB_DESK_NESTED,
  CLUB_DESK_NINE,
  CLUB_DESK_REFUSES,
  CLUB_DESK_TOOLS,
  type ClubDeskSeen,
  clubDeskFirstmate,
} from "./scenarios/clubDesk";
import { crewmateCallsInTurn, type StandInCall } from "./scenarios/mcpNotes";
import { cardScroller, showCard, shownCard, stageAtRest } from "./stack";
import { pressKey, pressWindowKey, untilFocused } from "./windowKeys";

/**
 * INF-18817's approved plan, "one approval card for waiting actions of any
 * kind" (docs/integrations.md, "The rules"): the captain's "this solution
 * needs to be generic and can cover other approvals as well".
 *
 * - Promised result: calls of several shapes on one connection wait on one
 *   card, a made-up tool with nested fields among them; one that arrives
 *   while the card is read joins last, tagged and ticked, and leaves the
 *   unticked row, the opened text and the reading place as they were; a
 *   press on the card as it stood before runs nothing; ⌘1 runs the ticked
 *   rows once each, oldest first, past one the server refuses, and the
 *   first mate hears once. A changed call's earlier version never runs. A
 *   crewmate and a panel get the same one card. A stop, with the card up or
 *   while the first call runs, runs no row twice.
 * - Data: the stand-in server (`tests/helpers/mcpStandIn.ts`) as a program
 *   on this computer, writing each call it gets into this test's file.
 * - Completion signal: that file, the card's own rows, and the wakes the
 *   scripted first mate was served.
 * - Platform prerequisites: Node running the stand-in; nothing leaves this
 *   computer.
 * - Shared resources: none.
 */

const STAND_IN = join(process.cwd(), "tests", "helpers", "mcpStandIn.ts");
const PANEL = "club-desk";
const EVIDENCE = process.env.INFINITARY_TASK_EVIDENCE_DIR;

let launched: LaunchedApp | undefined;
test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

/** The desk's file, and what it was asked to do so far, oldest first. */
function clubDesk(facts: Pick<NotesBook, "refuses" | "hangs"> = {}) {
  const file = join(scratchDir("infinitary-club-desk-"), "desk.json");
  const book: NotesBook = { notes: [], tools: [...CLUB_DESK_TOOLS], ...facts };
  writeFileSync(file, JSON.stringify(book));
  return {
    runs: `'${process.execPath}' '${STAND_IN}' stdio modern '${file}'`,
    asked: (): string[] => (JSON.parse(readFileSync(file, "utf8")) as NotesBook).notes,
  };
}

const addDesk = (page: Page, runs: string) =>
  page.evaluate((server) => window.infinitary.integrations.addMcp(server), {
    name: CLUB_DESK_NAME,
    runs,
  });
const noted = ({ action, input }: StandInCall) => toolCallNote(action, input);
const approvals = (page: Page) =>
  page.evaluate(async () =>
    (await window.infinitary.cards.list()).filter((card) => card.id.startsWith("integration-ask-")),
  );
const rowsOf = (page: Page, count: number) =>
  cardBody(page, integrationApprovalsTitle(count, CLUB_DESK_NAME)).locator("[data-inf-ask-row]");

/** The one card listing `count` calls, shown, once every call reached it. */
async function oneCard(page: Page, count: number) {
  const title = integrationApprovalsTitle(count, CLUB_DESK_NAME);
  await expect
    .poll(async () => (await approvals(page)).map((card) => card.title), { timeout: 120_000 })
    .toEqual([title]);
  await showCard(page, title);
  await expect(rowsOf(page, count)).toHaveCount(count);
  return shownCard(page, title);
}

/** The backlog rows the approval cards with no task keep. */
const waitingRows = (page: Page, title: string) =>
  page.evaluate(
    async (wanted) =>
      (await window.infinitary.tasks.board()).tasks.filter((task) => task.title === wanted).length,
    title,
  );

test("the first mate's nine calls wait on one card that keeps its reader's place, and one press by keys runs the ticked ones", async () => {
  test.setTimeout(240_000);
  const desk = clubDesk({ refuses: CLUB_DESK_REFUSES });
  const seen: ClubDeskSeen = { wakes: [] };
  launched = await launchApp({ withMockProvider: true, scenarios: [clubDeskFirstmate(seen)] });
  const { app, page } = launched;
  await resizeWindow(app, page, { width: 1280, height: 860 });
  await addDesk(page, desk.runs);
  const left = CLUB_DESK_CALLS[2] as StandInCall;

  await askFirstmate(page, CLUB_DESK_MARKERS.eight, 90_000);
  await oneCard(page, 8);
  const eight = rowsOf(page, 8);
  for (const [index, call] of CLUB_DESK_CALLS.entries()) {
    await expect(eight.nth(index)).toContainText(call.action);
    await expect(eight.nth(index)).toContainText(call.reason);
    await expect(eight.nth(index).getByRole("checkbox")).toBeChecked();
  }
  await test.step("a made-up tool's nested fields draw by their own names", async () => {
    const olives = eight.filter({ hasText: CLUB_DESK_NESTED.reason });
    await expect(olives.locator("dt")).toHaveText([
      "grove",
      "name",
      "rows",
      "trees",
      "picked_by",
      "trees",
      "ready",
    ]);
    await expect(olives).toContainText("Ines");
  });

  const [before] = await approvals(page);
  if (!before?.offerId) throw new Error("the card offers no answer");
  await test.step("⌘J reaches a row, Space unticks it, and Enter opens a long text", async () => {
    for (const row of [0, 1, 2]) {
      await pressWindowKey(app, "J", ["meta"]);
      await untilFocused(eight.nth(row).getByRole("checkbox"));
    }
    await page.keyboard.press(" ");
    await expect(eight.nth(2).getByRole("checkbox")).not.toBeChecked();
    const long = eight.nth(3).locator("xpath=preceding-sibling::li[1]").locator("details");
    await expect(long.locator("summary")).toContainText(
      m.cardAskShowAll({ count: [...(left.input.body as string)].length }),
    );
    await pressKey(long.locator("summary"), "Enter");
    await expect(long).toHaveAttribute("open", "");
  });
  await stageAtRest(page);
  const scroller = cardScroller(page);
  // The scroll that brought ⌘J's row into view writes its place every frame
  // until it ends or a wheel turn stops it (`RevisionNavigation.tsx`).
  await scroller.evaluate((body) => {
    body.dispatchEvent(new WheelEvent("wheel"));
    body.scrollTop = 420;
  });
  expect(await scroller.evaluate((body) => body.scrollTop)).toBeGreaterThan(0);
  // The row read, where the window shows it: a joining row also adds a line to the card's head.
  const readRow = (count: number) =>
    rowsOf(page, count)
      .nth(2)
      .boundingBox()
      .then((box) => box?.y ?? Number.NaN);
  const place = await readRow(8);
  if (EVIDENCE) await regionShot(shownCard(page, before.title), join(EVIDENCE, "joins-before.png"));

  await test.step("a ninth call joins last, tagged and ticked, and the reader's place stays", async () => {
    await askFirstmate(page, CLUB_DESK_MARKERS.ninth, 90_000);
    await oneCard(page, 9);
    const nine = rowsOf(page, 9);
    await expect(nine.last()).toContainText(CLUB_DESK_JOINS.reason);
    await expect(nine.last()).toContainText(m.secretsRowsJoined());
    await expect(nine.last().getByRole("checkbox")).toBeChecked();
    await expect(nine.nth(2).getByRole("checkbox")).not.toBeChecked();
    await expect(nine.locator("details[open]")).toHaveCount(1);
    await expect(nine.nth(2).locator("details")).toHaveAttribute("open", "");
    await expect(
      shownCard(page, integrationApprovalsTitle(9, CLUB_DESK_NAME)).locator("[data-card-revised]"),
    ).toBeVisible();
    // A 2x screen can put the row half a pixel away, since scrolling lands on the screen's own pixels.
    await expect.poll(async () => Math.abs((await readRow(9)) - place)).toBeLessThanOrEqual(1);
    expect(await waitingRows(page, integrationApprovalsTitle(9, CLUB_DESK_NAME))).toBe(1);
    expect(await waitingRows(page, before.title)).toBe(0);
  });
  const title = integrationApprovalsTitle(9, CLUB_DESK_NAME);
  if (EVIDENCE) {
    await regionShot(shownCard(page, title), join(EVIDENCE, "joins-after.png"));
    await scroller.evaluate((body) => {
      body.scrollTop = 0;
    });
    await regionShot(shownCard(page, title), join(EVIDENCE, "nine-calls-after.png"));
    await resizeWindow(app, page, { width: 1280, height: 1000 });
    await stageAtRest(page);
    await scroller.evaluate((body) => {
      body.scrollTop = body.scrollHeight;
    });
    await regionShot(shownCard(page, title), join(EVIDENCE, "joined-row-after.png"));
    await heroShot(app, page, {
      region: shownCard(page, title),
      name: "one-approval-card-per-connection",
      dir: EVIDENCE,
      // The last two rows, above the choices' words, at one place in both themes.
      ready: () =>
        scroller.evaluate((body) => {
          body.scrollTop = body.scrollHeight - body.clientHeight - 200;
        }),
    });
    await resizeWindow(app, page, { width: 1280, height: 860 });
  }

  await test.step("a press on the card as it stood before the ninth joined runs nothing", async () => {
    const answered = await page.evaluate(
      async ({ id, actionId, offerId }) => {
        try {
          return JSON.stringify(
            await window.infinitary.cards.act(id, actionId, "chrome", undefined, {
              id: "press-of-an-older-card",
              offerId,
              reading: "fresh",
            }),
          );
        } catch (caught) {
          return String(caught);
        }
      },
      {
        id: before.id,
        actionId: before.actions.find((action) => action.default)?.id ?? "",
        offerId: before.offerId ?? "",
      },
    );
    if (EVIDENCE) writeFileSync(join(EVIDENCE, "older-press.txt"), `${answered}\n`);
    expect((await approvals(page)).map((card) => card.title)).toEqual([title]);
    expect(desk.asked()).toEqual([]);
  });

  await test.step("⌘J goes on from the row last used before the ninth joined", async () => {
    await pressWindowKey(app, "J", ["meta"]);
    await untilFocused(rowsOf(page, 9).nth(3).getByRole("checkbox"));
  });

  await test.step("⌘1 runs the eight ticked calls once each, oldest first, past the one the desk refuses", async () => {
    await pressWindowKey(app, "1", ["meta"]);
    await expect.poll(() => seen.wakes.length, { timeout: 90_000 }).toBe(1);
    expect(desk.asked()).toEqual(CLUB_DESK_NINE.filter((call) => call !== left).map(noted));
    expect(await approvals(page)).toEqual([]);
    const [wake] = seen.wakes;
    expect(wake).toContain(NOT_ALLOWED_WHY);
    expect(wake).toContain("The desk could not do that.");
    expect(wake?.match(/Done\./g)).toHaveLength(7);
    if (EVIDENCE)
      writeFileSync(
        join(EVIDENCE, "one-press.txt"),
        `The desk was asked, in order:\n${desk.asked().join("\n")}\n\nThe first mate heard once:\n${seen.wakes.join("\n---\n")}\n`,
      );
  });
});

test("a changed call takes its own row, and the version it replaced never runs", async () => {
  test.setTimeout(180_000);
  const desk = clubDesk();
  const seen: ClubDeskSeen = { wakes: [] };
  launched = await launchApp({ withMockProvider: true, scenarios: [clubDeskFirstmate(seen)] });
  const { app, page } = launched;
  await resizeWindow(app, page, { width: 1280, height: 860 });
  await addDesk(page, desk.runs);
  await askFirstmate(page, CLUB_DESK_MARKERS.two, 90_000);
  await oneCard(page, 2);
  await askFirstmate(page, CLUB_DESK_MARKERS.change, 90_000);
  const rows = rowsOf(page, 2);
  await expect(rows.first()).toContainText(m.cardAskChanged());
  await expect(rows).toHaveCount(2);
  const card = await oneCard(page, 2);
  await pressKey(rows.first().locator("summary"), "Enter");
  await expect(rows.first()).toContainText(CLUB_DESK_CHANGED_LINE);
  // No row was used yet, so a step starts at the first, whatever the draft filled.
  await pressWindowKey(app, "J", ["meta"]);
  await untilFocused(rows.first().getByRole("checkbox"));
  if (EVIDENCE) await regionShot(card, join(EVIDENCE, "changed-call-after.png"));
  await pressWindowKey(app, "1", ["meta"]);
  await expect.poll(() => seen.wakes.length, { timeout: 60_000 }).toBe(1);
  expect(desk.asked()).toEqual([CLUB_DESK_CHANGED, CLUB_DESK_NINE[1] as StandInCall].map(noted));
});

test("a crewmate's nine calls wait on one card, and one press runs them", async () => {
  test.setTimeout(420_000);
  const desk = clubDesk();
  launched = await launchApp({
    withMockProvider: true,
    scenarios: [
      crewmateCallsInTurn({
        marker: CLUB_DESK_CREW_MARKER,
        name: CLUB_DESK_NAME,
        calls: CLUB_DESK_NINE,
      }),
    ],
  });
  const { app, page } = launched;
  await resizeWindow(app, page, { width: 1280, height: 860 });
  await addDesk(page, desk.runs);
  const input = promptInput(page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${CLUB_DESK_CREW_MARKER}`);
  await input.press("Enter");
  await expect
    .poll(async () => (await approvals(page)).map((card) => card.title), { timeout: 240_000 })
    .toEqual([integrationApprovalsTitle(9, CLUB_DESK_NAME)]);
  const card = await oneCard(page, 9);
  if (EVIDENCE) await regionShot(card, join(EVIDENCE, "crewmate-nine-after.png"));
  await pressKey(
    card.getByRole("button", { name: INTEGRATION_APPROVAL_WORDS.once, exact: true }),
    "Enter",
  );
  await expect.poll(desk.asked, { timeout: 60_000 }).toEqual(CLUB_DESK_NINE.map(noted));
});

test("a panel's nine calls wait on one card, and one press runs them", async () => {
  test.setTimeout(180_000);
  const desk = clubDesk();
  const userDataDir = scratchDir("infinitary-club-desk-panel-");
  seedPersonalWorkspace(
    userDataDir,
    join(process.cwd(), "tests", "fixtures", "personal-integrations", PANEL),
    PANEL,
  );
  launched = await launchApp({ userDataDir, withMockProvider: true });
  const { app, page } = launched;
  await resizeWindow(app, page, { width: 1280, height: 860 });
  await addDesk(page, desk.runs);
  await pressKey(panelBody(page, PANEL).getByRole("button", { name: "Get ready" }), "Enter");
  const card = await oneCard(page, 9);
  if (EVIDENCE) await regionShot(card, join(EVIDENCE, "panel-nine-after.png"));
  await pressKey(
    card.getByRole("button", { name: INTEGRATION_APPROVAL_WORDS.once, exact: true }),
    "Enter",
  );
  await expect
    .poll(desk.asked, { timeout: 60_000 })
    .toEqual(
      CLUB_DESK_TOOLS.map((tool, index) =>
        toolCallNote(tool, { party: "Summer party", step: index + 1 }),
      ),
    );
});

test("a stop with the card up or while its first call runs leaves no call to run twice", async () => {
  test.setTimeout(240_000);
  const [first] = CLUB_DESK_NINE as [StandInCall];
  const desk = clubDesk({ hangs: "ana@example.com" });
  const seen: ClubDeskSeen = { wakes: [] };
  const userDataDir = scratchDir("infinitary-club-desk-stop-");
  const start = async () => {
    launched = await launchApp({
      userDataDir,
      withMockProvider: true,
      scenarios: [clubDeskFirstmate(seen)],
    });
    return launched;
  };
  const one = await start();
  await addDesk(one.page, desk.runs);
  await askFirstmate(one.page, CLUB_DESK_MARKERS.two, 90_000);
  await oneCard(one.page, 2);
  await one.close();

  const two = await start();
  await oneCard(two.page, 2);
  expect(desk.asked()).toEqual([]);
  await pressWindowKey(two.app, "1", ["meta"]);
  await expect.poll(desk.asked, { timeout: 60_000 }).toEqual([noted(first)]);
  await two.close();

  const three = await start();
  // Intent: the captain's choice on this change's review, "Tell whoever asked,
  // once, at the next start". Words sent sooner can share the telling's turn,
  // which the script answers only as the telling.
  await expect.poll(() => seen.wakes.length, { timeout: 60_000 }).toBe(1);
  expect(seen.wakes[0]?.match(/what came of it is unknown/g)).toHaveLength(2);
  await expect
    .poll(() =>
      three.page.evaluate(
        async () => (await window.infinitary.integrations.list()).integrations.length,
      ),
    )
    .toBeGreaterThan(0);
  await askFirstmate(three.page, CLUB_DESK_MARKERS.ninth, 90_000);
  // The next call finds no card to join: the pressed one is gone with both its rows.
  await expect.poll(async () => (await approvals(three.page)).length).toBe(1);
  expect(desk.asked()).toEqual([noted(first)]);
  expect(seen.wakes).toHaveLength(1);
});
