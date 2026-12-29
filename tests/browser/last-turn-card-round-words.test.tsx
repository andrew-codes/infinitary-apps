import type { ConversationPageRequest, ConversationRound } from "@shared/conversation";
import type { InvokeResponse } from "@shared/ipc";
import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { useShellStore } from "../../src/renderer/src/app/store";
import { fakeBridge } from "./bridge";
import { freshHome, subscribed } from "./freshHome";
import { APP_WINDOW, openSize, openWindow } from "./window";

/**
 * Intent: on a card round of the strip above the message box, the card's
 * name and the captain's words each end on a whole word at every width, in
 * both reading directions, and the working mark's arrival re-cuts them
 * (docs/composer.md, "The last turn"). Fixture: a line typed under a card,
 * its name and words both too long for the row, once in English and once
 * in Arabic that goes on in English. Failure: a line whose ellipsis follows
 * part of a word, or a row standing empty beside a line cut short.
 */

type Fixture = { title: string; you: string };

const FIXTURES: Fixture[] = [
  {
    title: "I'd test better examples of a slow backup before changing the schedule",
    you: "did we know how long last week's backup took without our new cache folder, and was the disk already this full?",
  },
  {
    title: "جدولان للنسخ الاحتياطي بانتظار اختيارك قبل نهاية الأسبوع القادم",
    you: "هل نعرف كم استغرق النسخ الاحتياطي without our new cache folder and the old disk that was already this full",
  },
];

function round(fixture: Fixture): ConversationRound {
  return {
    id: "reply-backup-report",
    at: Date.now() - 60_000,
    kind: "reply",
    card: {
      id: "card-backup-report",
      title: fixture.title,
      presentation: "decision",
      taskKey: "INF-12",
    },
    you: fixture.you,
    answer: null,
  };
}

function ellipsisWidth(node: HTMLElement): number {
  const probe = document.createElement("span");
  probe.textContent = "…";
  const style = getComputedStyle(node);
  probe.style.font = style.font;
  probe.style.letterSpacing = style.letterSpacing;
  probe.style.position = "fixed";
  probe.style.whiteSpace = "pre";
  document.body.append(probe);
  const width = probe.getBoundingClientRect().width;
  probe.remove();
  return width;
}

type Piece = { text: string; near: number; far: number; shown: number; of: number };

/**
 * What a line draws, read off the page's layout along its reading direction.
 * The browser hides each character that no longer fits beside the ellipsis
 * (`text-overflow: ellipsis`), wherever it sits in the line's visual order,
 * so a word of the other direction, or its closing mark, can show at one
 * end and be hidden at the other. Each word is split into the pieces drawn
 * side by side, each with its near and far edge from the line's start and
 * how many of its characters are drawn. The characters are read with the
 * line clipped instead, since the browser places the ones the ellipsis hides
 * elsewhere.
 */
function drawn(node: HTMLElement) {
  const text = node.firstChild;
  if (!(text instanceof Text)) throw new Error("The words are not one text");
  const box = node.getBoundingClientRect();
  const rtl = getComputedStyle(node).direction === "rtl";
  const along = (x: number) => (rtl ? box.right - x : x - box.left);
  const range = document.createRange();
  const room = box.width - ellipsisWidth(node) + 0.01;
  const pieces: Piece[] = [];
  let farthest = 0;
  const overflow = node.style.textOverflow;
  node.style.textOverflow = "clip";
  try {
    for (const match of text.data.matchAll(/\S+/g)) {
      const characters: { near: number; far: number }[] = [];
      for (let at = match.index; at < match.index + match[0].length; ) {
        const next = at + ((text.data.codePointAt(at) ?? 0) > 0xffff ? 2 : 1);
        range.setStart(text, at);
        range.setEnd(text, next);
        const { left, right } = range.getBoundingClientRect();
        characters.push({
          near: Math.min(along(left), along(right)),
          far: Math.max(along(left), along(right)),
        });
        at = next;
      }
      characters.sort((one, other) => one.near - other.near);
      let piece: Piece | null = null;
      for (const character of characters) {
        farthest = Math.max(farthest, character.far);
        if (!piece || character.near > piece.far + 1) {
          piece = { text: match[0], near: character.near, far: character.far, shown: 0, of: 0 };
          pieces.push(piece);
        }
        piece.far = Math.max(piece.far, character.far);
        piece.of++;
        if (character.far <= room) piece.shown++;
      }
    }
  } finally {
    node.style.textOverflow = overflow;
  }
  return { cut: farthest > box.width + 0.5, pieces, box: box.width };
}

/** Why the line fails a whole-word cut, or null when it ends on a whole word. */
function partWord(node: HTMLElement): string | null {
  const line = drawn(node);
  if (!line.cut) return null;
  const part = line.pieces.find((piece) => piece.shown > 0 && piece.shown < piece.of);
  // Only a first word too wide for the row is cut part way.
  const anyWhole = line.pieces.some((piece) => piece.shown === piece.of);
  return part && anyWhole ? `cut inside ${JSON.stringify(part.text)}` : null;
}

