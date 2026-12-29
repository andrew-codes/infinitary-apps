import type { Card } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { answerStack, bodyDrawn, inFrameTitled, inShown, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * A merge card's facts share the buttons' row when every fact fits there, and
 * otherwise keep the card's full width above the buttons (INF-17677; the
 * captain: "sometime we have a lot more facts - how does this work"). What
 * decides is the drawn width, so the same card moves its facts as it narrows,
 * and as the host writes a longer reference into the strip. That the merge
 * closes the task waits on the merge button's rest.
 */

const TITLE = "The meter test reads after the write";
/** A pushed branch's name, its line counts and those of its generated files, as this project's own merge cards carry. */
const LONG_REFERENCE =
  '<span data-fact="lines"><span class="inf-foot-v">inf/keep-search-filters-a4c1 +1,530 -214 +6,023 -290 generated</span></span>';

const box = (selector: string) => inShown(selector).getBoundingClientRect();

/** Where the facts stand against the buttons, once two frames in a row read the same. */
async function place(): Promise<"beside" | "above" | "crossing"> {
  await stageAtRest();
  const facts = box("[data-card-facts]");
  const button = box("[data-card-action-default]");
  const row = inShown("[data-card-actions]");
  const style = getComputedStyle(row);
  const room =
    row.clientWidth -
    Number.parseFloat(style.paddingInlineStart) -
    Number.parseFloat(style.paddingInlineEnd);
  if (facts.bottom <= button.top && Math.abs(facts.width - room) < 1) return "above";
  if (facts.right <= button.left && facts.top < button.bottom && facts.bottom > button.top)
    return "beside";
  return "crossing";
}

/** Every fact the strip draws, whole, and on how many lines: read inside its frame, so it closes over nothing. */
function drawnFacts(): { cut: string[]; lines: number } {
  const facts = [...document.querySelectorAll<HTMLElement>("[data-fact]")];
  const middles = facts.map((fact) => {
    const { top, height } = fact.getBoundingClientRect();
    return Math.round((top + height / 2) / 8);
  });
  return {
    cut: facts.filter((fact) => fact.scrollWidth > fact.clientWidth + 1).map((f) => f.innerText),
    lines: new Set(middles).size,
  };
}
const facts = () => inFrameTitled(`${TITLE} facts`, drawnFacts);

test("a merge card's facts start the buttons' row while every fact fits, and take rows of their own otherwise", async () => {
  const home = subscribed(await seededHome({ title: TITLE, merge: "Merge" }));
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  await openSize();
  await openWindow(bridge);
  await bodyDrawn(TITLE);

  // Section: few facts share one row with the buttons, each drawn whole on one line.
  await expect.poll(place).toBe("beside");
  expect(await facts()).toEqual({ cut: [], lines: 1 });

  // Section: the merge says that it closes the task on rest, and nowhere in the open.
  expect(inShown("[data-card-actions]").textContent).not.toContain(m.mergeLineCloses());
  const merge = inShown("[data-card-action-default]");
  expect(merge.getAttribute("aria-description")).toBe(m.mergeLineCloses());
  await userEvent.hover(merge);
  await expect.element(page.getByText(m.mergeLineCloses(), { exact: true })).toBeVisible();
  await userEvent.unhover(merge);

  // Section: a longer reference, written into the strip while the card is up, moves the facts above; its end brings them back.
  const cards = home["inf:cards:list"] as Card[];
  const rewritten = (change: (body: string) => string) =>
    cards.map((card) => (card.title === TITLE ? { ...card, body: change(card.body) } : card));
  const longer = (body: string) => {
    const end = "</span></p>";
    const at = body.lastIndexOf(end);
    if (at < 0) throw new Error("The card's strip has no reference");
    return `${body.slice(0, at)}${LONG_REFERENCE}${body.slice(at)}`;
  };
  bridge.push("inf:cards", rewritten(longer));
  await expect.poll(place).toBe("above");
  expect((await facts()).cut).toEqual([]);
  bridge.push("inf:cards", cards);
  await expect.poll(place).toBe("beside");

  // Section: something that needs the captain takes lines of its own, so the facts stand above however short they are.
  const needs = '<section class="inf-foot-needs"><p class="inf-foot-why">Paused.</p></section>';
  bridge.push(
    "inf:cards",
    rewritten((body) =>
      body.replace(/<\/p>(<\/div>|<p class="inf-merge-closes")/, `</p>${needs}$1`),
    ),
  );
  await expect
    .poll(() => inFrameTitled(`${TITLE} facts`, () => document.body.innerText))
    .toContain("Paused.");
  await expect.poll(place).toBe("above");
  bridge.push("inf:cards", cards);
  await expect.poll(place).toBe("beside");
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
