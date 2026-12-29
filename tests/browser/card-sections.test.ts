import type { CardSection } from "@shared/cardSectionName";
import type { Card } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { type FakeBridge, fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { answerStack, bodyDrawn, cardBodyFrame, inCardBody, inShown, stageAtRest } from "./stack";
import { openWindow } from "./window";

/**
 * Formal verification, bounded check, the window's half (part
 * section-moves-desktop of INF-16689's approved plan; the call's half is
 * `src/core/call/voiceShowSection.bounded.test.ts`). The rule, from the plan:
 * a show-section move brings into view only the section that was named, on
 * the version of the card it was read on, "the first match inside that
 * section" is what is lit, and otherwise nothing moves.
 *
 * On the real window with the real card page: every section of a card holding
 * each kind of section, folds in folds, a fold inside a question, two
 * sections of one name and an earlier match of the same words outside the
 * section, each asked for with no words, with words it holds, and with words
 * only another section holds; and each asked for as it was read on another
 * version, on another card, as one more of its name than the card draws, and
 * a section the card's own styles hide inside a closed fold. The same holds
 * from the resting card list, whose lit row's card comes in front only for a
 * move that is not refused.
 */

const TITLE = "Where notes and markers are stored";
const lines = (count: number, words: string) =>
  Array.from({ length: count }, (_, i) => `<p>${words}, line ${i + 1}.</p>`).join("");

// "One row per marker" stands before every section and inside the storage one alone.
const BODY = `
<p>One row per marker, as the plan's first line says.</p>
${lines(8, "What the plan answers")}
<h2 id="changes">What changes</h2>${lines(8, "Each marker keeps its place")}
<details id="builder"><summary>For the <b>builder</b></summary>
  ${lines(6, "Read the store first")}
  <details id="storage"><summary>Storage format</summary>
    <p>One row per marker.</p>${lines(8, "The row keeps its card")}</details>
  <h3 id="migration">Migration</h3>${lines(8, "Older rows stay readable")}
  <h3 id="retired" style="display:none">Retired</h3>
</details>
<fieldset id="day"><legend>Which day ships it?</legend>
  <label><input type="radio" name="day" value="tue"> Tuesday</label>
  <label><input type="radio" name="day" value="thu"> Thursday</label>
  <details id="why"><summary>Why these days</summary>${lines(8, "Tuesday is quiet")}</details>
</fieldset>
<figure id="life" aria-label="A marker's life"><svg viewBox="0 0 750 300" width="100%"><text x="10" y="40">moved</text></svg></figure>
<h2 id="again">What changes</h2>${lines(40, "Nothing changes on the phone")}
`;

type Listed = { id: string; section: CardSection; opens: string[]; holds?: string };
const section = (kind: CardSection["kind"], name: string, nth = 1, of = 1): CardSection => ({
  kind,
  name,
  nth,
  of,
});
/** The card's sections as a person reads them: the folds each needs open, and words it holds. */
const SECTIONS: readonly Listed[] = [
  {
    id: "changes",
    section: section("heading", "What changes", 1, 2),
    opens: [],
    holds: "keeps its place, line 2",
  },
  {
    id: "builder",
    section: section("fold", "For the builder"),
    opens: ["builder"],
    holds: "store first, line 2",
  },
  {
    id: "storage",
    section: section("fold", "Storage format"),
    opens: ["builder", "storage"],
    holds: "one row per marker",
  },
  {
    id: "migration",
    section: section("heading", "Migration"),
    opens: ["builder"],
    holds: "stay readable, line 2",
  },
  {
    id: "day",
    section: section("question", "Which day ships it?"),
    opens: [],
    holds: "Thursday",
  },
  {
    id: "why",
    section: section("fold", "Why these days"),
    opens: ["why"],
    holds: "is quiet, line 2",
  },
  { id: "life", section: section("figure", "A marker's life"), opens: [] },
  {
    id: "again",
    section: section("heading", "What changes", 2, 2),
    opens: [],
    holds: "on the phone, line 2",
  },
];
/** Words standing in the card's opening alone, outside every section. */
const OUTSIDE = "as the plan's first line says";

const CARD = "card-sections";
const OTHER = "card-other";
const VERSION = "offer-1/life-1";

type Page = { open: string[]; lit: { words: string; inside: string[] } | null };

/** The folds open in the card's page, and the words lit there with every section element holding them. */
const pageNow = () =>
  inCardBody(TITLE, (): Page => {
    const range = [...(CSS.highlights.get("inf-find-current") ?? [])][0] as Range | undefined;
    const inside: string[] = [];
    for (let at = range?.startContainer.parentElement ?? null; at; at = at.parentElement)
      if (at.id) inside.push(at.id);
    // A highlight may hold static ranges, which cannot say their own words.
    const words = range ? document.createRange() : null;
    if (range && words) {
      words.setStart(range.startContainer, range.startOffset);
      words.setEnd(range.endContainer, range.endOffset);
    }
    return {
      open: [...document.querySelectorAll("details")].filter((d) => d.open).map((d) => d.id),
      lit: words ? { words: words.toString(), inside } : null,
    };
  });

const scroller = () => inShown("[data-card-body]");

/** How far below the top of the card's sight the element stands, in the window's pixels. */
async function below(id: string): Promise<number> {
  const top = await inCardBody(
    TITLE,
    (target: string) => document.getElementById(target)?.getBoundingClientRect().top ?? null,
    id,
  );
  const frame = cardBodyFrame(TITLE)?.getBoundingClientRect();
  if (top === null || !frame) throw new Error(`the card's page drew no ${id}`);
  return frame.top + top - scroller().getBoundingClientRect().top;
}

/** The card as it opens: every fold closed, at its top. */
async function atRest(): Promise<void> {
  await inCardBody(TITLE, () => {
    for (const fold of document.querySelectorAll("details")) fold.open = false;
  });
  // A wheel ends a move still on its last frame, which would take the card back there.
  scroller().dispatchEvent(new WheelEvent("wheel"));
  scroller().scrollTop = 0;
  await expect.poll(async () => (await pageNow()).open).toEqual([]);
  await expect.poll(() => scroller().scrollTop).toBe(0);
}

async function openCard(): Promise<{ bridge: FakeBridge; card: Card }> {
  const home = subscribed(
    await seededHome({ title: TITLE, body: BODY, lifecycleId: "life-1", offerId: "offer-1" }),
  );
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  await page.viewport(1280, 720);
  await openWindow(bridge);
  await bodyDrawn(TITLE);
  await stageAtRest();
  const card = (home["inf:cards:list"] as Card[]).find((each) => each.id === CARD);
  if (!card) throw new Error("the seeded home read no card");
  return { bridge, card };
}

type Show = typeof import("../../src/renderer/src/cards/cardSection").showCardSection;

/** Every section, by every kind of words, and by every reading that is not the card in front. */
async function sweeps(showCardSection: Show): Promise<void> {
  const as = { cardId: CARD, version: VERSION };
  for (const { id, section: named, opens, holds } of SECTIONS) {
    for (const words of [undefined, holds, OUTSIDE]) {
      if (words === undefined && holds === undefined) continue;
      const where = `${id}, words ${words}`;
      await atRest();
      const lit = words !== undefined && words === holds;
      expect(
        await showCardSection({ ...as, section: named, ...(words ? { words } : {}) }),
        where,
      ).toEqual({ shown: true, ...(words ? { words: lit ? "lit" : "missing" } : {}) });
      // The space a move leaves over what it brings into view is `--space-6`, 32 pixels.
      await expect.poll(async () => Math.round(await below(id)), { message: where }).toBe(32);
      const now = await pageNow();
      expect(now.open.toSorted(), where).toEqual(opens.toSorted());
      if (lit) {
        expect(now.lit?.words.toLowerCase(), where).toBe(words.toLowerCase());
        const heading = named.kind === "heading";
        // A heading holds none of the words under it, so only its own fold is an element around them.
        expect(now.lit?.inside, where).toEqual(expect.arrayContaining(heading ? opens : [id]));
      } else expect(now.lit, where).toBeNull();
    }

    await atRest();
    const refused = [
      [{ ...as, version: "offer-0/life-1", section: named }, "changed"],
      [{ ...as, version: undefined, section: named }, "changed"],
      [{ ...as, cardId: OTHER, section: named }, "changed"],
      [{ ...as, section: { ...named, nth: named.of + 1, of: named.of + 1 } }, "changed"],
      [{ ...as, section: section("heading", "Retired") }, "not-drawn"],
    ] as const;
    for (const [wanted, why] of refused)
      expect(await showCardSection({ ...wanted, words: "one row per marker" })).toEqual({
        shown: false,
        why,
      });
    expect(scroller().scrollTop, `${id} refused`).toBe(0);
    expect(await pageNow(), `${id} refused`).toEqual({ open: [], lit: null });
  }
}

async function goesDarkOnAKey(showCardSection: Show): Promise<void> {
  await showCardSection({
    cardId: CARD,
    version: VERSION,
    section: section("fold", "Storage format"),
    words: "one row per marker",
  });
  expect((await pageNow()).lit).not.toBeNull();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));
  await expect.poll(async () => (await pageNow()).lit).toBeNull();
}

