import { beforeAll, describe, expect, it } from "vitest";
import reading from "../../../tests/fixtures/drawn-typed/reading.json";
import { type FakePage, harness } from "../../../tests/helpers/taskBrowserStandIn";
import { hostNodes } from "../../../tests/helpers/typedNamesPage";
import type { BrowserNode } from "./outline";

/**
 * Once the captain has held a page, no picture is taken while the page draws
 * typed text, whether or not the outline can read the field
 * (docs/task-browser.md, "A signed-in page"). INF-17774: a card number in a
 * field hidden from screen readers was photographed. The page is a form
 * recorded from the built-in engine, before and after it opens a dialog that
 * takes every field out of the accessibility tree. Which fields the engine
 * draws is tests/e2e/task-browser-drawn-typed.spec.ts's.
 */

const DESK = "Pier 9 locker";
const CARD = "4111 0000 TYPED";
const NOTE = "ring twice";
const REASON = "show the payment step";

let form: BrowserNode[];
let dialog: BrowserNode[];
beforeAll(async () => {
  [form, dialog] = await Promise.all([hostNodes(reading.form), hostNodes(reading.dialog)]);
});

async function handedBack(shown: BrowserNode[]) {
  const h = harness();
  const browser = h.browsers.forTask("t1");
  await browser.navigate({ url: "https://pay.example/" });
  const page = h.pages[0] as FakePage;
  const handle = { session: h.browsers.session, generation: 1 };
  await h.browsers.takeControl("t1", handle);
  await h.browsers.returnControl("t1", handle);
  page.nodeList = shown;
  for (const { target } of shown) {
    if (target !== undefined) page.boxes.set(target, { x: 10, y: 10, width: 60, height: 30 });
  }
  return { browser, page };
}

describe('a picture of typed text the outline cannot read (docs/task-browser.md, "A signed-in page")', () => {
  it("is not taken, and the refusal says why without the text", async () => {
    const { browser, page } = await handedBack(dialog);
    const read = await browser.inspect({ full: true });
    expect(read.text).toContain('button "Back"');
    expect(read.text).not.toContain("textbox");
    for (const input of [{}, { fullPage: true }]) {
      const shot = await browser.capture({ ...input, reason: REASON });
      expect(shot.text).toContain("Did not photograph the page");
      expect(shot.text).toContain("a field your outline does not list");
      for (const typed of [DESK, CARD, NOTE]) expect(shot.text + read.text).not.toContain(typed);
    }
    expect(page.effects).not.toContain("capture");
  });

  it("is not taken when the page sits in a frame from another site", async () => {
    const { browser, page } = await handedBack(await hostNodes(reading.dialog, { framed: true }));
    const shot = await browser.capture({ reason: REASON });
    expect(shot.text).toContain("a field your outline does not list");
    expect(page.effects).not.toContain("capture");
  });

  it("is taken once the crewmate typed all of it, and not while one field is the captain's", async () => {
    const { browser, page } = await handedBack(form);
    const read = await browser.inspect({ full: true });
    const type = async (name: string, text: string) => {
      const ref = new RegExp(`textbox "${name}" \\[(g\\d+:e\\d+)\\]`).exec(
        read.text,
      )?.[1] as string;
      await browser.act({ action: "type", ref, text });
    };
    // No ref reaches the note, so the crewmate never typed it: this form leaves it empty.
    const note = dialog.flatMap((node) => node.drawnTyped ?? []).filter(isNote);
    expect(note).toHaveLength(1);
    const behind = dialog.map((node) =>
      node.drawnTyped
        ? { ...node, drawnTyped: node.drawnTyped.filter((each) => !isNote(each)) }
        : node,
    );
    await type("Desk", DESK);
    page.nodeList = behind;
    expect((await browser.capture({ reason: REASON })).image).toBeUndefined();
    page.nodeList = form;
    await type("Card", CARD);
    page.nodeList = behind;
    expect((await browser.capture({ reason: REASON })).image).toBeDefined();
  });

  it("is not taken while the engine gives no page snapshot to tell from", async () => {
    const { browser, page } = await handedBack(
      await hostNodes(reading.dialog, { snapshot: false }),
    );
    const shot = await browser.capture({ reason: REASON });
    expect(shot.text).toContain("the browser did not say whether a field on it holds text");
    expect(page.effects).not.toContain("capture");
  });

  // INF-17834, the review of INF-17774: a frame whose read failed was skipped, and the picture taken.
  it("is not taken while a frame on the page could not be read, unless the frame went away", async () => {
    const unread = await handedBack(
      await hostNodes(reading.dialog, { framed: true, frameFails: "still there" }),
    );
    const refused = await unread.browser.capture({ reason: REASON });
    expect(refused.text).toContain("the browser did not say whether a field on it holds text");
    expect(unread.page.effects).not.toContain("capture");
    const gone = await handedBack(
      await hostNodes(reading.dialog, { framed: true, frameFails: "gone" }),
    );
    expect((await gone.browser.capture({ reason: REASON })).image).toBeDefined();
  });
});

function isNote(each: unknown): boolean {
  return (each as { text?: string }).text === NOTE;
}
