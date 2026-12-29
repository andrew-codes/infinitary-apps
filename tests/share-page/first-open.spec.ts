import { expect, type Page, test } from "@playwright/test";
import { end, envelope, open, share } from "./helpers";
import { SHARE_TEST } from "./server";

/**
 * The first-open mark from the plan on INF-16627 (part "share-page-mark-and-event"): the card read carries
 * `Share-First-Open: 1` when this browser kept no key for the link, so the share service counts it as one viewer, and
 * no other read carries it; the page keeps nothing it did not keep before.
 */

const KEY_PREFIX = "infShare.viewer.";

/** The Share-First-Open header of each card read the page made, in order; null where the read carried none. */
function cardReads(page: Page): (string | null)[] {
  const marks: (string | null)[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "GET" &&
      /\/v1\/links\/[^/]+\/card$/.test(new URL(request.url()).pathname)
    )
      marks.push(request.headers()["share-first-open"] ?? null);
  });
  return marks;
}

test("a browser's first open of a link marks its card read, and a reload or a later visit does not", async ({
  page,
}) => {
  const marks = cardReads(page);
  const first = await share(envelope(1));
  await open(page, first.url);
  await expect.poll(() => marks).toEqual(["1"]);
  await page.reload();
  await expect.poll(() => marks).toEqual(["1", null]);

  const later = await page.context().newPage();
  const laterMarks = cardReads(later);
  await open(later, first.url);
  await expect.poll(() => laterMarks).toEqual([null]);

  // The key is per link: this browser's first open of another link marks once more.
  const second = await share(envelope(1));
  await open(later, second.url);
  await expect.poll(() => laterMarks).toEqual([null, "1"]);
});

test("another browser's first open of the same link marks its read too", async ({ browser }) => {
  const shared = await share(envelope(1));
  for (const _viewer of [1, 2]) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const marks = cardReads(page);
    await open(page, shared.url);
    await expect.poll(() => marks).toEqual(["1"]);
    await context.close();
  }
});

test("a kept value that is not a key counts as no key, and the page replaces it", async ({
  page,
}) => {
  const shared = await share(envelope(1));
  await page.goto(`${SHARE_TEST.page}/c/`);
  await page.evaluate((name) => localStorage.setItem(name, "not-a-key"), KEY_PREFIX + shared.id);
  const marks = cardReads(page);
  await open(page, shared.url);
  await expect.poll(() => marks).toEqual(["1"]);
  const kept = await page.evaluate((name) => localStorage.getItem(name), KEY_PREFIX + shared.id);
  expect(kept).toMatch(/^[A-Za-z0-9_-]{43}$/);
});

test("an ended link's read leaves no key in the browser", async ({ page }) => {
  const shared = await share(envelope(1));
  await end(shared);
  const marks = cardReads(page);
  await page.goto(shared.url);
  await expect(page.getByRole("heading", { name: "This link has ended" })).toBeVisible();
  await expect.poll(() => marks).toEqual(["1"]);
  const kept = await page.evaluate(() =>
    Object.keys(localStorage).filter((name) => name.startsWith("infShare.viewer.")),
  );
  expect(kept).toEqual([]);
});
