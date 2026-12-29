/**
 * The first mate's card search (the approved plan for bringing up a card
 * from loose words: "each word matched in the card's title or its
 * task's title, newest first, paged"). Rule: reading every page of a
 * search lists exactly the cards, open or closed, whose title or task's
 * title holds every word, each once, newest first, whatever ties in when
 * the cards were made, whatever the page size and however few cards one
 * slice of the search reads. The expected list is worked out here from the
 * generated cards by plain string comparison, never by the query under test.
 */

import type { Card } from "@shared/cards";
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { mulberry32, pick } from "../../../tests/helpers/generatedCalls";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { searchCards } from "./cardSearch";
import { CardStore } from "./cardStore";

const SEED = 2865;
const CASES = 200;

/** Words from the card titles the plan's lab stack held, with case and a curly apostrophe. */
const WORDS = [
  "Reach",
  "audit",
  "export",
  "week’s",
  "pull",
  "request",
  "corners",
  "Keyring",
  "the",
];

const titleOf = (rng: () => number) =>
  Array.from({ length: 1 + Math.floor(rng() * 4) }, () => pick(rng, WORDS)).join(" ");

/** As the search reads a word: lowercase, a curly apostrophe as the plain one. */
const fold = (text: string) => text.toLowerCase().replace(/’/g, "'");

describe("card search pages", () => {
  it("list every matching card once, newest first, across every page and slice", async () => {
    const rng = mulberry32(SEED);
    for (let n = 0; n < CASES; n += 1) {
      const db = freshDatabase();
      const tasks = new TaskService({ db, strict: true, now: () => 1000 });
      const store = new CardStore(db);
      const taskTitles = new Map<string, string>();
      for (let t = 0; t < 3; t += 1) {
        const title = titleOf(rng);
        seedTask(tasks, { id: `task-${t}`, title, status: "running" });
        taskTitles.set(`task-${t}`, title);
      }
      const made: { id: string; title: string; taskId?: string; at: number }[] = [];
      const count = Math.floor(rng() * 12);
      for (let c = 0; c < count; c += 1) {
        const taskId = rng() < 0.7 ? `task-${Math.floor(rng() * 3)}` : undefined;
        // Few distinct times, so many cards tie on when they were made.
        const at = 1000 + Math.floor(rng() * 4);
        const card: Card = {
          id: `card-${String(Math.floor(rng() * 1000)).padStart(3, "0")}-${c}`,
          ...(taskId ? { taskId } : {}),
          author: "crewmate",
          priority: 30,
          title: titleOf(rng),
          meta: "crewmate 1",
          body: "<p>One question.</p>",
          actions: [{ id: "yes", label: "Yes", default: true }],
          status: "ready",
          createdAt: at,
        };
        store.upsert(card);
        if (rng() < 0.5) store.resolve(card.id, "yes");
        made.push({ id: card.id, title: card.title, ...(taskId ? { taskId } : {}), at });
      }
      const words = Array.from({ length: 1 + Math.floor(rng() * 2) }, () =>
        rng() < 0.5 ? pick(rng, WORDS).toUpperCase() : pick(rng, WORDS),
      );
      const limit = 1 + Math.floor(rng() * 4);
      const span = 1 + Math.floor(rng() * 5);

      const expected = made
        .filter((card) =>
          words.every(
            (word) =>
              fold(card.title).includes(fold(word)) ||
              fold(card.taskId ? (taskTitles.get(card.taskId) ?? "") : "").includes(fold(word)),
          ),
        )
        .sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
        .map((card) => card.id);

      const read: string[] = [];
      let before: { at: number; id: string } | undefined;
      for (let page = 0; page <= made.length; page += 1) {
        const rows = await searchCards(
          (slice) => store.searchSlice(slice),
          { words, limit, ...(before ? { before } : {}) },
          span,
        );
        read.push(...rows.map((row) => row.id));
        const last = rows.at(-1);
        if (rows.length < limit || !last) break;
        before = { at: last.createdAt, id: last.id };
      }
      expect({ n, words, limit, span, read }).toEqual({ n, words, limit, span, read: expected });
      db.close();
    }
  });
});
