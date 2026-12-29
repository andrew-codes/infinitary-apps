import type { PanelBatchRepo, PanelProps } from "@infinitary/contracts";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import BatchesDetails from "../../resources/runbooks/batches/panel/cards/details";
import panelCss from "../../resources/runbooks/batches/panel/panel.css?raw";
import { CARD_DRAG_MIN, CARD_SIZES } from "../../src/renderer/src/cards/cardGeometry";
import { panelStylesheet } from "../../src/renderer/src/plugins/frames/frameStylesheet";

// The panel's build reads its stylesheet as text (src/panels/stylesheet.d.ts);
// this page lays it out from the same file, read as text below.
vi.mock("../../resources/runbooks/batches/panel/panel.css", () => ({ default: "" }));

/**
 * The captain's ask "this list in the batches panel is super hard to read. can we properly design
 * this view?" (INF-16061), about the details card's changes waiting: each row said its state and
 * when it joins in one long sentence, repeated down the list. Each change's state, with its dot,
 * and when it joins a batch now stand in their own columns, under their headings, and a long title
 * wraps inside the card instead of pushing those columns out of it, down to the narrowest a card
 * is dragged, since a card's frame never scrolls sideways.
 *
 * Layer: the card component in a page with the panel's stylesheet, at the wide card's width and
 * the narrowest drag, with `batches.list` as a stand-in; the journey `tests/e2e/batch-panel-controls.spec.ts` reads the rows through
 * the real app.
 */

const at = new Date();
at.setHours(1, 3, 0, 0);

type Line = PanelBatchRepo["line"][number];
const change = (n: number, key: string, title: string, more: Partial<Line>): Line => ({
  taskId: `t-${n}`,
  key,
  title,
  at: n,
  afterKey: null,
  fix: false,
  ...more,
});

const repo: PanelBatchRepo = {
  repoId: "repo-1",
  name: "infinitary",
  projectId: null,
  place: "GitHub",
  gap: 180,
  nextBatchAt: at.getTime(),
  paused: null,
  line: [
    change(1, "INF-15566", "feat(cards): put aside and bring forward from every surface", {
      practice: "fits",
      afterKey: "INF-15565",
    }),
    change(
      2,
      "INF-15971",
      "Files command refuses the sign-ins and keys in a kept copy of the record",
      {
        practice: "waiting-repair",
        practiceAheadKey: "INF-15896",
      },
    ),
    change(3, "INF-15896", "fix(files): refuse the kept browser profiles in the app data folder", {
      practice: "rebuilding",
    }),
    change(
      4,
      "INF-16005",
      "fix(settings): keep the live voice check line after Settings opens again",
      {},
    ),
    change(5, "INF-15548", "test(call): score spoken card asks in the call replay", {
      practiceWaitsKey: "INF-15546",
      afterKey: "INF-15546",
    }),
    change(
      6,
      "INF-15617",
      "feat(forge): seal code-host sign-ins for the computer a first mate moves away from",
      {
        practice: "fits",
      },
    ),
  ],
  open: null,
  leftOut: [
    {
      taskId: "t-left",
      key: "INF-15902",
      title: "fix(voice): keep the call's words when the microphone changes",
      reason: "its checks failed in batch #1795",
      aheadKey: null,
      review: null,
      rejoins: false,
      alone: false,
    },
  ],
  finished: [],
};

let mounted: { host: HTMLElement; root: Root; style: HTMLStyleElement } | null = null;

afterEach(() => {
  mounted?.root.unmount();
  mounted?.host.remove();
  mounted?.style.remove();
  mounted = null;
});

function draw(width: number, shown: PanelBatchRepo = repo): HTMLElement {
  const style = document.createElement("style");
  style.textContent = `${panelStylesheet(true)}\n${panelCss}`;
  document.head.append(style);
  const host = document.createElement("div");
  host.style.inlineSize = `${width}px`;
  document.body.append(host);
  const root = createRoot(host);
  mounted = { host, root, style };
  let send: ((value: { repos: PanelBatchRepo[] }) => void) | null = null;
  const props = {
    id: "batches",
    reads: {
      subscribe: (name: string, ...rest: unknown[]) => {
        const listener = rest.find((each) => typeof each === "function");
        if (name === "batches.list") send = listener as typeof send;
        return () => {};
      },
    },
    point: {
      openTask: async () => true,
      showCard: async () => true,
      openSettings: async () => true,
    },
    view: { focusedProjectId: null, openTaskIds: [], shownTaskId: null },
  } as unknown as PanelProps;
  flushSync(() => root.render(<BatchesDetails {...props} />));
  flushSync(() => send?.({ repos: [shown] }));
  return host;
}

const left = (element: Element | null | undefined) => element?.getBoundingClientRect().left;
/** A cell's words with every space as one: a time's space before AM is narrow in newer ICU builds. */
const words = (element: Element | null | undefined) => element?.textContent?.replace(/\s+/gu, " ");

