import {
  type Browser,
  expect,
  type FrameLocator,
  type Locator,
  type Page,
  test,
} from "@playwright/test";
import { envelope, open, option, share } from "./helpers";

/**
 * INF-18443: a press on a shared card's option picked nothing when another person's note arrived between the press and
 * its release. The rule comes from that task's ask that a person's vote is never lost this way: a press let go where
 * it went down acts exactly once, whatever other people send meanwhile. Each kind of thing on the page that votes is
 * pressed while each kind of thing that draws it again or moves it arrives. Acting twice would show as a second
 * message, which takes a counted vote back.
 */

/** A question asked as a select, whose options the page draws as buttons. */
const SELECT = `<label>Where does the list live? <select name="place"><option value="wiki">The wiki</option><option value="board">The team's board</option></select></label>`;

type Second = {
  page: Page;
  frame: FrameLocator;
  /** Each vote sent and each one taken back, in order. */
  sent: string[];
};
type Pressed = {
  sends: "vote" | "unvote";
  at: (second: Second) => Promise<Locator>;
  /** How far along it is pressed, from its left edge; its middle unless said. */
  along?: number;
  /** What stands picked once the service answered the press, and how many of them. */
  picked: (second: Second) => [Locator, number];
};

/** The second person's picks in the question holding an option. */
const picks = (frame: FrameLocator, name: string) =>
  frame.locator(`fieldset:has(input[name="${name}"]) [data-inf-vote-mine]`);

/** Votes for Fiction in the question that takes several answers, so its counts and its line's buttons show. */
async function votedOnce({ frame, sent }: Second): Promise<void> {
  await (await option(frame, "kinds", "fiction")).click();
  await expect(
    frame.locator('[data-inf-vote-act="unvote"][data-inf-vote-name="kinds"]'),
  ).toBeVisible();
  expect(sent.splice(0)).toEqual(["vote"]);
}

const PRESSED: Record<string, Pressed> = {
  "a chart's mark": {
    sends: "vote",
    at: ({ frame }) => option(frame, "pace", "weekly"),
    picked: ({ frame }) => [picks(frame, "pace"), 1],
  },
  "an option's row": {
    sends: "vote",
    at: ({ frame }) => option(frame, "meet", "call"),
    // A row is as wide as the card, so only near its end does a narrower or moved card leave the pointer.
    along: 0.95,
    picked: ({ frame }) => [picks(frame, "meet"), 1],
  },
  "a select's option": {
    sends: "vote",
    at: async ({ frame }) => frame.locator('[data-inf-vote-option="board"]'),
    picked: ({ frame }) => [frame.locator('[data-inf-vote-option="board"][data-inf-vote-mine]'), 1],
  },
  "a count beside an option": {
    sends: "vote",
    at: async (second) => {
      await votedOnce(second);
      return (await option(second.frame, "kinds", "work")).locator("[data-inf-vote-count]");
    },
    picked: ({ frame }) => [picks(frame, "kinds"), 2],
  },
  "Take it back": {
    sends: "unvote",
    at: async (second) => {
      await votedOnce(second);
      return second.frame.locator('[data-inf-vote-act="unvote"][data-inf-vote-name="kinds"]');
    },
    picked: ({ frame }) => [picks(frame, "kinds"), 0],
  },
  "a card's button": {
    sends: "vote",
    at: async ({ page }) => page.getByRole("button", { name: "Approve and build" }),
    picked: ({ page }) => [page.locator('.choice[aria-pressed="true"]'), 1],
  },
};

type Arrival = {
  send: (page: Page, frame: FrameLocator) => Promise<void>;
  drawn: (second: Second) => Promise<void>;
};
const ARRIVALS = {
  "the first note": {
    send: async (page) => {
      await page.getByRole("textbox", { name: "Your note" }).fill("Monthly gives time to read.");
      await page.getByRole("button", { name: "Post" }).click();
      await expect(page.locator(".note")).toHaveCount(1);
    },
    drawn: ({ page }) =>
      expect(page.locator("article.card")).toHaveAttribute("data-thread", "open"),
  },
  "a vote": {
    send: async (_page, frame) => {
      await (await option(frame, "pace", "monthly")).click();
      await expect(frame.locator("[data-inf-vote-under]").first()).toContainText("counts.");
    },
    // The second person's own vote on this question, once sent, says so in place of the count alone.
    drawn: ({ frame }) =>
      expect(frame.locator("[data-inf-vote-under]").first()).toHaveText(
        /^(1 vote so far|Your vote counts)\./,
      ),
  },
} satisfies Record<string, Arrival>;

/** What presses: down on a place in the window, then up where it went down. */
type Hand = { down: (x: number, y: number) => Promise<void>; up: () => Promise<void> };
const HANDS = {
  mouse: async ({ mouse }: Page): Promise<Hand> => ({
    down: async (x, y) => {
      await mouse.move(x, y);
      await mouse.down();
    },
    up: () => mouse.up(),
  }),
  // The browser's own touch input, which only Chromium offers a test: its click comes a moment after the release.
  finger: async (page: Page): Promise<Hand> => {
    const session = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchEnd", touchPoints: { x: number; y: number }[]) =>
      session.send("Input.dispatchTouchEvent", { type, touchPoints });
    return {
      down: async (x, y) => void (await touch("touchStart", [{ x, y }])),
      up: async () => void (await touch("touchEnd", [])),
    };
  },
};

