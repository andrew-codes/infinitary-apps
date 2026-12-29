import type { BatchSendBackFact } from "@shared/batches";
import type { Card } from "@shared/cards";
import { changeLinesShortWords } from "@shared/vocabulary";
import { expect, test } from "vitest";
import { fakeBridge } from "./bridge";
import { seededHome } from "./freshHome";
import { answerStack, bodyDrawn, inFrameTitled, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * A section a person opened in a merge card's fact strip stays open when the
 * app refreshes the strip (INF-20438). The host rewrites the strip while the
 * card is up, and the frame takes the new facts in the document it has. On a
 * merge card whose change was sent back from its batch, that refresh closed
 * the reason while it was being read, and own-batches.spec.ts failed when one
 * landed between two of its reads. The failed checks' rows, the strip's other
 * sections, are held through a refresh by check-verdict.spec.ts.
 */

const TITLE = "The meter test reads after the write";
const LINES = { added: 12, deleted: 3 };
const SENT_BACK: BatchSendBackFact = {
  head: "a".repeat(40),
  reason: "Its date test fails on the batch's version.",
  at: Date.parse("2026-12-28T09:00:00Z"),
  notRun: ["journeys"],
  change: "#102",
  link: "https://github.com/acme/meter/pull/102",
};
const SENT_BACK_AGAIN: BatchSendBackFact = {
  head: "c".repeat(40),
  reason: "Its repair fails the leap-year test.",
  at: Date.parse("2026-12-28T10:00:00Z"),
  notRun: [],
  change: "#103",
  link: "https://github.com/acme/meter/pull/103",
};

const strip = () => inFrameTitled(`${TITLE} facts`, () => document.body.textContent ?? "");

/** The reasons drawn on screen, none while the section is closed: read inside the frame, so it closes over nothing. */
const reasonsDrawn = () =>
  inFrameTitled(`${TITLE} facts`, () =>
    [...document.querySelectorAll<HTMLElement>('[data-history="batch"] li')]
      .filter((reason) => reason.checkVisibility())
      .map((reason) => reason.textContent ?? ""),
  );

test("a merge card's send-back reasons stay open while the app refreshes the facts around them", async () => {
  const input = { title: TITLE, merge: "Merge", sentBack: [SENT_BACK] };
  const home = await seededHome(input);
  // The card as the host lists it once it has read the change's lines, and once more after another send-back.
  const withLines = await seededHome({ ...input, lines: LINES });
  const withBoth = await seededHome({
    ...input,
    lines: LINES,
    sentBack: [SENT_BACK, SENT_BACK_AGAIN],
  });
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  await openSize();
  await openWindow(bridge);
  await bodyDrawn(TITLE);
  await stageAtRest();

  // Section: the reason waits behind its line, and a press opens it.
  await expect.poll(strip).toContain(SENT_BACK.reason);
  expect(await reasonsDrawn()).toEqual([]);
  await inFrameTitled(`${TITLE} facts`, () =>
    document.querySelector<HTMLElement>('[data-history="batch"] > summary')?.click(),
  );
  await expect.poll(reasonsDrawn).toEqual([expect.stringContaining(SENT_BACK.reason)]);

  // Section: the host has read the change's lines; the strip takes them and the reason stays.
  bridge.push("inf:cards", withLines["inf:cards:list"] as Card[]);
  await expect.poll(strip).toContain(changeLinesShortWords(LINES.added, LINES.deleted));
  expect(await reasonsDrawn()).toEqual([expect.stringContaining(SENT_BACK.reason)]);

  // Section: another send-back joins the reason being read.
  bridge.push("inf:cards", withBoth["inf:cards:list"] as Card[]);
  await expect.poll(strip).toContain(SENT_BACK_AGAIN.reason);
  expect(await reasonsDrawn()).toEqual([
    expect.stringContaining(SENT_BACK.reason),
    expect.stringContaining(SENT_BACK_AGAIN.reason),
  ]);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