test("each waiting change's state and when it joins stand under their own headings, inside the card", () => {
  const host = draw(CARD_SIZES.wide);
  // Six wait, so the last stands under Show 1 more.
  const more = host.querySelector<HTMLButtonElement>('[data-batches-details-more^="more-line:"]');
  flushSync(() => more?.click());
  const table = host.querySelector<HTMLTableElement>("[data-batches-details-line] table");
  const heads = [...(table?.tHead?.rows[0]?.cells ?? [])];
  expect(heads.map((head) => head.textContent)).toEqual(["Change", "State", "Joins"]);
  const rows = [...(table?.tBodies[0]?.rows ?? [])];
  expect(
    rows.map((row) => [
      row.cells[0]?.textContent,
      row.cells[2]?.querySelector<HTMLElement>("[data-tone]")?.dataset.tone,
      row.cells[2]?.textContent,
      words(row.cells[3]),
    ]),
  ).toEqual([
    ["INF-15566", "ok", "Fits", "Right behind INF-15565"],
    ["INF-15971", "idle", "Waits for INF-15896’s repair", "1:03 AM"],
    ["INF-15896", "busy", "Rebuilding", "1:03 AM"],
    ["INF-16005", "ring", "Not checked yet", "1:03 AM"],
    ["INF-15548", "idle", "Waits for INF-15546", "Once checked"],
    ["INF-15617", "ok", "Fits", "1:03 AM"],
  ]);
  const [, state, joins] = heads;
  for (const row of rows) {
    expect(left(row.cells[2]?.firstElementChild)).toBe(left(state));
    expect(left(row.cells[3])).toBe(left(joins));
  }
  expect(table?.getBoundingClientRect().right).toBeLessThanOrEqual(
    host.getBoundingClientRect().right,
  );
});

// Intent: the captain's ask "why the 7 not checked stay not checked for a long time?" (INF-19268's
// approved plan, "Fit result shown"): each change's row says what its own try found, and the
// reason a change can't join wraps inside the narrowest card.
test("each tried change's row names what it clashes with or why it can't join, inside the narrowest card", () => {
  const host = draw(CARD_DRAG_MIN, {
    ...repo,
    line: [
      change(1, "INF-19341", "fix(batches): fit each change onto the tip", {
        practiceClashesKey: "INF-15546",
      }),
      change(2, "INF-19343", "feat(forge): read the checks once", {
        practiceRefused: "it changes nothing on the branch work goes into as it is now",
      }),
      change(3, "INF-19449", "perf(batches): push a batch sooner", { practiceTrying: true }),
    ],
  });
  const table = host.querySelector<HTMLTableElement>("[data-batches-details-line] table");
  const rows = [...(table?.tBodies[0]?.rows ?? [])];
  expect(
    rows.map((row) => [
      row.cells[2]?.querySelector<HTMLElement>("[data-tone]")?.dataset.tone,
      row.cells[2]?.textContent,
      words(row.cells[3]),
    ]),
  ).toEqual([
    ["warn", "Clashes with INF-15546", "Once rebuilt"],
    ["warn", "Can’t join: it changes nothing on the branch work goes into as it is now", ""],
    ["busy", "Being tried now", "1:03 AM"],
  ]);
  expect(rows[0]?.cells[2]?.querySelector(".fm-batches-details-whole")?.textContent).toBe(
    "INF-15546",
  );
  expect(table?.getBoundingClientRect().right).toBeLessThanOrEqual(
    host.getBoundingClientRect().right,
  );
});

// The same plan's "why it can't join": most reasons are longer than the card, and many name a
// 40-character commit id, in a waiting change's row and in a left-out one's.
test.each([CARD_SIZES.wide, CARD_DRAG_MIN])(
  "a long reason that names a commit wraps inside a %ipx card, beside a readable title",
  (width) => {
    const reason =
      "the parent merged separately at ce5071405f8d2876a3cea15e15643d92cb658b72; fetch main and bring only the commits after 3a49fe451a5f785b1d022a0ba1f307a12a961108 onto the fetched branch work goes into, then check and push the rebuilt change";
    const host = draw(width, {
      ...repo,
      line: [
        change(1, "INF-19341", "fix(batches): fit each change onto the tip", {
          practiceRefused: reason,
        }),
        change(2, "INF-19343", "feat(forge): read the checks once", { practice: "fits" }),
      ],
      leftOut: repo.leftOut.map((entry) => ({ ...entry, reason })),
    });
    const waiting = host.querySelector("[data-batches-details-line] tbody tr");
    const out = host.querySelector("[data-batches-details-left-out] li");
    for (const row of [waiting, out]) {
      expect(row?.textContent).toContain(reason);
      expect(row?.scrollWidth).toBeLessThanOrEqual(row?.clientWidth ?? 0);
      expect(row?.getBoundingClientRect().right).toBeLessThanOrEqual(
        host.getBoundingClientRect().right,
      );
      const title = row?.querySelector(".fm-batches-details-title");
      expect(title?.getBoundingClientRect().width).toBeGreaterThan(100);
    }
  },
);