async function two(browser: Browser, width: "regular" | "full", hasTouch = false) {
  const card = envelope(0);
  const shared = await share({ ...card, width, html: `${card.html}${SELECT}` });
  const contexts = await Promise.all([browser.newContext(), browser.newContext({ hasTouch })]);
  const [first, page] = await Promise.all([contexts[0].newPage(), contexts[1].newPage()]);
  const sent: string[] = [];
  page.on("websocket", (socket) =>
    socket.on("framesent", ({ payload }) => {
      const kind = /^\{"t":"(vote|unvote)"/.exec(String(payload))?.[1];
      if (kind) sent.push(kind);
    }),
  );
  const [other, frame] = await Promise.all([open(first, shared.url), open(page, shared.url)]);
  await expect(frame.locator("[data-inf-vote-under]").first()).toBeVisible();
  return {
    first: { page: first, frame: other },
    second: { page, frame, sent },
    close: () => Promise.all(contexts.map((context) => context.close())),
  };
}

async function pressDown(hand: Hand, target: Locator, along = 0.5): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error("nothing to press");
  await hand.down(box.x + box.width * along, box.y + box.height / 2);
}

for (const [holding, reach] of Object.entries(HANDS))
  for (const width of ["regular", "full"] as const)
    for (const [name, { sends, at, along, picked }] of Object.entries(PRESSED))
      for (const [arrival, { send, drawn }] of Object.entries(ARRIVALS))
        test(`a ${holding}'s press on ${name} acts once as ${arrival} arrives, on a ${width} card`, async ({
          browser,
          browserName,
          viewport,
        }) => {
          test.skip(holding === "finger" && browserName !== "chromium", "no touch input to send");
          test.skip(width === "full" && viewport?.width === 390, "a phone draws both widths alike");
          const { first, second, close } = await two(browser, width, holding === "finger");
          const hand = await reach(second.page);
          await pressDown(hand, await at(second), along);
          await send(first.page, first.frame);
          // The page holds what arrives for a press of its own and draws it for one in the card, so only a drawing
          // the card shows is waited for; two frames give a page that does not hold it the time to draw it.
          if (name !== "a card's button") await drawn(second);
          await second.page.evaluate(
            () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
          );
          await hand.up();
          const [standing, count] = picked(second);
          await expect(standing).toHaveCount(count);
          await drawn(second);
          expect(second.sent).toEqual([sends]);
          await close();
        });

/**
 * The same rule where the browser's own click for the press lands on the page: the first note narrows the card, and
 * the window's height puts a ballot button of the notes column under the finger that is still down on the card.
 */
test("a finger's press on the card votes once when a ballot button comes to stand under it", async ({
  browser,
  browserName,
  viewport,
}) => {
  test.skip(browserName !== "chromium", "no touch input to send");
  test.skip(viewport?.width === 390, "a phone draws the notes under the card, never beside it");
  const { first, second, close } = await two(browser, "regular", true);
  const mark = await option(second.frame, "pace", "weekly");
  await mark.scrollIntoViewIfNeeded();
  const box = await mark.boundingBox();
  if (!box) throw new Error("nothing to press");
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  // The notes column ends 16 px above the window's end, and its first ballot button stands 174 px above its own.
  await second.page.setViewportSize({ width: 1280, height: Math.round(y) + 190 });
  const hand = await HANDS.finger(second.page);
  await hand.down(x, y);
  await ARRIVALS["the first note"].send(first.page);
  await ARRIVALS["the first note"].drawn(second);
  const ballot = await second.page.getByRole("button", { name: "Approve and build" }).boundingBox();
  if (!ballot) throw new Error("no ballot button");
  expect(x).toBeGreaterThan(ballot.x);
  expect(y).toBeGreaterThan(ballot.y);
  expect(y).toBeLessThan(ballot.y + ballot.height);
  await hand.up();
  await expect(picks(second.frame, "pace")).toHaveCount(1);
  // The browser may send the tap's click up to half a second after the finger lifts, and a vote it cast would follow.
  await second.page.waitForTimeout(600);
  await expect(second.page.locator('.choice[aria-pressed="true"]')).toHaveCount(0);
  expect(second.sent).toEqual(["vote"]);
  await close();
});

/** Sliding off an option before letting go is how a person changes their mind; the page moving meanwhile keeps that. */
test("a press slid off its option votes for nothing", async ({ browser, browserName }) => {
  test.skip(
    browserName === "webkit",
    "its automation puts every press at 0, 0 on the screen, so no slide shows",
  );
  const { first, second, close } = await two(browser, "full");
  const hand = await HANDS.mouse(second.page);
  await pressDown(hand, await option(second.frame, "pace", "weekly"));
  await ARRIVALS["the first note"].send(first.page);
  await ARRIVALS["the first note"].drawn(second);
  const question = await second.frame.locator("legend").first().boundingBox();
  if (!question) throw new Error("no question");
  await second.page.mouse.move(question.x + 4, question.y + question.height / 2);
  await hand.up();
  await (await option(second.frame, "kinds", "essays")).click();
  await expect(picks(second.frame, "kinds")).toHaveCount(1);
  expect(second.sent).toEqual(["vote"]);
  await close();
});