/** The room the next word and its gap need on a cut line: what showing one more word takes. */
function nextWordNeed(node: HTMLElement): number {
  const line = drawn(node);
  if (!line.cut) return 0;
  const shown = line.pieces.filter((piece) => piece.shown === piece.of);
  const shownFar = Math.max(0, ...shown.map((piece) => piece.far));
  const hidden = line.pieces.filter((piece) => piece.shown === 0 && piece.near >= shownFar - 0.5);
  const next = hidden.sort((a, b) => a.near - b.near)[0];
  return next ? next.far - shownFar : 0;
}

function rowParts() {
  const row = document.querySelector<HTMLElement>(
    "[data-last-turn] [data-card-round='reply'] .row.you",
  );
  const name = row?.querySelector<HTMLElement>("[data-last-turn-card]");
  const bubble = row?.querySelector<HTMLElement>("[data-last-turn-bubble='you']");
  const nameWords = name?.querySelector<HTMLElement>("[data-last-turn-words]");
  const youWords = bubble?.querySelector<HTMLElement>("[data-last-turn-words]");
  if (!row || !name || !bubble || !nameWords || !youWords)
    throw new Error("The strip draws no card round with a name and words");
  return { row, name, bubble, nameWords, youWords };
}

/**
 * Whether the row draws both lines on whole words and leaves no room either
 * line could show one more word in, or what is wrong.
 */
function rowReading(): string {
  const { row, name, bubble, nameWords, youWords } = rowParts();
  const faults = [
    ["name", partWord(nameWords)],
    ["words", partWord(youWords)],
  ].filter(([, fault]) => fault !== null);
  if (faults.length > 0) return faults.map(([who, fault]) => `${who} ${fault}`).join("; ");
  // The working mark's auto margin takes the row's free room, so its box is left out.
  let used = 0;
  for (const child of row.children) {
    if (!(child instanceof HTMLElement) || child.matches("[data-last-turn-card-working]")) {
      if (child instanceof HTMLElement) used += child.getBoundingClientRect().width;
      continue;
    }
    const style = getComputedStyle(child);
    used +=
      child.getBoundingClientRect().width +
      Number.parseFloat(style.marginInlineStart) +
      Number.parseFloat(style.marginInlineEnd);
  }
  const free = row.clientWidth - used;
  const need = nextWordNeed(nameWords) + nextWordNeed(youWords) + 1;
  const width = row.clientWidth;
  const growth = [
    ["name", nameWords, width * 0.45 - name.getBoundingClientRect().width],
    ["words", youWords, width * 0.75 - bubble.getBoundingClientRect().width],
  ] as const;
  for (const [who, words, cap] of growth) {
    if (drawn(words).cut && Math.min(free, cap) > need)
      return `${who} cut short with ${Math.min(free, cap).toFixed(1)}px of the row empty`;
  }
  return "whole words";
}

// About 600 rows, each drawn resting and working.
test("a card round's name and words end on whole words at every width, with or without the working mark, in both reading directions", async () => {
  const home = subscribed(freshHome());
  const prefs = home["inf:shell:preferences"] as InvokeResponse<"inf:shell:preferences">;
  const bridge = fakeBridge(home);
  let fixture = FIXTURES[0] as Fixture;
  bridge.answer("inf:conversation:thread", (request?: ConversationPageRequest) => ({
    rounds: [round(fixture)].slice(0, request?.limit),
    more: false,
  }));
  await openSize();
  await openWindow(bridge);
  // The window hears events only once it has drawn, so the row comes first.
  await expect
    .poll(() => document.querySelector("[data-last-turn-card]")?.textContent)
    .toBe(fixture.title);

  let cuts = 0;
  for (const each of FIXTURES) {
    fixture = each;
    await useShellStore.getState().loadStripPage();
    await expect
      .poll(() => document.querySelector("[data-last-turn-card]")?.textContent)
      .toBe(each.title);
    for (const [language, direction] of [
      ["en", "ltr"],
      ["ar", "rtl"],
    ] as const) {
      bridge.push("inf:shell:preferences", {
        ...prefs,
        appearance: { ...prefs.appearance, language },
      });
      await expect.poll(() => document.documentElement.dir).toBe(direction);
      for (let width = 1600; width >= APP_WINDOW.width / 3; width -= 16) {
        await page.viewport(width, APP_WINDOW.height);
        await expect.poll(() => window.innerWidth).toBe(width);
        const where = `${language}, "${each.title.slice(0, 12)}…", a ${width}px page`;
        await expect.poll(rowReading, { message: `${where}, resting` }).toBe("whole words");
        // The mark arrives with no change of width, and the row is cut again.
        bridge.push("inf:event", { type: "firstmate_state", busy: true });
        await expect
          .poll(() => document.querySelector("[data-last-turn-card-working]"))
          .not.toBeNull();
        await expect.poll(rowReading, { message: `${where}, working` }).toBe("whole words");
        const { nameWords, youWords } = rowParts();
        if (drawn(nameWords).cut) cuts++;
        if (drawn(youWords).cut) cuts++;
        expect(nameWords.textContent, "the name keeps all its words").toBe(each.title);
        expect(youWords.textContent, "the line keeps all its words").toBe(each.you);
        bridge.push("inf:event", { type: "firstmate_state", busy: false });
        await expect.poll(() => document.querySelector("[data-last-turn-card-working]")).toBeNull();
      }
    }
  }
  expect(cuts, "the sweep cuts the lines").toBeGreaterThan(100);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
}, 180_000);
