import type { KnowledgeDirectionHeard, KnowledgeDirectionRow } from "@shared/knowledge";
import { decode, encode } from "@toon-format/toon";
import { describe, expect, it } from "vitest";
import { readDirections } from "../../../tests/helpers/contextReader";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { directionsTable, renderDirections } from "./directions";

/**
 * The captain, on INF-16813's plan: "need to make sure after compact the first mate still has at
 * least the same instructions as a fresh new session". The rule, over seeded sets of directions:
 *
 * Every standing direction reads from the table after a fold with the id, scope, origin,
 * authority, heard and text it was saved with, and so do its project, revision and until; the
 * rules above the rows are the ones a new session reads.
 */

const SEED = 16820;
const CASES = 400;

const FROM: KnowledgeDirectionHeard["from"][] = [
  "turn",
  "card",
  "crewmate-tab",
  "standing",
  "window",
];
/** Pieces real directions are made of, with the ones a table's syntax could take for its own. */
const PIECES = [
  "In Harbor, squash-merge every pull request.",
  'The captain\'s words: "never retry one".',
  "1. A fix for a broken main; 2. Tests added, never skipped.",
  "app-store/manifests/<version>.json",
  "a, b, c",
  "key: value",
  "- first",
  "\nA second line.",
  "\ttabbed",
  "back\\slash \\n",
  "[3]{id,text}:",
  "| cell |",
  "Größe, 潮汐表 🌊",
  "false",
  "null",
  "042",
  " ",
  "#",
];

function directions(seed: number): KnowledgeDirectionRow[] {
  const next = seededRandom(seed);
  const maybe = () => next() < 0.5;
  return Array.from({ length: Math.floor(next() * 6) }, (_, n) => {
    const origin = pickFrom(next, ["captain-turn", "firstmate"] as const);
    const words = Array.from({ length: 1 + Math.floor(next() * 5) }, () => pickFrom(next, PIECES));
    const heard: KnowledgeDirectionHeard = {
      from: pickFrom(next, FROM),
      ...(maybe() ? { card: pickFrom(next, ["card-squash", "false", "7"]) } : {}),
      ...(maybe() ? { title: "Squash or merge?" } : {}),
      ...(maybe() ? { task: pickFrom(next, ["HAR-12", "12"]) } : {}),
    };
    return {
      id: pickFrom(next, ["squash", "780ab4e0", "0042"]) + n,
      kind: "direction",
      text: words.join(maybe() ? " " : ""),
      scope: pickFrom(next, ["b3483155", "42390e91", "everywhere"]),
      scopeName: pickFrom(next, ["harbor", "Everywhere", "tide, and lab"]),
      origin,
      authority: origin === "captain-turn" ? "instruction" : "advice",
      revision: 1 + Math.floor(next() * 12),
      updatedAt: 1_762_400_000_000,
      ...(maybe() ? { heard } : {}),
      ...(maybe() ? { until: { taskId: "t1", key: "HAR-9" } } : {}),
    } as KnowledgeDirectionRow;
  });
}

describe("the standing directions after a fold", () => {
  it("reads back every field and word of every direction, under the same rules", () => {
    for (let n = 0; n < CASES; n += 1) {
      const saved = directions(SEED + n);
      const { directions: sent } = decode(encode({ directions: directionsTable(saved) })) as {
        directions: unknown;
      };
      const read = readDirections(sent);
      expect(read.rows, `seed ${SEED + n}`).toEqual(
        saved.map((row) => ({
          id: `d:${row.id}`,
          scope: row.scope,
          project: row.scopeName,
          origin: row.origin,
          authority: row.authority,
          revision: row.revision,
          heard: row.heard
            ? {
                from: row.heard.from,
                ...(row.heard.card ? { card: row.heard.card } : {}),
                ...(row.heard.task ? { task: row.heard.task } : {}),
              }
            : false,
          ...(row.until ? { until: "HAR-9 is done" } : {}),
          text: row.text,
        })),
      );
      expect(read, `seed ${SEED + n}`).toEqual(readDirections(renderDirections(saved)));
    }
  });
});
