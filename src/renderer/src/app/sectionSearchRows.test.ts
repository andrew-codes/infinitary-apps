import type { Card } from "@shared/cards";
import { expect, it } from "vitest";
import { sectionSearchRows } from "./sectionSearchRows";
import type { useShellStore } from "./store";
import { card, DECIDE } from "./storeTestKit";

/**
 * INF-16689's approved plan, part section-moves-desktop: "Go to a section"
 * opens command search over the shown card's sections, in reading order.
 */

const PLAN = card({
  id: "plan",
  status: "ready",
  actions: DECIDE,
  offerId: "offer-1",
  lifecycleId: "life-1",
  body: [
    "<h2>What changes</h2><p>Each marker keeps its place.</p>",
    "<details><summary>For the builder</summary><details><summary>Storage format</summary></details></details>",
    "<fieldset><legend>Which day ships it?</legend></fieldset>",
    "<h2>What changes</h2>",
  ].join(""),
});

type Shell = ReturnType<typeof useShellStore.getState>;
const shell = (cards: Card[]) =>
  ({ cards, cardIndex: 0, heldBackCardIds: [], records: [], thisMac: null }) as unknown as Shell;

const said = (query: string) =>
  sectionSearchRows(shell([PLAN]), query).map((row) => [row.label, row.context]);

it("lists the shown card's sections in reading order, each with its kind and telling apart two of one name", () => {
  expect(said("")).toEqual([
    ["What changes", "Heading, 1 of 2"],
    ["For the builder", "Folded section"],
    ["Storage format", "Folded section"],
    ["Which day ships it?", "Question"],
    ["What changes", "Heading, 2 of 2"],
  ]);
});

it("keeps the sections holding every typed word, in the name or the kind", () => {
  expect(said("format stor").map(([label]) => label)).toEqual(["Storage format"]);
  expect(said("question").map(([label]) => label)).toEqual(["Which day ships it?"]);
  expect(said("marker")).toEqual([]);
});

it("names the card and version each section was read on, and lists none with no card shown", () => {
  expect(sectionSearchRows(shell([PLAN]), "storage")[0]).toMatchObject({
    sectionCard: { id: "plan", version: "offer-1/life-1" },
    section: { kind: "fold", name: "Storage format", nth: 1, of: 1 },
  });
  expect(sectionSearchRows(shell([]), "")).toEqual([]);
});
