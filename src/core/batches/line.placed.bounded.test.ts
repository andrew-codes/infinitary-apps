import { type BatchChange, type BatchRecord, EMPTY_BATCH_RECORD } from "@shared/batches";
import { expect, it } from "vitest";
import { carried, enqueue, toldPractice } from "./line";
import { freeOf } from "./lineBehind";

// Intent: INF-17171, the captain's answer on INF-17152's card, "Behind every change that fits".
// As two rules: a change that comes back from a rebuild goes behind every change then waiting, but
// those that wait for it, and reorders none of them that neither came back rebuilt nor was built on
// one that did, while one that joins later goes behind it in turn; and it never waits in a loop, so
// every change the line could carry before it came back is carried after.
// Bounded check: every line of a told change and up to three others, where each other waits for
// nothing, was built on any other one's version, or came back rebuilt over one, in every
// approval order, whatever order the rebuilt ones came back in.

type Link = { kind: "alone" } | { kind: "after" | "over"; on: number };

const id = (index: number) => `t-${index}`;
const TOLD = 0;

function linksOf(index: number, count: number): Link[] {
  const others = Array.from({ length: count }, (_, on) => on).filter((on) => on !== index);
  return [
    { kind: "alone" },
    ...others.flatMap((on): Link[] => [
      { kind: "after", on },
      { kind: "over", on },
    ]),
  ];
}

const product = <T>(choices: readonly (readonly T[])[]): T[][] =>
  choices.reduce<T[][]>(
    (all, next) => all.flatMap((row) => next.map((one) => [...row, one])),
    [[]],
  );

const permutations = (items: readonly number[]): number[][] =>
  items.length <= 1
    ? [[...items]]
    : items.flatMap((item) =>
        permutations(items.filter((other) => other !== item)).map((rest) => [item, ...rest]),
      );

function changeAt(index: number, link: Link, at: number, admitted: number): BatchChange {
  const head = `${index + 1}`.repeat(40);
  return {
    taskId: id(index),
    branch: `fm/${id(index)}`,
    head,
    title: `feat: ${id(index)}`,
    body: "",
    at,
    admitted,
    ...(link.kind === "after" ? { after: id(link.on), base: `fm/${id(link.on)}` } : {}),
    ...(link.kind === "over"
      ? {
          onBatch: {
            head: `${index + 1}a`.repeat(20),
            members: [{ taskId: id(link.on), head: `${link.on + 1}`.repeat(40) }],
          },
        }
      : {}),
  };
}

/** The changes whose link `starts`, and those built on one of them, directly or through another. */
function reached(links: readonly Link[], starts: (link: Link) => boolean): Set<string> {
  const found = new Set<number>();
  for (let grew = true; grew; ) {
    grew = false;
    for (const [index, link] of links.entries()) {
      if (index === TOLD || found.has(index) || link.kind === "alone") continue;
      if (starts(link) || found.has(link.on)) {
        found.add(index);
        grew = true;
      }
    }
  }
  return new Set([...found].map(id));
}

it("puts a change that comes back behind every change then waiting, and never in a loop", () => {
  let checked = 0;
  const wrong: string[] = [];
  for (let count = 2; count <= 4; count += 1) {
    const indexes = Array.from({ length: count }, (_, index) => index);
    const others = product(indexes.slice(1).map((index) => linksOf(index, count)));
    for (const order of permutations(indexes))
      for (const back of permutations(indexes.slice(1)))
        for (const rest of others) {
          const links: Link[] = [{ kind: "alone" }, ...rest];
          const changes = indexes.map((index) =>
            changeAt(index, links[index] as Link, order.indexOf(index), 100 + back.indexOf(index)),
          );
          const told = changes[TOLD] as BatchChange;
          const record: BatchRecord = changes.reduce(enqueue, EMPTY_BATCH_RECORD);
          const before = carried(record);
          // A line that already holds a loop is the loop note's to name.
          if (before.length < count) continue;
          // Rebuilt over its old version, a change waits for no newer one.
          const waiting = reached(links, (link) => link.kind === "after" && link.on === TOLD);
          const moves = reached(links, (link) => link.kind === "over");
          const free = freeOf(before, told, () => false);
          const members = free.map(({ taskId, head }) => ({ taskId, head }));
          const target = { on: "f".repeat(40), branch: "refs/infinitary/practice/1", members };
          const returned = {
            ...told,
            head: "e".repeat(40),
            admitted: 1_000,
            ...(members.length ? { onBatch: { head: target.on, members } } : {}),
          };
          const comeback = enqueue(toldPractice(record, told, target, 1).record, returned);
          const after = carried(comeback).map(({ taskId }) => taskId);
          const later = { ...told, taskId: "t-later", branch: "fm/t-later", at: 2_000 };
          const grown = carried(enqueue(comeback, { ...later, admitted: 2_000 }));
          checked += 1;
          const place = after.indexOf(told.taskId);
          const ahead = after.slice(0, place);
          const kept = before
            .map(({ taskId }) => taskId)
            .filter((taskId) => taskId !== told.taskId && !waiting.has(taskId));
          const ordinary = (ids: string[]) => ids.filter((taskId) => !moves.has(taskId)).join();
          if (
            after.length !== count ||
            grown.map(({ taskId }) => taskId).join() !== [...after, later.taskId].join() ||
            ahead.toSorted().join() !== kept.toSorted().join() ||
            ordinary(ahead) !== ordinary(kept)
          )
            wrong.push(JSON.stringify({ order, back, links, before: kept, after }));
        }
  }
  expect(wrong.slice(0, 5)).toEqual([]);
  expect(checked).toBe(35_250);
});