const resting = () => document.querySelector("[data-card-list-resting]") !== null;

/** The list view with its list at rest, the plan's row lit and its card drawn unseen behind it. */
async function listAtRest(bridge: FakeBridge, card: Card): Promise<void> {
  await atRest();
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  // The list rests only over more than one card.
  bridge.push("inf:cards", [card, { ...card, id: OTHER, title: "The weekly report is ready" }]);
  await expect.poll(() => useShellStore.getState().cards.length).toBe(2);
  useShellStore.setState({ cardView: "list", listOpen: false });
  await expect.poll(resting).toBe(true);
  await stageAtRest();
}

/**
 * A call's voice is told of the lit row's card and command search lists its
 * sections, so a move from the resting list opens that card; one refused
 * leaves the list, and command search says why aloud too.
 */
async function fromTheRestingList(
  showCardSection: Show,
  bridge: FakeBridge,
  card: Card,
): Promise<void> {
  const storage = section("fold", "Storage format");
  const as = { cardId: CARD, version: VERSION, words: "one row per marker" };
  await listAtRest(bridge, card);
  for (const [wanted, why] of [
    [{ ...as, version: "offer-0/life-1", section: storage }, "changed"],
    [{ ...as, section: section("heading", "Retired") }, "not-drawn"],
  ] as const) {
    expect(await showCardSection(wanted)).toEqual({ shown: false, why });
    expect(resting(), why).toBe(true);
    expect(await pageNow(), why).toEqual({ open: [], lit: null });
  }
  expect(await showCardSection({ ...as, section: storage })).toEqual({ shown: true, words: "lit" });
  expect(resting()).toBe(false);
  await expect.poll(async () => Math.round(await below("storage"))).toBe(32);
  expect((await pageNow()).lit?.inside).toContain("storage");

  await listAtRest(bridge, card);
  const { openCommandSearch } = await import("../../src/renderer/src/app/shellCommands");
  openCommandSearch("sections");
  const dialog = page.getByRole("dialog", { name: m.shellSectionSearchLabel(), exact: true });
  const field = dialog.getByRole("combobox");
  await userEvent.fill(field, "Retired");
  await userEvent.keyboard("{Enter}");
  await expect
    .element(dialog.getByRole("status"))
    .toHaveTextContent(`Retired: ${m.refuseTheCardDoesNotShowSection()}`);
  expect(resting()).toBe(true);
  await userEvent.fill(field, "Storage format");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => dialog.query()).toBeNull();
  expect(resting()).toBe(false);
  await expect.poll(async () => Math.round(await below("storage"))).toBe(32);
}

