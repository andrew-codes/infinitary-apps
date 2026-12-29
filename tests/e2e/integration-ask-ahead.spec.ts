import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import {
  AHEAD_CARD_WORDS,
  INTEGRATION_APPROVAL_WORDS,
  INTEGRATION_ASK_WORDS,
} from "../../src/shared/integrations";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { type GitHubStub, seedGitHubSignIn, startGitHubStub } from "./githubStub";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { heroShot, regionShot } from "./pictures";
import { promptInput } from "./prompt";
import {
  GITHUB_AHEAD_CALLS,
  GITHUB_AHEAD_MARKER,
  GITHUB_AHEAD_REASON,
  githubAskAhead,
} from "./scenarios/githubAskAhead";
import { showCard, shownCard } from "./stack";
import { pressKey } from "./windowKeys";

let launched: LaunchedApp | undefined;
let github: GitHubStub | undefined;

test.afterEach(async () => {
  await launched?.close();
  await github?.close();
});

const titles = (page: Page) =>
  page.evaluate(async () => (await window.infinitary.cards.list()).map((card) => card.title));

async function approval(page: Page, title: string) {
  await expect.poll(() => titles(page), { timeout: 60_000 }).toContain(title);
  await showCard(page, title);
  return shownCard(page, title);
}

// INF-7339 piece 3's "Done when": a crewmate asks ahead with three rows and
// one card appears; unticking one keeps two yeses, the calls inside them run
// with no card, and a call inside the unticked row raises an ordinary ask.
test("a crewmate asks ahead with three rows on one card, and the captain's yes on two runs their calls with no card while the third still asks", async () => {
  test.setTimeout(240_000);
  const userDataDir = scratchDir("infinitary-ask-ahead-");
  seedGitHubSignIn(userDataDir);
  github = await startGitHubStub({ host: "github.com" });
  launched = await launchApp({
    withMockProvider: true,
    scenarios: [githubAskAhead],
    userDataDir,
    env: github.env,
  });
  const { app, page } = launched;
  const input = promptInput(page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${GITHUB_AHEAD_MARKER}`);
  await input.press("Enter");

  const aheadTitle = AHEAD_CARD_WORDS.title("GitHub");
  const card = await approval(page, aheadTitle);
  expect((await titles(page)).filter((title) => title === aheadTitle)).toHaveLength(1);
  const body = cardBody(page, aheadTitle);
  const facts = body.locator("[data-inf-ask-facts]");
  await expect(facts).toContainText(GITHUB_AHEAD_REASON);
  await expect(facts).toContainText(AHEAD_CARD_WORDS.needs);
  const rows = body.locator("[data-inf-ahead] > li");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText(m.integrationsPlaceChanges({ project: "octo/meterlab" }));
  await expect(rows.nth(1)).toContainText(m.integrationsPlaceChanges({ project: "octo/meterbox" }));
  await expect(rows.nth(2)).toContainText(
    m.integrationsPlaceRemovals({ project: "octo/meterlab" }),
  );
  await expect(body.locator("[data-inf-ask-still]")).toHaveText(
    `${AHEAD_CARD_WORDS.note} ${INTEGRATION_ASK_WORDS.stillScreened}`,
  );
  // Nothing ran on the ask.
  expect(github.writes()).toEqual([]);
  await expect(card.getByRole("button", { name: INTEGRATION_APPROVAL_WORDS.once })).toHaveCount(0);

  const evidenceDir = process.env.INFINITARY_TASK_EVIDENCE_DIR;
  if (evidenceDir) {
    await resizeWindow(app, page, { width: 1280, height: 900 });
    const maximize = card.locator('[data-card-size-toggle="maximize"]');
    if (await maximize.count()) await pressKey(maximize, "Enter");
    await regionShot(card, join(evidenceDir, "ahead-card-after.png"));
    await heroShot(app, page, { region: card, name: "integration-ask-ahead" });
  }

  const third = rows.nth(2).locator('input[type="checkbox"]');
  await pressKey(third, " ");
  await expect(third).not.toBeChecked();
  if (evidenceDir) await regionShot(card, join(evidenceDir, "ahead-card-unticked-after.png"));
  await pressKey(
    card.getByRole("button", { name: INTEGRATION_APPROVAL_WORDS.task, exact: true }),
    "Enter",
  );

  // The two kept rows' calls run with no card; the removal raises its own ask.
  const removalTitle = INTEGRATION_ASK_WORDS.removalTitle("GitHub");
  const removal = await approval(page, removalTitle);
  expect(github.requests()).toEqual(
    expect.arrayContaining(
      GITHUB_AHEAD_CALLS.slice(0, 2).map((one) => `${one.method} ${one.path}`),
    ),
  );
  expect(github.requests()).not.toContain(`DELETE ${GITHUB_AHEAD_CALLS[2].path}`);
  expect(await titles(page)).not.toContain(aheadTitle);
  if (evidenceDir) await regionShot(removal, join(evidenceDir, "ahead-removal-card-after.png"));
  await pressKey(
    removal.getByRole("button", { name: INTEGRATION_APPROVAL_WORDS.deny, exact: true }),
    "Enter",
  );
  await expect.poll(() => titles(page), { timeout: 30_000 }).not.toContain(removalTitle);
  expect(github.requests()).not.toContain(`DELETE ${GITHUB_AHEAD_CALLS[2].path}`);
  // No row asked ahead ever ran its example.
  for (const row of ["POST /repos/octo/meterlab/issues", "POST /repos/octo/meterbox/issues"])
    expect(github.requests()).not.toContain(row);
});