test("at the narrowest a card is dragged, no part of the changes waiting or left out leaves the card", () => {
  const host = draw(CARD_DRAG_MIN);
  const parts = [
    ...host.querySelectorAll(
      "[data-batches-details-line] td, [data-batches-details-left-out] li *",
    ),
  ];
  // Five waiting rows of four cells each, and the left-out row's parts.
  expect(parts.length).toBeGreaterThan(20);
  for (const part of parts)
    expect(part.getBoundingClientRect().right).toBeLessThanOrEqual(
      host.getBoundingClientRect().right,
    );
});

/**
 * Each place a cell's text is drawn onto a new line inside one of its space-separated words, with
 * whether a word of the language ends there: `Intl.Segmenter` finds the words of a language
 * written without spaces, such as 入る and タイミング in 入るタイミング.
 */
function breaksInsideWords(
  cell: Element,
  language: string,
): { word: string; at: number; between: boolean }[] {
  const segmenter = new Intl.Segmenter(language, { granularity: "word" });
  const found: { word: string; at: number; between: boolean }[] = [];
  const walker = cell.ownerDocument.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? "";
    for (const match of text.matchAll(/\S+/gu)) {
      const ends = new Set([...segmenter.segment(match[0])].map((part) => part.index));
      let previous: number | null = null;
      for (let at = 0; at < match[0].length; at++) {
        const range = cell.ownerDocument.createRange();
        range.setStart(node, match.index + at);
        range.setEnd(node, match.index + at + 1);
        const top = Math.round(range.getBoundingClientRect().top);
        if (previous !== null && top !== previous)
          found.push({ word: match[0], at, between: ends.has(at) });
        previous = top;
      }
    }
  }
  return found;
}

/** A phone's card, as narrow as a compact Android phone draws it, with one change waiting. */
const phoneRepo: PanelBatchRepo = {
  ...repo,
  leftOut: [],
  line: [change(1, "METE-1", "fix(parser): read dates with a time zone", {})],
};

// INF-16984: on a phone set to Japanese the card's State column read one character per line
// (状/態, 未/確/認), as Chinese or Japanese text may break between any two characters once the
// narrow card lets the headings, states and join times wrap.
for (const language of ["ja", "zh-Hans"]) {
  for (const [width, shown] of [
    [CARD_DRAG_MIN, repo],
    [270, phoneRepo],
  ] as const) {
    test(`in ${language} at ${width}px the headings, states and join times break only between words`, () => {
      const before = document.documentElement.lang;
      document.documentElement.lang = language;
      try {
        const host = draw(width, shown);
        const table = host.querySelector<HTMLTableElement>("[data-batches-details-line] table");
        const heads = [...(table?.tHead?.rows[0]?.cells ?? [])].slice(1);
        const cells = [...(table?.tBodies[0]?.rows ?? [])].flatMap((row) => [
          row.cells[2],
          row.cells[3],
        ]);
        expect(heads.length + cells.length).toBeGreaterThan(2);
        const breaks = [...heads, ...cells].flatMap((cell) =>
          cell ? breaksInsideWords(cell, language) : [],
        );
        // Chinese keeps every word whole; Japanese may start a new line between two of its words.
        expect(breaks.filter((each) => language !== "ja" || !each.between)).toEqual([]);
        expect(table?.getBoundingClientRect().right).toBeLessThanOrEqual(
          host.getBoundingClientRect().right,
        );
      } finally {
        document.documentElement.lang = before;
      }
    });
  }
}

// INF-18490: on an iPhone in Arabic the Joins column read 9: on one line and 25 م on the next, as
// WebKit breaks a time after its colon under the narrow card's keep-all, where this page's Chromium
// keeps it whole. `line-break: anywhere` stands in for an engine that breaks inside the time.
for (const language of ["ar", "en", "zh-Hant"]) {
  test(`in ${language} at a phone's width a join time breaks only between its digits and its marker`, () => {
    const before = document.documentElement.lang;
    document.documentElement.lang = language;
    try {
      const host = draw(270, phoneRepo);
      const joins = host.querySelector<HTMLElement>(
        "[data-batches-details-line] tbody .fm-batches-details-joins",
      );
      if (!joins) throw new Error("no join time drawn");
      joins.style.lineBreak = "anywhere";
      const time = (joins.textContent ?? "").match(/\p{Nd}+:\p{Nd}+/u)?.[0];
      expect(time).toBeDefined();
      const tops = new Set<number>();
      const walker = document.createTreeWalker(joins, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = (node.textContent ?? "").indexOf(time ?? "");
        if (at < 0) continue;
        for (let each = at; each < at + (time ?? "").length; each++) {
          const range = document.createRange();
          range.setStart(node, each);
          range.setEnd(node, each + 1);
          tops.add(Math.round(range.getBoundingClientRect().top));
        }
      }
      expect(tops.size).toBe(1);
    } finally {
      document.documentElement.lang = before;
    }
  });
}
