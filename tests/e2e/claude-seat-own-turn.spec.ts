import { test as base, type ElectronApplication, expect, type Page } from "@playwright/test";
import { parseServedInput } from "../../src/shared/servedFrame";
import { claudeQueued, launchClaudeSeat, say } from "./claudeSeat";
import { waitForFirstmateIdle } from "./crew";
import { mateBubble } from "./lastTurn";
import type { LaunchedApp } from "./launch";
import { resizeWindow } from "./layout";
import {
  ANSWER_PROMPT_MARKER,
  FM_SEAT_HOLD_MARKER,
  FM_SEAT_STEER_WORD,
  FM_SEAT_STEERED_TITLE,
  MOCK_ANSWER_TITLE,
  type MockProviderServer,
  startMockProvider,
} from "./mockProvider";
import { windowShot } from "./pictures";
import { pagerAt, showCard, shownCard } from "./stack";
import { type TailClient, tailClient } from "./tailClient";

/**
 * A message that reaches the Claude client as its turn closes: the client
 * answers it in a turn it starts by itself, which the first mate counts as
 * its own (INF-17886, the captain's "why you stayed idle after my last
 * message? why you weren't taking a turn?").
 */

type TailSeat = LaunchedApp & { mockProvider: MockProviderServer; client: TailClient };

const test = base.extend<{ seat: TailSeat }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured fixture signature.
  seat: async ({}, use) => {
    const mockProvider = await startMockProvider();
    const client = tailClient();
    let launched: LaunchedApp | undefined;
    try {
      launched = await launchClaudeSeat({ mockProvider, client: client.path });
      await resizeWindow(launched.app, launched.page, { width: 1200, height: 800 });
      await use({ ...launched, mockProvider, client });
    } finally {
      try {
        await launched?.close();
      } finally {
        await mockProvider.close();
      }
    }
  },
});

/** The captain's first message is answered, and the client's `idle` after it is held. */
async function closingTurn({ page, client }: TailSeat, then?: "exit"): Promise<void> {
  client.hold(then);
  await say(page, `why does the meter idle? ${ANSWER_PROMPT_MARKER}`);
  await expect(shownCard(page, MOCK_ANSWER_TITLE)).toBeVisible({ timeout: 45_000 });
  await expect.poll(client.holding, { timeout: 45_000 }).toBe(true);
}

/**
 * What a window hears of a link that came back with pushes it could not
 * replay: the shell's word for it. No link is dropped here; `windowHearsNothing`
 * stands in for the pushes lost with one.
 */
const linkComesBack = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => {
    const shell = globalThis as { e2eCaughtUp?: number };
    shell.e2eCaughtUp = (shell.e2eCaughtUp ?? 0) + 1;
    BrowserWindow.getAllWindows()[0]?.webContents.send("inf:devices:this-mac", {
      role: "home",
      left: null,
      caughtUp: shell.e2eCaughtUp,
    });
  });

/** Every push to the window is lost until the returned call; what it asks is still answered. */
async function windowHearsNothing(app: ElectronApplication): Promise<() => Promise<void>> {
  await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0]?.webContents;
    if (contents) contents.send = () => {};
  });
  return () =>
    app.evaluate(({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0]?.webContents;
      // The instance's own stand-in goes; the prototype's `send` answers again.
      if (contents) Reflect.deleteProperty(contents, "send");
    });
}

const firstmateState = (page: Page) => page.evaluate(() => window.infinitary.conversation.state());

const lastTurn = (page: Page) => page.evaluate(() => window.infinitary.conversation.lastTurn());

/**
 * How often the first mate was handed the captain's words. A small question
 * the app asks another model quotes them too, on the same client program.
 */
const times = (client: TailClient, words: string) =>
  client.handed().filter((line) => {
    const { content } = (
      JSON.parse(line) as { message: { content: string | { type: string; text?: string }[] } }
    ).message;
    const text =
      typeof content === "string" ? content : content.map((block) => block.text ?? "").join("");
    return (parseServedInput(text) ?? []).some(
      (segment) => segment.kind === "user" && segment.body.includes(words),
    );
  }).length;

test("a message sent as a turn closes shows the first mate working until it is answered, handed over once", async ({
  seat,
}, testInfo) => {
  const { app, page, mockProvider, homeDir, client } = seat;
  await closingTurn(seat);
  const asked = `how is everyone doing? ${FM_SEAT_HOLD_MARKER}`;
  await say(page, asked);
  // The client took it in a turn of its own, whose next step waits on the model.
  await expect.poll(() => mockProvider.heldFirstmate(), { timeout: 45_000 }).toBe(1);
  await windowShot(page, testInfo.outputPath("own-turn-working.png"));
  await expect(mateBubble(page)).toHaveAttribute("data-state", "working");

  await linkComesBack(app);
  // The strip's message is read again too, so the round is drawn from the answers.
  await expect
    .poll(async () => (await lastTurn(page))?.you, { timeout: 15_000 })
    .toContain(FM_SEAT_HOLD_MARKER);
  await windowShot(page, testInfo.outputPath("own-turn-after-reconnect.png"));
  await expect(mateBubble(page)).toHaveAttribute("data-state", "working");

  // A later message joins that turn, and a card may name both.
  await say(page, FM_SEAT_STEER_WORD);
  await expect
    .poll(() => claudeQueued(homeDir, FM_SEAT_STEER_WORD), { timeout: 30_000 })
    .toBe(true);
  // The turn ends while the window hears nothing, so it goes on showing work.
  const hearAgain = await windowHearsNothing(app);
  mockProvider.releaseHeldFirstmate();
  await expect.poll(async () => (await firstmateState(page)).busy, { timeout: 45_000 }).toBe(false);
  await expect(mateBubble(page)).toHaveAttribute("data-state", "working");
  await hearAgain();
  await linkComesBack(app);
  // The new answer waits behind the card being read.
  await expect(pagerAt(page, 1, 2)).toBeVisible({ timeout: 45_000 });
  await showCard(page, FM_SEAT_STEERED_TITLE);
  await waitForFirstmateIdle(page);
  await expect.poll(async () => (await lastTurn(page))?.reply?.text ?? "").not.toBe("");
  await expect(mateBubble(page)).not.toHaveAttribute("data-state", "working");
  await windowShot(page, testInfo.outputPath("own-turn-answered.png"));
  expect(times(client, FM_SEAT_HOLD_MARKER)).toBe(1);
  expect(times(client, FM_SEAT_STEER_WORD)).toBe(1);
});

test("a message the client never took is handed over again and answered", async ({ seat }) => {
  const { page, mockProvider, homeDir, client } = seat;
  await closingTurn(seat, "exit");
  await say(page, `how is everyone doing? ${FM_SEAT_HOLD_MARKER}`);
  await expect.poll(() => mockProvider.heldFirstmate(), { timeout: 45_000 }).toBe(1);
  expect(times(client, FM_SEAT_HOLD_MARKER)).toBe(2);
  await expect(mateBubble(page)).toHaveAttribute("data-state", "working");

  // The mock provider answers a held step's turn once another message joins it.
  await say(page, FM_SEAT_STEER_WORD);
  await expect
    .poll(() => claudeQueued(homeDir, FM_SEAT_STEER_WORD), { timeout: 30_000 })
    .toBe(true);
  mockProvider.releaseHeldFirstmate();
  await expect(pagerAt(page, 1, 2)).toBeVisible({ timeout: 45_000 });
  await showCard(page, FM_SEAT_STEERED_TITLE);
  await waitForFirstmateIdle(page);
  expect(times(client, FM_SEAT_HOLD_MARKER)).toBe(2);
});
