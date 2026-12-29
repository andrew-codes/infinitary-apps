import { type RefObject, useLayoutEffect, useState } from "react";

/**
 * Where a card's buttons stand: its buttons' row, and beside its field the
 * count and Decline once `useFooterLift` moves them there. A key that finds
 * or recognizes the card's buttons reads both.
 */
export const CARD_BUTTONS = ":is([data-card-actions], [data-card-lifted])";

/** Whether `node` is one of the card's buttons inside `entry`, wherever they stand. */
export function onCardButtons(entry: Element, node: unknown): boolean {
  return node instanceof Element && entry.contains(node) && node.closest(CARD_BUTTONS) !== null;
}

/** The least the card's field keeps beside the count and Decline (INF-9039's room for words). */
export const FIELD_KEEPS = 280;

/**
 * Whether a card's queue group (the stepper or the answers' count) and quiet
 * group (Decline) sit beside its field instead of on the buttons' row (#627,
 * design skill `components/cards/ResponseCard.prompt.md`, "Height"): only
 * when beside the choices they would need a second row, and only while the
 * field keeps `FIELD_KEEPS` beside them.
 *
 * It decides from each group's own one-row width and the rows' widths, which
 * moving the groups changes none of, so the footer never flips back and
 * forth between the two places.
 */
export function useFooterLift(card: RefObject<HTMLElement | null>, enabled: boolean): boolean {
  const [lifted, setLifted] = useState(false);
  // Every render: a lift moves the groups, and the elements watched move with them.
  useLayoutEffect(() => {
    const section = card.current?.closest<HTMLElement>("[data-response-card]");
    const actions = section?.querySelector<HTMLElement>(":scope > [data-card-actions]");
    const comment = section?.querySelector<HTMLElement>(":scope > [data-card-comment-row]");
    if (!enabled || !section || !actions || !comment) {
      setLifted(false);
      return;
    }
    const decide = () => {
      const queue = section.querySelector<HTMLElement>("[data-card-footer-queue]");
      const quiet = section.querySelector<HTMLElement>('[data-card-footer-group="quiet"]');
      const choices = section.querySelector<HTMLElement>('[data-card-footer-group="choices"]');
      const moving = [queue, quiet].filter((group): group is HTMLElement => group !== null);
      if (moving.length === 0 || !choices) {
        setLifted(false);
        return;
      }
      // Buttons on fewer rows for the reading give the middle room, which drops its scroll.
      const middle = section.querySelector<HTMLElement>(":scope > [data-card-middle]");
      const scrolled = middle?.scrollTop ?? 0;
      const widths = moving.map(oneRowWidth);
      const choicesWidth = oneRowWidth(choices);
      if (middle && middle.scrollTop !== scrolled) middle.scrollTop = scrolled;
      const rowGap = Number.parseFloat(getComputedStyle(actions).columnGap) || 0;
      const together =
        widths.reduce((sum, width) => sum + width, 0) + choicesWidth + rowGap * moving.length;
      const fieldGap = Number.parseFloat(getComputedStyle(section).getPropertyValue("--space-3"));
      const beside = widths.reduce((sum, width) => sum + width + (fieldGap || 0), 0);
      setLifted(
        together > innerWidth(actions) + 0.5 && innerWidth(comment) - beside >= FIELD_KEEPS,
      );
    };
    decide();
    const observer = new ResizeObserver(decide);
    observer.observe(section);
    for (const group of section.querySelectorAll(
      "[data-card-footer-queue], [data-card-footer-group]",
    ))
      observer.observe(group);
    return () => observer.disconnect();
  });
  return enabled && lifted;
}

function innerWidth(row: HTMLElement): number {
  const style = getComputedStyle(row);
  return (
    row.clientWidth -
    Number.parseFloat(style.paddingInlineStart) -
    Number.parseFloat(style.paddingInlineEnd)
  );
}

/**
 * A group's width on one row with nothing shrinking it, wherever it stands:
 * its buttons may shrink on a narrow row, so it is read at its own width for
 * the moment of the reading and put back before anything is drawn.
 */
function oneRowWidth(group: HTMLElement): number {
  const { width, maxWidth, flexShrink } = group.style;
  group.style.width = "max-content";
  group.style.maxWidth = "none";
  group.style.flexShrink = "0";
  const measured = group.getBoundingClientRect().width;
  group.style.width = width;
  group.style.maxWidth = maxWidth;
  group.style.flexShrink = flexShrink;
  return measured;
}