/** Find opened from the card's menu or a key pressed in its page, neither of which the window hears as a key. */
async function givesWayToFind(showCardSection: Show): Promise<void> {
  await atRest();
  const { closeCardFind, openCardFind, setCardFindWords } = await import(
    "../../src/renderer/src/cards/cardFind"
  );
  // In sight where the move ends, so Find has nothing to scroll to.
  setCardFindWords("row keeps its card, line 1");
  await showCardSection({
    cardId: CARD,
    version: VERSION,
    section: section("fold", "Storage format"),
    words: "one row per marker",
  });
  await expect.poll(async () => Math.round(await below("storage"))).toBe(32);
  await stageAtRest();
  openCardFind(true);
  await expect.poll(async () => (await pageNow()).lit?.words).toBe("row keeps its card, line 1");
  // Find reads the card again as it redraws, which would paint over a clear: what the key asks of the page is what counts.
  const { FrameController } = await import("../../src/renderer/src/plugins/frames/frameController");
  const marks = vi.spyOn(FrameController.prototype, "findMark");
  try {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));
    expect(marks).not.toHaveBeenCalled();
  } finally {
    marks.mockRestore();
  }
  closeCardFind();
  await expect.poll(async () => (await pageNow()).lit).toBeNull();
}

/** The card's next version, with a section of the same name, reaches the window while its page is finding the section. */
async function revisedMidway(showCardSection: Show, bridge: FakeBridge, card: Card): Promise<void> {
  await atRest();
  const { FrameController } = await import("../../src/renderer/src/plugins/frames/frameController");
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  const find = FrameController.prototype.findSection;
  const held = vi
    .spyOn(FrameController.prototype, "findSection")
    .mockImplementation(async function (this: InstanceType<typeof FrameController>, ...asked) {
      const answer = await find.apply(this, asked);
      // The next version, with a section of the same name, reaches the window before the answer does.
      bridge.push("inf:cards", [{ ...card, offerId: "offer-2" }]);
      await expect.poll(() => useShellStore.getState().cards[0]?.offerId).toBe("offer-2");
      return answer;
    });
  try {
    const shown = await showCardSection({
      cardId: CARD,
      version: VERSION,
      section: section("fold", "Storage format"),
      words: "one row per marker",
    });
    expect(shown).toEqual({ shown: false, why: "changed" });
    expect(held).toHaveBeenCalledTimes(1);
    await stageAtRest();
    expect(scroller().scrollTop).toBe(0);
    expect((await pageNow()).lit).toBeNull();
  } finally {
    held.mockRestore();
  }
}

test("only the named section of the version it was read on comes to the top, with only its own words lit until a key", async () => {
  const { bridge, card } = await openCard();
  const { showCardSection } = await import("../../src/renderer/src/cards/cardSection");
  await sweeps(showCardSection);
  await goesDarkOnAKey(showCardSection);
  await givesWayToFind(showCardSection);
  await fromTheRestingList(showCardSection, bridge, card);
  await revisedMidway(showCardSection, bridge, card);
}, 120_000);
