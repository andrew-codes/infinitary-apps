import { beforeAll, expect, test, vi } from "vitest";
import { commands } from "vitest/browser";
import { type CardNote, cardNoteSchema } from "../../src/shared/cardNotes";
import { withNoteWhere } from "../../src/shared/cardNoteWhere";
import { SETTLE_FACTS_OPEN } from "../../src/shared/cards";

/**
 * Intent: the captain, on the iPhone app: "selecting some text in a card and then press annotate no longer works -
 * doesn't do anything" (INF-19245). The phone's menu offers Annotate on any selected words, so any words selected in a
 * card, but those in a field the person types in, open a note holding exactly them. The phone's own card page
 * (`cardHost.ts`) mounts each body in this page beside a stand-in for the phone's native code, and each case selects
 * words in the drawn frame and asks as the menu does.
 */

/** The reported card's shape: a lead, a boxed panel of rows, an old and new wording, a list in a fold and the fact strip. */
const BODY =
  "<p>You asked to move intake to GitHub sooner. <strong>I recommend letting it read now.</strong></p>\n" +
  '<div class="inf-panel"><div class="inf-row"><span><strong>Older items waiting to be read</strong><br>' +
  '<span class="inf-muted">In nine reading tasks</span></span><span class="inf-mono">116</span></div>' +
  '<div class="inf-row"><span><strong>Issues handed over today</strong></span><span class="inf-mono">11</span></div></div>' +
  "Words in no element <em>at all</em>\n" +
  "<style>.quiet { color: var(--fg-2) }</style><script>globalThis.harbour = 'never read';</script>" +
  "<div>A block of words <p>with a paragraph in it</p> and words after it</div>" +
  "<table><tbody><tr><td>Unit tests</td><td>Passed</td></tr></tbody></table>" +
  "<fieldset><legend>Start the reads?</legend><label><input type='radio' name='start' value='now'> Start now</label></fieldset>" +
  "<details open><summary>How this fits</summary><ul><li>Your four-task limit stays.</li></ul></details>" +
  `${SETTLE_FACTS_OPEN}<span>Checks passed</span></div>`;

const FRAME = { title: "Card body" };

let notes: CardNote[] = [];

/** Selects in the drawn body with `select`, and asks for Annotate. */
async function annotate(select: string): Promise<void> {
  notes = [];
  await commands.evaluateInFrame(FRAME, select);
  window.phoneCard.annotateSelection();
}

/** The runs of words a person can select, numbered in document order. */
const RUNS = `
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), runs = [];
  let node;
  while ((node = walk.nextNode()))
    if (node.data.trim() && !node.parentElement.closest("script,style")) runs.push(node);`;

// The page draws one body in its life, as the phone loads a new page for each, so the tests share one drawing.
beforeAll(async () => {
  let drawn = false;
  window.webkit = {
    messageHandlers: {
      cardHost: {
        postMessage: async (message) => {
          const { type, note } = message as { type: string; note?: unknown };
          if (type === "drawn") drawn = true;
          if (type === "annotate") notes.push(cardNoteSchema.parse(note));
          return null;
        },
      },
    },
  };
  await import("../../ios/Infinitary/CardRuntime/cardHost");
  await window.phoneCard.mount({
    body: BODY,
    theme: "light",
    fill: [],
    readOnly: false,
    actions: ["a"],
    width: "regular",
  });
  await vi.waitFor(() => {
    if (!drawn) throw new Error("the body never drew");
  });
  window.phoneCard.annotate({ mode: false, queued: [] });
});

