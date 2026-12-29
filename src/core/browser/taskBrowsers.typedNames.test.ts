import { beforeAll, describe, expect, it } from "vitest";
import { type FakePage, harness } from "../../../tests/helpers/taskBrowserStandIn";
import { TYPED, typedNamesNodes } from "../../../tests/helpers/typedNamesPage";
import type { BrowserNode } from "./outline";

/**
 * Text the captain typed into a field never reads back through the name of
 * what holds the field (docs/task-browser.md, "A signed-in page"). INF-17734:
 * the browser names a radio labelled `Other: [box]` by what was typed in the
 * box, so a password typed there read to the crewmate on the radio's line.
 * Every way a crewmate or Point at reads a page, over the host's reading of a
 * real one. That no other pairing of control, label and field leaks is
 * tests/e2e/task-browser-typed-names.spec.ts's, on the engine itself.
 */

let nodes: BrowserNode[];
let framed: BrowserNode[];
let unsnapped: BrowserNode[];
beforeAll(async () => {
  [nodes, framed, unsnapped] = await Promise.all([
    typedNamesNodes(),
    typedNamesNodes({ framed: true }),
    typedNamesNodes({ snapshot: false }),
  ]);
});

/** The page in a task's browser, with `handBack` once the captain held it and handed it back. */
async function opened({ handBack = true, shown = nodes } = {}) {
  const h = harness();
  const browser = h.browsers.forTask("t1");
  await browser.navigate({ url: "https://pay.example/" });
  const page = h.pages[0] as FakePage;
  const handle = { session: h.browsers.session, generation: 1 };
  if (handBack) await h.browsers.takeControl("t1", handle);
  page.nodeList = shown;
  for (const { target } of shown) {
    if (target !== undefined) page.boxes.set(target, { x: 10, y: 10, width: 60, height: 30 });
  }
  if (handBack) await h.browsers.returnControl("t1", handle);
  return { ...h, browser, page };
}

const typedIn = (text: string) => Object.values(TYPED).filter((typed) => text.includes(typed));

/** The outline's own lines, without their refs and their depth. */
const outlineOf = (text: string) =>
  text
    .slice(text.indexOf('heading "Confirm'))
    .split("\n")
    .filter((line) => !line.startsWith("What reads (value hidden)"))
    .map((line) => line.replace(/ \[g\d+:e\d+\]/, "").trim());

