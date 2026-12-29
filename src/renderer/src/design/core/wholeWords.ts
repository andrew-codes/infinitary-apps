import { useCallback, useLayoutEffect, useState } from "react";

/**
 * One line of words cut after a whole word (docs/composer.md "The last
 * turn"): a line too long for its box ends on the last whole word that fits
 * beside the ellipsis, never part way through one. The phone keeps the same
 * rule (`WholeWords` in the phone's kit).
 *
 * The node keeps all its words, for a reader, a copy and a rest label, and
 * the browser still draws the ellipsis (`text-overflow: ellipsis`): the cut
 * only narrows the node to the words it shows, the ellipsis and half the
 * next character, so the browser's own ellipsis falls right after the last
 * whole word. A first word too wide for the line keeps the browser's cut,
 * part way through it.
 */

/** No-break spaces join their words, so a cut never falls before one. */
const BREAKING_SPACE = /[^\S   ]/;
const ELLIPSIS = "…";
/** Layout lengths are 1/64 px; a text that fits measures within that of its box. */
const LAYOUT_UNIT_PX = 1 / 64;

const segmenter =
  typeof Intl === "object" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "word" })
    : null;

/**
 * Where a line of `words` may be cut, as ascending offsets: before a space
 * that ends a word, and between two words of a script written without
 * spaces, where one word starts as the last ends.
 */
export function wordEnds(words: string): number[] {
  const ends = new Set<number>();
  for (let at = 1; at < words.length; at++) {
    if (BREAKING_SPACE.test(words.charAt(at)) && !/\s/.test(words.charAt(at - 1))) ends.add(at);
  }
  let previous: { end: number; word: boolean } | null = null;
  for (const piece of segmenter?.segment(words) ?? []) {
    const word = piece.isWordLike === true;
    if (word && previous?.word && previous.end === piece.index) ends.add(piece.index);
    previous = { end: piece.index + piece.segment.length, word };
  }
  return [...ends].sort((a, b) => a - b);
}

let pen: CanvasRenderingContext2D | null | undefined;

function ellipsisWidth(node: HTMLElement): number {
  pen ??= document.createElement("canvas").getContext("2d");
  if (!pen) return 0;
  const style = getComputedStyle(node);
  pen.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  pen.letterSpacing = style.letterSpacing === "normal" ? "0em" : style.letterSpacing;
  return pen.measureText(ELLIPSIS).width;
}

/** The offset after the character that starts at `at`, a pair of surrogates whole. */
function nextCharacter(words: string, at: number): number {
  const code = words.codePointAt(at) ?? 0;
  return at + (code > 0xffff ? 2 : 1);
}

const RIGHT_TO_LEFT =
  "\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff\u{10800}-\u{10fff}\u{1e800}-\u{1efff}";
const STRONG_RIGHT_TO_LEFT = new RegExp(`[${RIGHT_TO_LEFT}]`, "u");
const STRONG_LEFT_TO_RIGHT = new RegExp(`(?![${RIGHT_TO_LEFT}])\\p{L}`, "u");

/**
 * Whether `words` lie in the line's own order, so the width from the line's
 * start to a cut grows with the cut. Words of the other direction form a
 * run the browser lays out the other way, and the line's ellipsis then hides
 * what lies visually at its end, not what comes last in the text.
 */
function inLineOrder(words: string, rtl: boolean): boolean {
  return !(rtl ? STRONG_LEFT_TO_RIGHT : STRONG_RIGHT_TO_LEFT).test(words);
}

type Line = {
  node: HTMLElement;
  runs: Text[];
  words: string;
};

/** A range over `line`'s words from `from` to `to`, across its runs. */
function spanOf(line: Line, range: Range, from: number, to: number): Range {
  const place = (at: number): [Text, number] => {
    let left = at;
    for (const run of line.runs) {
      if (left <= run.length) return [run, left];
      left -= run.length;
    }
    const last = line.runs[line.runs.length - 1] as Text;
    return [last, last.length];
  };
  range.setStart(...place(from));
  range.setEnd(...place(to));
  return range;
}

/**
 * The width `line` keeps to end on its last whole word beside the ellipsis,
 * or null to leave it whole: every word fits, or the first is too wide.
 */
function wholeWordWidth(line: Line, range: Range): number | null {
  const { node, words } = line;
  const box = node.getBoundingClientRect();
  const room = box.width;
  if (!(room > 0)) return null;
  const rect = (from: number, to: number) => spanOf(line, range, from, to).getBoundingClientRect();
  if (rect(0, words.length).width <= room + LAYOUT_UNIT_PX) return null;
  const ends = wordEnds(words);
  const ellipsis = ellipsisWidth(node);
  const rtl = getComputedStyle(node).direction === "rtl";
  if (inLineOrder(words, rtl)) {
    const widthTo = (end: number) => rect(0, end).width;
    // How many cuts fit: the widths only grow along the line.
    let low = 0;
    let high = ends.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (widthTo(ends[middle] ?? 0) + ellipsis <= room) low = middle + 1;
      else high = middle;
    }
    const end = ends[low - 1];
    if (end === undefined) return null;
    const shown = widthTo(end);
    const next = widthTo(nextCharacter(words, end)) - shown;
    return shown + ellipsis + next / 2;
  }
  // Mixed directions: each word's place along the line, read from its own
  // boxes. A word's neutral end, such as a closing question mark, can be
  // drawn at the far side of a run of the other direction, so each box of a
  // word stands alone.
  const along = (x: number) => (rtl ? box.right - x : x - box.left);
  const pieces: { from: number; near: number; far: number }[] = [];
  const bounds = [0, ...ends, words.length];
  for (let k = 0; k + 1 < bounds.length; k++) {
    let from = bounds[k] as number;
    const to = bounds[k + 1] as number;
    while (from < to && /\s/.test(words.charAt(from))) from++;
    if (from >= to) continue;
    for (const { left, right, width } of spanOf(line, range, from, to).getClientRects()) {
      if (!(width > 0)) continue;
      const [near, far] = [along(left), along(right)].sort((a, b) => a - b) as [number, number];
      pieces.push({ from, near, far });
    }
  }
  // The farthest word end the ellipsis fits after with no word lying across it.
  let cut: number | null = null;
  for (const piece of pieces) {
    const at = piece.far;
    if (at + ellipsis > room || (cut !== null && at <= cut)) continue;
    const across = pieces.some(
      (other) => other.near < at - LAYOUT_UNIT_PX && other.far > at + LAYOUT_UNIT_PX,
    );
    if (!across) cut = at;
  }
  if (cut === null) return null;
  const shown = cut;
  const after = pieces
    .filter((piece) => piece.near >= shown - LAYOUT_UNIT_PX && piece.far > shown + LAYOUT_UNIT_PX)
    .sort((a, b) => a.near - b.near)[0];
  if (!after) return null;
  const gap = after.near - shown;
  const next =
    gap > LAYOUT_UNIT_PX ? gap : rect(after.from, nextCharacter(words, after.from)).width;
  return shown + ellipsis + next / 2;
}