test("words selected from any run of words to any later one open a note holding exactly them, which the host finds again", async () => {
  // The frame selects the next pair itself once the card script has read the last: a trip through the browser's driver
  // for each of the 190 took longer on a busy runner than one test may.
  const selected = (await commands.evaluateInFrame(
    FRAME,
    `() => {${RUNS}
      const pairs = runs.flatMap((_, from) => runs.slice(from).map((_, more) => [from, from + more]));
      const select = ([from, to]) => {
        const first = runs[from], last = runs[to], range = document.createRange();
        range.setStart(first, first.data.search(/\\S/));
        range.setEnd(last, last.data.trimEnd().length);
        getSelection().removeAllRanges(); getSelection().addRange(range);
      };
      let shown = 0;
      select(pairs[0]);
      addEventListener("message", function step(event) {
        if (event.data?.type !== "annotate-selection") return;
        if (++shown < pairs.length) select(pairs[shown]);
        else removeEventListener("message", step);
      });
      return pairs.map(([from, to]) => ({
        name: from + " to " + to,
        words: from === to ? runs[from].data.trim()
          : runs[from].data.trimStart() + runs.slice(from + 1, to).map((run) => run.data).join("") + runs[to].data.trimEnd(),
      }));
    }`,
  )) as { name: string; words: string }[];
  // Every pair of the 19 runs the body above writes, so a run the page stops drawing cannot leave the loop unseen.
  expect(selected.length).toBe(190);
  const wrong: string[] = [];
  for (const { name, words } of selected) {
    notes = [];
    window.phoneCard.annotateSelection();
    await vi.waitFor(() => expect(notes.length, `runs ${name}`).toBe(1), { interval: 1 });
    const [note] = withNoteWhere({ body: BODY }, notes);
    const bare = (text: string) => text.replace(/\s+/g, "");
    const found = note?.where?.found !== false;
    if (!note || !found || bare(note.excerpt) !== bare(words).slice(0, bare(note.excerpt).length))
      wrong.push(`${name}: ${JSON.stringify(note)} for ${words}`);
    else if (note.excerpt.length < 240 && bare(note.excerpt) !== bare(words))
      wrong.push(`${name}: cut short ${JSON.stringify(note)} for ${words}`);
  }
  expect(wrong).toEqual([]);
});

test("three presses on a paragraph above a boxed row note that paragraph alone, and Select all notes the card's words", async () => {
  await annotate(
    (() => {
      const range = document.createRange();
      range.setStart(document.querySelector("p")?.firstChild as Node, 0);
      // Where WebKit ends three presses on this paragraph: at the start of the next block, taking none of its words.
      range.setEnd(document.querySelector(".inf-row span") as Node, 0);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
    }).toString(),
  );
  await expect.poll(() => notes.length).toBe(1);
  expect(notes[0]?.excerpt).toBe(
    "You asked to move intake to GitHub sooner. I recommend letting it read now.",
  );
  expect(notes[0]?.span?.endPart).toBeUndefined();

  await annotate("() => { getSelection().selectAllChildren(document.body); }");
  await expect.poll(() => notes.length).toBe(1);
  expect(notes[0]?.excerpt).toMatch(/^You asked to move intake to GitHub sooner\./);
  expect(notes[0]?.excerpt).not.toContain("never read");
});

test("a queued note on a boxed row's words marks those words, and the author still finds them once the card is revised elsewhere", async () => {
  await annotate(
    "() => { getSelection().selectAllChildren(document.querySelector('.inf-row strong')); }",
  );
  await expect.poll(() => notes.length).toBe(1);
  const queued = notes;
  window.phoneCard.annotate({ mode: false, queued });
  await expect
    .poll(() =>
      commands.evaluateInFrame(
        FRAME,
        "() => [...(CSS.highlights.get('inf-point-queued') ?? [])].map(String)",
      ),
    )
    .toEqual(["Older items waiting to be read"]);

  const revised = BODY.replace("You asked to move", "On Friday you asked to move");
  expect(withNoteWhere({ body: revised }, queued)[0]?.where?.found).not.toBe(false);
  const reworded = BODY.replace("Older items waiting", "Newer items waiting");
  expect(withNoteWhere({ body: reworded }, queued)[0]?.where).toEqual({
    found: false,
    why: "gone",
  });
});
