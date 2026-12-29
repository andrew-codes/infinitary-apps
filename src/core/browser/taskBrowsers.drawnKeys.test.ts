import { describe, expect, it } from "vitest";
import recorded from "../../../tests/fixtures/drawn-keys/reading.json";
import { HEX_DIGITS, madeUpKeys } from "../../../tests/helpers/madeUpKeys";
import { type FakePage, harness } from "../../../tests/helpers/taskBrowserStandIn";
import { hostNodes } from "../../../tests/helpers/typedNamesPage";

/**
 * Once the captain has held a page, no picture is taken while the page draws
 * a key as text, whether or not the outline can read it
 * (docs/task-browser.md, "A signed-in page"). INF-17778: a key hidden from
 * screen readers, or behind an open dialog, was photographed. The page is one
 * that shows a new key under its label, recorded from the built-in engine
 * with the key hidden from screen readers and, apart, with a dialog open over
 * it. Which text the engine draws is
 * tests/e2e/task-browser-drawn-typed.spec.ts's.
 */

/** What stands for the key in the recording, so no file holds one. */
const PLACE = "K".repeat(32);
/** Hexadecimal, so only the label beside it tells it from an id. */
const KEY = madeUpKeys(17_778)(32, HEX_DIGITS);

type Shown = "hidden" | "dialog";

async function photographed(shown: Shown, words: string, { held = true, framed = false } = {}) {
  const page = JSON.parse(JSON.stringify(recorded[shown]).replaceAll(PLACE, words));
  const h = harness();
  const browser = h.browsers.forTask("t1");
  await browser.navigate({ url: "https://keys.example/" });
  const handle = { session: h.browsers.session, generation: 1 };
  if (held) {
    await h.browsers.takeControl("t1", handle);
    await h.browsers.returnControl("t1", handle);
  }
  const fake = h.pages[0] as FakePage;
  fake.nodeList = await hostNodes(page, { framed });
  const read = await browser.inspect({ full: true });
  const shot = await browser.capture({ reason: "show the key was made" });
  return { read, shot, effects: fake.effects };
}

describe('a picture of a key the outline cannot read (docs/task-browser.md, "A signed-in page")', () => {
  it.each<[string, Shown, boolean]>([
    ["hidden from screen readers under a label they read", "hidden", false],
    ["behind an open dialog", "dialog", false],
    ["behind an open dialog in a frame from another site", "dialog", true],
  ])(
    "is not taken of one %s, and the refusal says why without the key",
    async (_, shown, framed) => {
      const { read, shot, effects } = await photographed(shown, KEY, { framed });
      expect(shot.text).toContain("Did not photograph the page");
      expect(shot.text).toContain("a key your outline does not list");
      expect(read.text + shot.text).not.toContain(KEY);
      expect(effects).not.toContain("capture");
    },
  );

  it("is taken when what the outline cannot read is no key", async () => {
    for (const shown of ["hidden", "dialog"] as const) {
      const { shot } = await photographed(shown, "Made on 24 December, ends in 2027");
      expect(shot.image).toBeDefined();
    }
  });

  it("is taken of a page the captain never held", async () => {
    const { shot } = await photographed("dialog", KEY, { held: false });
    expect(shot.image).toBeDefined();
  });
});
