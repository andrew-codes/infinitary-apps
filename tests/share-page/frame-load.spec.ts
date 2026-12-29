import { expect, test } from "@playwright/test";
import { envelope, frameEndLate, open, share } from "./helpers";

/**
 * INF-20504: in Firefox a shared card's select listed its options twice when the end of `frame.html` arrived late.
 * The frame wrote the card while Firefox was still reading `frame.html`, so the written card heard DOMContentLoaded
 * twice and its vote script drew a second list of buttons. Its fix, INF-20542, asks for the card only once
 * `frame.html` has loaded: a select's options show once, however late its end arrives.
 */

/** A select standing on its own, not inside a label, whose options the page draws as buttons. */
const SELECT = `<p>Where does the list live?</p><select name="place"><option value="wiki">The wiki</option><option value="board">The team's board</option></select>`;

test.afterEach(() => frameEndLate(0));

test("a select's options show once when the end of the frame arrives 200 ms late", async ({
  page,
}) => {
  await frameEndLate(200);
  const card = envelope(0);
  const shared = await share({ ...card, html: `${card.html}${SELECT}` });
  const frame = await open(page, shared.url);
  await expect(frame.locator('[data-inf-vote-option="board"]').first()).toBeVisible();
  // Firefox sends its second DOMContentLoaded to the written card as the frame's own load ends, so both have run once
  // the frame's document is complete.
  await frame
    .locator("body")
    .evaluate(
      () =>
        new Promise<void>((done) =>
          document.readyState === "complete" ? done() : addEventListener("load", () => done()),
        ),
    );
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  await expect(frame.locator("[data-inf-vote-list]")).toHaveCount(1);
  await expect(frame.locator('[data-inf-vote-option="board"]')).toHaveCount(1);
});