function lineOf(node: HTMLElement): Line | null {
  const runs: Text[] = [];
  const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) runs.push(walk.currentNode as Text);
  const words = runs.map((run) => run.data).join("");
  return runs.length > 0 && words ? { node, runs, words } : null;
}

/**
 * Narrows each node to the last whole word that fits beside the ellipsis,
 * or leaves it whole when every word fits or the first is too wide. Each
 * node holds its text, in one run or in several of their own ink, and its
 * box is laid out one line, cut by its own width (`overflow: hidden`,
 * `white-space: nowrap`).
 *
 * Lines that share a row are cut together: all are widened back first and
 * each is measured in the room the row gives it then. Narrowing one line
 * alone gives a sibling room that flex shrinking takes back from the next,
 * so a line cut for one width would be drawn narrower and cut part way
 * through a word. Measured together, each cut is no wider than the room it
 * had, so no line shrinks below its cut.
 */
export function cutAtWholeWords(nodes: Iterable<HTMLElement>): void {
  const lines: Line[] = [];
  for (const node of nodes) {
    node.style.maxWidth = "";
    const line = lineOf(node);
    if (line) lines.push(line);
  }
  if (lines.length === 0) return;
  const range = document.createRange();
  if (typeof range.getBoundingClientRect !== "function") return;
  // Measured with nothing cut, so the range reads each character where it lies.
  for (const { node } of lines) node.style.textOverflow = "clip";
  let widths: (number | null)[];
  try {
    widths = lines.map((line) => wholeWordWidth(line, range));
  } finally {
    for (const { node } of lines) node.style.textOverflow = "";
  }
  lines.forEach(({ node }, at) => {
    const width = widths[at];
    if (width != null) node.style.maxWidth = `${width}px`;
  });
}

/** One line alone (`cutAtWholeWords`). */
export function cutAtWholeWord(node: HTMLElement): void {
  cutAtWholeWords([node]);
}

/**
 * The lines cut in one frame, cut together whenever one joins or leaves,
 * the frame's width or what it holds changes, or the type's font loads.
 */
type FrameLines = { nodes: Set<HTMLElement>; cut: () => void; stop: () => void };

const framesLines = new WeakMap<Element, FrameLines>();

function linesOf(bound: Element): FrameLines {
  const known = framesLines.get(bound);
  if (known) return known;
  const nodes = new Set<HTMLElement>();
  const cut = () => cutAtWholeWords(nodes);
  const resized = typeof ResizeObserver === "function" ? new ResizeObserver(cut) : null;
  resized?.observe(bound);
  // A mark or a name joining a row takes its room without changing the frame's width.
  const changed = typeof MutationObserver === "function" ? new MutationObserver(cut) : null;
  changed?.observe(bound, { childList: true, subtree: true });
  document.fonts?.addEventListener("loadingdone", cut);
  const lines: FrameLines = {
    nodes,
    cut,
    stop: () => {
      resized?.disconnect();
      changed?.disconnect();
      document.fonts?.removeEventListener("loadingdone", cut);
      framesLines.delete(bound);
    },
  };
  framesLines.set(bound, lines);
  return lines;
}

/**
 * Keeps a one-line node cut at a whole word as its words, its box's width or
 * the type's loaded font change. `frame` names the ancestor whose width
 * bounds the line and which the line's own words never size, such as the
 * lane a row sits in; it is watched for width and for what it holds, and
 * every line in it is cut together (`cutAtWholeWords`), so the cut follows
 * the window, anything beside it and anything joining a line's row.
 */
export function useWholeWords(
  text: string | undefined,
  frame: string,
): (node: HTMLElement | null) => void {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const ref = useCallback((next: HTMLElement | null) => setNode(next), []);
  useLayoutEffect(() => {
    if (!node || !text) return;
    const bound = node.closest(frame);
    if (!bound) {
      const cut = () => cutAtWholeWord(node);
      cut();
      document.fonts?.addEventListener("loadingdone", cut);
      return () => {
        document.fonts?.removeEventListener("loadingdone", cut);
        node.style.maxWidth = "";
      };
    }
    const lines = linesOf(bound);
    lines.nodes.add(node);
    lines.cut();
    return () => {
      lines.nodes.delete(node);
      node.style.maxWidth = "";
      if (lines.nodes.size === 0) lines.stop();
      // The line it leaves widens its siblings' room once the commit ends.
      else queueMicrotask(lines.cut);
    };
  }, [node, text, frame]);
  return ref;
}
