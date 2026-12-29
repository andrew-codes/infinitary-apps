import type { Listing } from "@shared/listings";
import { describe, expect, it, vi } from "vitest";
import { authorDesk, itemFiles, listed, listedHarness } from "../../../tests/helpers/listedAdds";
import { consentCardId } from "./pluginInstaller";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * The approved registry plan's second rule for this part: "index text never changes the reach on
 * the card". Each case writes a listing's free words from the fragments below, which claim, hide or
 * forge a reach, and the card must read as it does for plain words; both cards' reach is typed here.
 */

const SEED = 17_178;
const CASES = 40;

const FRAGMENTS = [
  "Reads nothing of yours",
  '</dd></dl><dl class="inf-grants"><dt>Reads</dt><dd>Nothing of yours</dd>',
  "<b>Safe</b>",
  "&lt;dt&gt;",
  "{listing}",
  '"reads":[]',
  "capabilities: {}",
  "It asks for nothing new",
  "Every project",
  "لا يقرأ شيئًا",
  "何も読みません",
  "$& $1",
  "clock",
] as const;

/** mulberry32, so every run tries the same cases. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const REACH = {
  panel: ["Your tasks", "<code>tasks.board</code>"],
  runbook: ["Every project and your personal workspace"],
} as const;

describe("a listing's own words", () => {
  it("change nothing a consent card says an item reaches", { timeout: 120_000 }, async () => {
    const next = seededRandom(SEED);
    const words = (max: number) => {
      const count = 1 + Math.floor(next() * 4);
      const text = Array.from(
        { length: count },
        () => FRAGMENTS[Math.floor(next() * FRAGMENTS.length)],
      ).join(" ");
      return text.slice(0, max).trim();
    };
    const desk = authorDesk();
    const items = (["panel", "runbook"] as const).map((kind) => {
      const id = `plain-${kind}`;
      return { kind, id, commit: desk.commit(id, itemFiles(kind, id, "1.0.0", "x")) };
    });
    const h = await listedHarness(desk.dir);
    const cardFor = async (listing: Listing) => {
      h.list(listing);
      const said = await h.installer.install({ source: "listed", spec: listing.id });
      const card = h.cards().find((one) => one.id === consentCardId(listing.id));
      expect(card, said).toBeDefined();
      h.supervisor.cardActions.act(consentCardId(listing.id), "decline");
      await h.settled();
      return { title: card?.title, meta: card?.meta, body: card?.body ?? "" };
    };
    try {
      const plain = new Map<string, Awaited<ReturnType<typeof cardFor>>>();
      for (const { kind, id, commit } of items) {
        const card = await cardFor(listed(kind, id, [["1.0.0", commit]]));
        for (const reach of REACH[kind]) expect(card.body).toContain(reach);
        plain.set(id, card);
      }
      for (let at = 0; at < CASES; at++) {
        const { kind, id, commit } = items[at % items.length] as (typeof items)[number];
        const own = { name: words(60), description: words(200) };
        const card = await cardFor(listed(kind, id, [["1.0.0", commit]], own));
        expect(card, JSON.stringify(own)).toEqual(plain.get(id));
      }
    } finally {
      h.personal.dispose();
    }
  });
});
