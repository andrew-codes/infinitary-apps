import type { Page } from "@playwright/test";
import { PLAN_CARD } from "../helpers/planCard";
import { cardBody, cardBodyElement } from "./frames";

import { cardScroller } from "./stack";

/**
 * What a person sees of the plan card (`tests/helpers/planCard.ts`), for the
 * journeys that go to one of its sections (docs/live-voice/sections.md).
 */

/** The space a move leaves over what it brings into view (`--space-6`), in the window's pixels. */
export const SPACE_OVER = 32;

/** How far below the top of the card's sight the element of its page stands, in whole pixels. */
export async function belowTop(page: Page, id: string): Promise<number> {
  const inPage = await cardBody(page, PLAN_CARD.title)
    .locator(`#${id}`)
    .evaluate((element) => element.getBoundingClientRect().top);
  const frame = await cardBodyElement(page, PLAN_CARD.title).evaluate(
    (element) => element.getBoundingClientRect().top,
  );
  const sight = await cardScroller(page).evaluate((element) => element.getBoundingClientRect().top);
  return Math.round(frame + inPage - sight);
}

/** What the card shows of itself: how far it is scrolled, its open folds, and the lit words with the elements holding them. */
export async function cardNow(
  page: Page,
): Promise<{ scrolled: number; open: string[]; lit: { words: string; inside: string[] }[] }> {
  const inPage = await cardBody(page, PLAN_CARD.title)
    .locator("body")
    .evaluate(() => ({
      open: [...document.querySelectorAll("[id]")]
        .filter((each) => each instanceof HTMLDetailsElement && each.open)
        .map((fold) => fold.id),
      lit: [...(CSS.highlights.get("inf-find-current") ?? [])].map((lit) => {
        const range = document.createRange();
        range.setStart(lit.startContainer, lit.startOffset);
        range.setEnd(lit.endContainer, lit.endOffset);
        const inside: string[] = [];
        for (let at = lit.startContainer.parentElement; at; at = at.parentElement)
          if (at.id) inside.push(at.id);
        return { words: range.toString(), inside };
      }),
    }));
  return { scrolled: await cardScroller(page).evaluate((element) => element.scrollTop), ...inPage };
}
