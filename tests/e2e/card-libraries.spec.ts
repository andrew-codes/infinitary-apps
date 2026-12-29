import { expect, type Page, test } from "@playwright/test";
import { CARD_BODY_WORDS } from "../../src/renderer/src/cards/cardBodyWords";
import * as m from "../../src/shared/i18n/messages.generated";
import { withholdCardLibraries } from "./cardFixtures";
import { cardBody, cardBodyElement } from "./frames";
import { type LaunchedApp, launchApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import { activityFrame } from "./rails";
import { joinByLink } from "./replacedPage";
import {
  cardLibraries,
  ENGINE_REPORT,
  LIBRARY_ALONE_REPORT,
  LIBRARY_CARD_TITLES,
  LIBRARY_CARDS_PROMPT_MARKER,
} from "./scenarios/cardLibraries";
import { showCard, shownCard } from "./stack";

/**
 * INF-17658's plan, section 3, approved by the captain so a card's own code
 * can track a face, hands or a body as a website's code does: a card brings
 * its own library and compiled engine, WebAssembly runs only in a card that
 * names such a file, and the network, workers and eval stay refused.
 */

let launched: LaunchedApp;

const report = (page: Page, title: string) => cardBody(page, title).getByRole("status");

test.beforeAll(async () => {
  launched = await launchApp({
    withMockProvider: true,
    scenarios: [cardLibraries],
    env: { INFINITARY_DEVICE_NAME: "MacBook Pro" },
  });
  const { page } = launched;
  const input = promptInput(page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${LIBRARY_CARDS_PROMPT_MARKER}`);
  await input.press("Enter");
  await expect(() => showCard(page, LIBRARY_CARD_TITLES.libraryAlone)).toPass({ timeout: 60_000 });
});

test.afterAll(async () => {
  await launched.close();
});

test("a card runs the engine and library it names, and reaches nothing else", async () => {
  const { page, mockProvider } = launched;
  await showCard(page, LIBRARY_CARD_TITLES.engine);
  await expect(cardBodyElement(page, LIBRARY_CARD_TITLES.engine)).toHaveAttribute(
    "sandbox",
    "allow-scripts",
  );
  await expect(report(page, LIBRARY_CARD_TITLES.engine)).toHaveText(ENGINE_REPORT, {
    timeout: 20_000,
  });
  expect(mockProvider?.cardFetchProbeHits()).toBe(0);
});

test("WebAssembly is refused in a card that names no engine, and in a panel", async () => {
  const { page } = launched;
  await showCard(page, LIBRARY_CARD_TITLES.libraryAlone);
  await expect(report(page, LIBRARY_CARD_TITLES.libraryAlone)).toHaveText(LIBRARY_ALONE_REPORT, {
    timeout: 20_000,
  });
  const policy = await activityFrame(page)
    .locator("html")
    .evaluate(
      () =>
        document
          .querySelector('meta[http-equiv="Content-Security-Policy"]')
          ?.getAttribute("content") ?? "",
    );
  expect(policy).toContain("script-src");
  expect(policy).not.toContain("wasm");
});

test("a window on another computer offers Retry while the home cannot hand the library over, then runs it", async () => {
  // A second app starts here and joins the first.
  test.setTimeout(120_000);
  const invite = await launched.page.evaluate(() =>
    window.infinitary.devices.invite({ kind: "mac" }),
  );
  const air = await launchApp({ env: { INFINITARY_DEVICE_NAME: "MacBook Air" } });
  try {
    const { page } = air;
    // Taken away before the window joins, since it may prepare a card's page before showing it.
    const giveBack = withholdCardLibraries(launched.userDataDir);
    await joinByLink(page, invite.link);
    await expect(page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
    );
    await expect(() => showCard(page, LIBRARY_CARD_TITLES.engine)).toPass({ timeout: 30_000 });
    const retry = shownCard(page, LIBRARY_CARD_TITLES.engine).getByRole("button", {
      name: m.cardBodyRetry(),
      exact: true,
    });
    await expect(retry).toBeVisible({ timeout: 20_000 });
    await expect(
      shownCard(page, LIBRARY_CARD_TITLES.engine).getByText(CARD_BODY_WORDS.unread),
    ).toBeVisible();
    giveBack();
    await retry.click();
    await expect(report(page, LIBRARY_CARD_TITLES.engine)).toHaveText(ENGINE_REPORT, {
      timeout: 20_000,
    });
  } finally {
    await air.close();
  }
});