describe('typed text in the name of what holds it (docs/task-browser.md, "A signed-in page")', () => {
  it("reads each name with the site's own words, and the captain's text hidden in its place", async () => {
    const { browser } = await opened();
    const read = await browser.inspect({ full: true });
    expect(outlineOf(read.text)).toEqual([
      'heading "Confirm it is you" (level 1)',
      "form",
      'radio "Use my password: (value hidden)" (checked)',
      'text "Use my password:"',
      'textbox "Password, shown" (value hidden)',
      'radio "Use a code: (value hidden)" (not checked)',
      'text "Use a code:"',
      'textbox "Code" (value hidden)',
      'button "Leave a note (value hidden) for the desk"',
      'checkbox "Remind me in (value hidden) days" (not checked)',
      'text "Remind me in"',
      'spinbutton "Days" (value hidden)',
      'text "days"',
      'heading "Kept as (value hidden)" (level 2)',
      'text "Send it to"',
      'textbox "Desk" (value hidden)',
      // Named by the paragraph above it, and the heading by the button it holds.
      'button "Send it to (value hidden)"',
      'heading "Next: Send it to (value hidden)" (level 2)',
      // Its value is its own content, the typed part included.
      'combobox "Floor" (value hidden) (collapsed)',
      // Of a label the page does not show, the tree gives none of its words.
      'checkbox "(value hidden)" (not checked)',
      // The browser names this one by all the card holds, not by the card's own title.
      'group "Another day"',
      'textbox "Day" (value hidden)',
      'radio "Another day (value hidden)" (not checked)',
      // The tree has no node for the part that names this one, only for what is in it.
      'text "Meet at"',
      'textbox "Gate" (value hidden)',
      'checkbox "Meet at (value hidden)" (not checked)',
      // Named by a number and by a date typed in part, on parts the page hid since.
      'checkbox "(value hidden)" (not checked)',
      'checkbox "(value hidden)" (not checked)',
      'button "Continue"',
    ]);
    expect(typedIn(read.text)).toEqual([]);
  });

  it("reads them the same in a frame from another site, and with no page snapshot to read", async () => {
    const lines = async (shown: BrowserNode[]) => {
      const { browser } = await opened({ shown });
      return outlineOf((await browser.inspect({ full: true })).text);
    };
    const inFrame = await lines(framed);
    expect(inFrame).toHaveLength(29);
    expect(inFrame).toEqual(await lines(nodes));
    // Only the snapshot says what is in a part the tree has no node for.
    const unread = 'checkbox "(value hidden)" (not checked)';
    expect(await lines(unsnapped)).toEqual(
      inFrame.map((line) => (line.startsWith('checkbox "Meet at') ? unread : line)),
    );
  });

  it("never gives it to a search, a wait, a whole passage, an action's words or Point at", async () => {
    const { browser, browsers } = await opened();
    const said = async (answer: Promise<{ text: string }>) => (await answer).text;
    for (const typed of Object.values(TYPED)) {
      expect(await said(browser.inspect({ find: typed }))).toContain("No line holds");
      expect(await said(browser.inspect({ waitFor: typed }))).toContain("did not appear");
    }
    const read = await said(browser.inspect({ full: true }));
    const refs = [...read.matchAll(/^ *(?:radio|button|checkbox|combobox) .*\[(g\d+:e\d+)\]/gm)];
    expect(refs).toHaveLength(12);
    // What the captain's view says the crewmate did last names the control too.
    const did: string[] = [];
    for (const ref of refs.map((match) => match[1] as string)) {
      expect(typedIn(await said(browser.inspect({ ref })))).toEqual([]);
      const hovered = await said(browser.act({ action: "hover", ref }));
      expect(hovered).toContain("Hovered over");
      expect(typedIn(hovered)).toEqual([]);
      const fact = browsers.fact("t1");
      did.push((fact?.state === "open" && fact.did) || "");
    }
    expect(did).toContain('hovered over "Use my password: (value hidden)"');
    expect(typedIn(did.join("\n"))).toEqual([]);
    const shown = nodes.map((node) => ({
      ...node,
      onScreen: true,
      box: { x: 10, y: 10, width: 60, height: 30 },
    }));
    const pointed = await opened({ shown });
    const pointedAt = await pointed.browsers.places("t1");
    const places = pointedAt.ok ? pointedAt.places.map((place) => place.name) : [];
    expect(places).toContain("Use my password: (value hidden)");
    expect(typedIn(places.join("\n"))).toEqual([]);
  });

  it("takes no picture of a page whose only typed text sits inside a button", async () => {
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const whole = (node: BrowserNode): BrowserNode[] => [
      node,
      ...node.childIds.flatMap((id) => whole(byId.get(id) as BrowserNode)),
    ];
    const button = nodes.find((node) => node.role === "button") as BrowserNode;
    const { browser, page } = await opened({ shown: whole(button) });
    const shot = await browser.capture({ reason: "show the note" });
    expect(shot.text).toMatch(
      /theirs - button "Leave a note \(value hidden\) for the desk" \[g\d+:e\d+\]\./,
    );
    expect(page.effects).not.toContain("capture");
  });

  it("still reads what the crewmate typed itself, in the name as in the field", async () => {
    const { browser } = await opened();
    const read = await browser.inspect({ full: true });
    const ref = /spinbutton "Days" \[(g\d+:e\d+)\]/.exec(read.text)?.[1] as string;
    await browser.act({ action: "type", ref, text: TYPED.days });
    const after = outlineOf((await browser.inspect({ full: true })).text);
    expect(after).toContain('checkbox "Remind me in 30 days" (not checked)');
    expect(after).toContain('spinbutton "Days": "30"');
    expect(typedIn(after.join("\n"))).toEqual([TYPED.days]);
  });

  it("reads every name as the browser gives it on a page the captain never held", async () => {
    const { browser } = await opened({ handBack: false });
    const read = await browser.inspect({ full: true });
    expect(outlineOf(read.text)).toContain(`radio "Use my password: ${TYPED.password}" (checked)`);
    expect(typedIn(read.text)).toEqual(Object.values(TYPED));
  });
});
