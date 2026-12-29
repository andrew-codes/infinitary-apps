/**
 * Facts the host reads off a page and the core folds into the outline
 * (docs/task-browser.md, "What a crewmate reads"): a time element's
 * machine-readable time, a title tooltip, which elements the page's
 * window shows, a whole-page picture's width, and one noisy error a
 * signed-out page logs on its own.
 */

import type { BrowserNode, DrawnPiece, DrawnText, DrawnTyped } from "./outline";

/** One element's machine-readable time and title tooltip, keyed by the host's node id. */
export type PageMark = { datetime?: string; title?: string };

export function applyMarks(
  nodes: readonly BrowserNode[],
  marks: ReadonlyMap<number, PageMark>,
): BrowserNode[] {
  if (marks.size === 0) return [...nodes];
  return nodes.map((node) => {
    if (node.target === undefined) return node;
    const mark = marks.get(node.target);
    if (!mark) return node;
    return {
      ...node,
      properties: {
        ...node.properties,
        ...(mark.datetime ? { datetime: mark.datetime } : {}),
        ...(mark.title ? { title: mark.title } : {}),
      },
    };
  });
}

/** The computed styles the host asks a snapshot for, in the order it gives them. */
export const SNAPSHOT_STYLES = ["visibility", "opacity", "overlay", "-webkit-user-modify"] as const;

/**
 * The snapshot the host reads (`DOMSnapshot.captureSnapshot`): string
 * indexes, one attribute pair list per node. Only the fields the marks
 * need are read; the rest is ignored.
 */
export type PageSnapshot = {
  documents?: {
    nodes?: {
      nodeName?: number[];
      /** A text node's own text. */
      nodeValue?: number[];
      backendNodeId?: number[];
      attributes?: number[][];
      /** What each `input` or `textarea` holds now, by its index in this list; -1 for an empty one. */
      inputValue?: { index: number[]; value: number[] };
      textValue?: { index: number[]; value: number[] };
      /** The options chosen now, by their index in this list. */
      optionSelected?: { index: number[] };
      /** Where each frame of the page's own site shows a document, and which of `documents` it is. */
      contentDocumentIndex?: { index: number[]; value: number[] };
      /** Index of each node's parent in this list, or -1 for a root. */
      parentIndex?: number[];
    };
    /** The laid-out nodes: each one's index in `nodes`, its box on the page, its `SNAPSHOT_STYLES` and a text's words as drawn, a masked one's as bullets. */
    layout?: { nodeIndex?: number[]; bounds?: number[][]; styles?: number[][]; text?: number[] };
    /** How far the document is scrolled, in the page's own pixels. */
    scrollOffsetX?: number;
    scrollOffsetY?: number;
  }[];
  strings?: string[];
};

export type PageSize = { width: number; height: number };

export type PageScreen = {
  laidOut: Set<number>;
  onScreen: Set<number>;
  /** Where the window shows each element that has a size, from the window's top left. */
  boxes?: Map<number, { x: number; y: number; width: number; height: number }>;
};

/**
 * Which elements of the page's own document the window shows, from a page
 * snapshot: a laid-out element whose box meets the viewport once the
 * document's scroll is taken off. A frame's document is left out, since
 * the outline does not read it.
 */
export function screenFromSnapshot(snapshot: PageSnapshot, viewport: PageSize): PageScreen {
  const laidOut = new Set<number>();
  const onScreen = new Set<number>();
  const boxes = new Map<number, { x: number; y: number; width: number; height: number }>();
  const document = snapshot.documents?.[0];
  const ids = document?.nodes?.backendNodeId ?? [];
  const indexes = document?.layout?.nodeIndex ?? [];
  const bounds = document?.layout?.bounds ?? [];
  const left = document?.scrollOffsetX ?? 0;
  const top = document?.scrollOffsetY ?? 0;
  for (let at = 0; at < indexes.length; at += 1) {
    const id = ids[indexes[at] ?? -1];
    const box = bounds[at];
    if (id === undefined || !box || box.length < 4) continue;
    laidOut.add(id);
    const [x = 0, y = 0, width = 0, height = 0] = box;
    const meets =
      x - left < viewport.width &&
      x - left + width > 0 &&
      y - top < viewport.height &&
      y - top + height > 0;
    // An empty box meets the window only where it sits inside it.
    if (meets || (width === 0 && height === 0 && y - top >= 0 && y - top < viewport.height)) {
      onScreen.add(id);
    }
    if (meets && width > 0 && height > 0) boxes.set(id, { x: x - left, y: y - top, width, height });
  }
  return { laidOut, onScreen, boxes };
}

/**
 * Mark each node the page lays out with whether its window shows it now, and where;
 * a node it does not lay out is left unmarked, and reads as where its
 * parent is.
 */
export function applyScreen(nodes: readonly BrowserNode[], screen: PageScreen): BrowserNode[] {
  if (screen.laidOut.size === 0) return [...nodes];
  return nodes.map((node) => {
    if (node.target === undefined || !screen.laidOut.has(node.target)) return node;
    const box = screen.boxes?.get(node.target);
    return { ...node, onScreen: screen.onScreen.has(node.target), ...(box ? { box } : {}) };
  });
}

/**
 * Give each piece of text the place its own document lays it out at, a
 * frame's and one past the window's edge included, so two pieces that read
 * as one run are told from two that only follow each other.
 */
export function applyTextLayout(
  nodes: readonly BrowserNode[],
  snapshot: PageSnapshot,
): BrowserNode[] {
  const places = new Map<number, NonNullable<BrowserNode["layout"]>>();
  for (const document of snapshot.documents ?? []) {
    const ids = document.nodes?.backendNodeId ?? [];
    for (const [at, index] of (document.layout?.nodeIndex ?? []).entries()) {
      const id = ids[index];
      const [x = 0, y = 0, width = 0, height = 0] = document.layout?.bounds?.[at] ?? [];
      if (id === undefined || width <= 0 || height <= 0) continue;
      const held = places.get(id);
      // A styled first letter is laid out apart from the rest of its text.
      const left = Math.min(x, held?.x ?? x);
      const top = Math.min(y, held?.y ?? y);
      const right = Math.max(x + width, held ? held.x + held.width : x);
      const bottom = Math.max(y + height, held ? held.y + held.height : y);
      places.set(id, { x: left, y: top, width: right - left, height: bottom - top });
    }
  }
  return nodes.map((node) => {
    const layout =
      node.role === "StaticText" && node.target !== undefined ? places.get(node.target) : undefined;
    return layout ? { ...node, layout } : node;
  });
}

function textAt(strings: string[], index: number | undefined): string {
  if (index === undefined || index < 0) return "";
  return strings[index] ?? "";
}

/** Inputs that hold no typed text: their value is the page's own word for them, or a pick. */
const UNTYPED_INPUTS = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

type SnapshotDocument = NonNullable<PageSnapshot["documents"]>[number];

/**
 * Inputs whose value stays empty until what was typed makes a whole number or
 * date, such as `123-45-6789` in a number field, though the browser names
 * things by what is there so far. Only their type tells that they may hold some.
 */
const PARTLY_TYPED_INPUTS = new Set(["date", "datetime-local", "month", "number", "time", "week"]);

/**
 * The fields of one document that hold text someone typed, by their place in
 * it, each with that text: none for one that may be partly filled.
 */
function typedFields({ nodes }: SnapshotDocument, strings: string[]): Map<number, string> {
  const fields = new Map<number, string>();
  for (const held of [nodes?.inputValue, nodes?.textValue]) {
    held?.index.forEach((at, place) => {
      const type = attributeAt(nodes?.attributes?.[at], strings, "type")?.toLowerCase() ?? "";
      const text = textAt(strings, held.value[place]);
      if (UNTYPED_INPUTS.has(type) || !(text || PARTLY_TYPED_INPUTS.has(type))) return;
      fields.set(at, text);
    });
  }
  return fields;
}

type SnapshotStyle = (typeof SNAPSHOT_STYLES)[number];

/** The computed styles of one document's nodes, by their place in it: "" for one that is not laid out. */
function stylesIn(
  { layout }: SnapshotDocument,
  strings: string[],
): (at: number, name: SnapshotStyle) => string {
  const placed = new Map((layout?.nodeIndex ?? []).map((at, place) => [at, place]));
  return (at, name) =>
    textAt(strings, layout?.styles?.[placed.get(at) ?? -1]?.[SNAPSHOT_STYLES.indexOf(name)]);
}

/**
 * The editable part each node of one document sits in, by the place of the
 * part's outermost element. A script makes a whole document editable with
 * `designMode`, which no attribute tells and only the style does; a part that
 * is not laid out has no style, so the attribute counts beside it. What a
 * field holds inside itself, such as its hint, is the field's and never the
 * part's.
 */
function editableParts(document: SnapshotDocument, strings: string[]): (number | undefined)[] {
  const { nodes } = document;
  const style = stylesIn(document, strings);
  const parts: (number | undefined)[] = [];
  const field = (at: number): boolean =>
    /^(input|textarea)$/i.test(textAt(strings, nodes?.nodeName?.[at]));
  // The list holds each element after its parent.
  (nodes?.backendNodeId ?? []).forEach((_, at) => {
    const parent = nodes?.parentIndex?.[at] ?? -1;
    const own = attributeAt(nodes?.attributes?.[at], strings, "contenteditable")?.toLowerCase();
    const around = field(parent) ? undefined : parts[parent];
    const inherits = own === undefined || own === "inherit";
    const styled = style(at, "-webkit-user-modify").startsWith("read-write");
    if (styled || (!inherits && own !== "false")) parts[at] = around ?? at;
    else if (inherits) parts[at] = around;
  });
  return parts;
}

function attributeAt(
  pairs: number[] | undefined,
  strings: string[],
  name: string,
): string | undefined {
  for (let pair = 0; pair + 1 < (pairs?.length ?? 0); pair += 2) {
    if (textAt(strings, pairs?.[pair]).toLowerCase() === name)
      return textAt(strings, pairs?.[pair + 1]).trim();
  }
  return undefined;
}

/**
 * The elements that hold text someone typed, from a page snapshot: a field
 * with a value, or one that may be partly filled, and every element of an
 * editable part. The snapshot holds the parts of a page it does not draw,
 * whose fields the accessibility tree names no value for.
 */
export function typedFromSnapshot(snapshot: PageSnapshot): Set<number> {
  const typed = new Set<number>();
  const strings = snapshot.strings ?? [];
  for (const document of snapshot.documents ?? []) {
    const fields = typedFields(document, strings);
    const parts = editableParts(document, strings);
    document.nodes?.backendNodeId?.forEach((id, at) => {
      if (fields.has(at) || parts[at] !== undefined) typed.add(id);
    });
  }
  return typed;
}

/**
 * Whether a picture shows what sits at a place of one document. A page hides
 * a script's own field from people by not laying it out, by `visibility` or
 * `opacity`, or by leaving it no more than a pixel. Any other field counts
 * as drawn, one another element covers or the page scrolled away included:
 * a whole-page or an element's picture may move either into view.
 */
function drawnIn(document: SnapshotDocument, strings: string[]): (at: number) => boolean {
  const { nodes, layout } = document;
  const placed = new Map((layout?.nodeIndex ?? []).map((at, place) => [at, place]));
  const style = stylesIn(document, strings);
  return (at) => {
    const place = placed.get(at);
    if (place === undefined || style(at, "visibility") === "hidden") return false;
    const [, , width = 0, height = 0] = layout?.bounds?.[place] ?? [];
    if (width <= 1 || height <= 1) return false;
    for (let up = at; up >= 0; up = nodes?.parentIndex?.[up] ?? -1) {
      if (style(up, "opacity") === "0") return false;
      // An open dialog or popover is drawn above the page, whatever holds it.
      if (style(up, "overlay") === "auto") break;
    }
    return true;
  };
}

/**
 * The typed text a page draws and its accessibility tree does not read, which
 * only a picture would show (`BrowserNode.drawnTyped`): a field hidden from
 * screen readers, or one behind an open dialog, is not in the tree at all, so
 * this goes by the snapshot's fields and never by the tree's.
 */
export function unreadTyped(snapshot: PageSnapshot, nodes: readonly BrowserNode[]): DrawnTyped[] {
  const read = new Set(nodes.flatMap((node) => (node.ignored ? [] : (node.target ?? []))));
  const strings = snapshot.strings ?? [];
  const unread: DrawnTyped[] = [];
  for (const document of snapshot.documents ?? []) {
    const ids = document.nodes?.backendNodeId ?? [];
    const drawn = drawnIn(document, strings);
    const missed = (at: number): boolean => !read.has(ids[at] ?? -1);
    for (const [at, text] of typedFields(document, strings)) {
      const target = ids[at];
      if (target !== undefined && missed(at) && drawn(at)) unread.push({ target, text });
    }
    const written = new Map<number, { text: string[]; missed: boolean }>();
    editableParts(document, strings).forEach((part, at) => {
      const text = textAt(strings, document.nodes?.nodeValue?.[at]).trim();
      if (part === undefined || !text || !drawn(at)) return;
      const known = written.get(part) ?? { text: [], missed: false };
      known.text.push(text);
      known.missed ||= missed(at);
      written.set(part, known);
    });
    for (const [part, { text, missed }] of written) {
      const target = ids[part];
      if (target !== undefined && missed) unread.push({ target, text: text.join(" ") });
    }
  }
  return unread;
}

/** Inputs that draw no value as words; a password's is drawn as bullets. */
const WORDLESS_INPUTS = new Set([
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "password",
  "radio",
  "range",
]);

type PlacedWords = {
  text: string;
  /** The place that draws them, by which they are in sight or not. */
  by: number;
  aside?: boolean;
};

/**
 * The words each place of one document gives a picture, were it drawn: its
 * text, and what the browser draws from an element's value or attributes,
 * which no text of the page's holds - a field's text or hint, a list's
 * options, and the words in an image's place.
 */
function wordsIn(document: SnapshotDocument, strings: string[]): Map<number, PlacedWords> {
  const { nodes, layout } = document;
  const words = new Map<number, PlacedWords>();
  const put = (at: number, text: string | undefined, by = at, aside = true): void => {
    if (text?.trim()) words.set(at, { text, by, aside });
  };
  const attribute = (at: number, name: string): string | undefined =>
    attributeAt(nodes?.attributes?.[at], strings, name);
  layout?.nodeIndex?.forEach((at, place) => {
    put(at, textAt(strings, layout.text?.[place]), at, false);
  });
  for (const held of [nodes?.inputValue, nodes?.textValue]) {
    held?.index.forEach((at, place) => {
      const type = attribute(at, "type")?.toLowerCase() ?? "";
      const value = textAt(strings, held.value[place]);
      if (type === "image") put(at, attribute(at, "alt"));
      else if (!value) put(at, attribute(at, "placeholder"));
      else if (!WORDLESS_INPUTS.has(type)) put(at, value, at, false);
    });
  }
  const chosen = new Set(nodes?.optionSelected?.index);
  /** The list each node is in, the option, and whether that list shows only its choice. */
  const within: { list?: number; option?: number; closed?: boolean }[] = [];
  (nodes?.nodeName ?? []).forEach((named, at) => {
    const name = textAt(strings, named).toLowerCase();
    if (name === "img") put(at, attribute(at, "alt"));
    const around = within[nodes?.parentIndex?.[at] ?? -1] ?? {};
    const single = attribute(at, "multiple") === undefined && !(Number(attribute(at, "size")) > 1);
    const here =
      name === "select"
        ? { list: at, closed: single }
        : name === "option"
          ? { ...around, option: at }
          : around;
    within[at] = here;
    const { list, option, closed } = here;
    if (list === undefined) return;
    const laidOut = words.get(at);
    if (laidOut) laidOut.aside = true;
    // The engine lays out some lists' options and not others', which count as drawn where their list is.
    if (laidOut || (closed && !chosen.has(option ?? -1))) return;
    if (name === "option" || name === "optgroup") put(at, attribute(at, "label"), list);
    // An option with a label draws that and not its text.
    else if (!words.has(option ?? -1)) put(at, textAt(strings, nodes?.nodeValue?.[at]), list);
  });
  return words;
}

const oneSpaced = (text: string): string => text.replace(/\s+/g, " ").trim();

/**
 * The words a picture shows of a page (`BrowserNode.drawnText`), in the
 * page's reading order, each frame's where the frame stands: a key hidden
 * from screen readers or behind an open dialog is not in the accessibility
 * tree, and the label that tells it may be words the tree does read, outside
 * the key's own frame included. `unread` says whether the tree leaves any out.
 */
export function drawnText(snapshot: PageSnapshot, nodes: readonly BrowserNode[]): DrawnText {
  const said = new Map<number, string>();
  for (const { ignored, target, name, value } of nodes)
    if (!ignored && target !== undefined) said.set(target, oneSpaced(`${name} ${value ?? ""}`));
  const strings = snapshot.strings ?? [];
  const documents = snapshot.documents ?? [];
  const pieces: DrawnPiece[] = [];
  let unread = false;
  const inFrames = new Set(
    documents.flatMap((each) => each.nodes?.contentDocumentIndex?.value ?? []),
  );
  const read = (document: SnapshotDocument): void => {
    const ids = document.nodes?.backendNodeId ?? [];
    const words = wordsIn(document, strings);
    const drawn = drawnIn(document, strings);
    const { index = [], value = [] } = document.nodes?.contentDocumentIndex ?? {};
    const shown = new Map(index.map((at, place) => [at, documents[value[place] ?? -1]]));
    document.nodes?.nodeName?.forEach((name, at) => {
      const inner = shown.get(at);
      const target = ids[at];
      if (inner) read(inner);
      else if (target !== undefined && /^i?frame$/i.test(textAt(strings, name)))
        pieces.push({ frame: target });
      const word = words.get(at);
      if (!word || !drawn(word.by)) return;
      const { text, by, aside } = word;
      pieces.push({ text, aside });
      unread ||= ![at, by].some((place) => said.get(ids[place] ?? -1)?.includes(oneSpaced(text)));
    });
  };
  documents.forEach((document, at) => {
    if (!inFrames.has(at)) read(document);
  });
  return { pieces, unread };
}

/**
 * Say of each node what the accessibility tree does not: whether the page has
 * typed text in there that the tree leaves out (`BrowserNode.typedInside`).
 * The tree has no node at all for some elements that the browser still names
 * things by. In `namedBy` such a one reads as the parts in it that the tree
 * does have, and stays there itself while the page holds typed text.
 *
 * With no snapshot nothing tells. Then each element the tree leaves out with
 * nothing inside it may hold typed text, one that wraps parts the tree does
 * read being only a wrapper, and so may each it has no node for.
 */
export function applyTyped(
  nodes: readonly BrowserNode[],
  snapshot: PageSnapshot | undefined,
): BrowserNode[] {
  const typed = snapshot && typedFromSnapshot(snapshot);
  const around = snapshot && typed && aroundTyped(snapshot, typed);
  const holds = (node: BrowserNode): boolean => {
    if (!typed || !around) return node.ignored && node.childIds.length === 0;
    if (node.target === undefined || !around.has(node.target)) return false;
    // A field that the tree reads says itself what it holds, and may hold the crewmate's own text.
    return node.ignored || !typed.has(node.target);
  };
  const inTree = new Set(nodes.map((node) => node.target));
  const inside = childrenInSnapshot(snapshot);
  const partsOf = (element: number): number[] =>
    inTree.has(element) ? [element] : (inside.get(element) ?? []).flatMap(partsOf);
  const unread = (element: number): boolean => !inTree.has(element) && typed?.size !== 0;
  const named = (element: number): number[] =>
    unread(element) ? [element, ...partsOf(element)] : partsOf(element);
  return nodes.map((node) => ({
    ...node,
    ...(node.namedBy ? { namedBy: node.namedBy.flatMap(named) } : {}),
    ...(holds(node) ? { typedInside: true } : {}),
  }));
}

function childrenInSnapshot(snapshot: PageSnapshot | undefined): Map<number, number[]> {
  const inside = new Map<number, number[]>();
  for (const { nodes } of snapshot?.documents ?? []) {
    const ids = nodes?.backendNodeId ?? [];
    ids.forEach((id, at) => {
      const parent = ids[nodes?.parentIndex?.[at] ?? -1];
      if (parent === undefined) return;
      const beside = inside.get(parent);
      if (beside) beside.push(id);
      else inside.set(parent, [id]);
    });
  }
  return inside;
}

/** The elements that have typed text inside them, and those that hold it. */
function aroundTyped(snapshot: PageSnapshot, typed: ReadonlySet<number>): Set<number> {
  const around = new Set<number>();
  for (const { nodes } of snapshot.documents ?? []) {
    const ids = nodes?.backendNodeId ?? [];
    ids.forEach((id, held) => {
      if (!typed.has(id)) return;
      for (let at = held; at >= 0; at = nodes?.parentIndex?.[at] ?? -1) {
        const holder = ids[at];
        if (holder === undefined || around.has(holder)) return;
        around.add(holder);
      }
    });
  }
  return around;
}

/** Keep on the document's first node the typed text its tree does not read, if any, and every word a picture shows. */
export function applyDrawn(
  nodes: readonly BrowserNode[],
  { drawnTyped = [], drawnText }: Pick<BrowserNode, "drawnTyped" | "drawnText">,
): BrowserNode[] {
  const [root, ...rest] = nodes;
  if (!root) return [];
  const found = {
    ...(drawnTyped.length > 0 ? { drawnTyped } : {}),
    ...(drawnText ? { drawnText } : {}),
  };
  return [{ ...root, ...found }, ...rest];
}

/**
 * The machine-readable time and title tooltip of each element that has
 * one, from a page snapshot. A `time` or `relative-time` element's
 * `datetime`, and any element's `title`.
 */
export function marksFromSnapshot(snapshot: PageSnapshot): Map<number, PageMark> {
  const marks = new Map<number, PageMark>();
  const strings = snapshot.strings ?? [];
  for (const document of snapshot.documents ?? []) {
    const nodes = document.nodes;
    if (!nodes) continue;
    const ids = nodes.backendNodeId ?? [];
    const attributes = nodes.attributes ?? [];
    for (let index = 0; index < ids.length; index += 1) {
      const id = ids[index];
      if (id === undefined) continue;
      const pairs = attributes[index] ?? [];
      let datetime: string | undefined;
      let title: string | undefined;
      for (let pair = 0; pair + 1 < pairs.length; pair += 2) {
        const key = textAt(strings, pairs[pair]).toLowerCase();
        const value = textAt(strings, pairs[pair + 1]).trim();
        if (!value) continue;
        if (key === "datetime") datetime = value;
        else if (key === "title") title = value;
      }
      if (!datetime && !title) continue;
      const held = marks.get(id);
      marks.set(id, {
        ...(datetime || held?.datetime ? { datetime: datetime ?? held?.datetime } : {}),
        ...(title || held?.title ? { title: title ?? held?.title } : {}),
      });
    }
  }
  return spreadToDescendants(snapshot, marks);
}

/**
 * A time or a title often sits on an element the accessibility tree does
 * not name, while the text inside it does. Copy each mark onto that
 * element's descendants, so the line the crewmate reads carries it.
 */
function spreadToDescendants(
  snapshot: PageSnapshot,
  marks: Map<number, PageMark>,
): Map<number, PageMark> {
  if (marks.size === 0) return marks;
  const spread = new Map(marks);
  for (const document of snapshot.documents ?? []) {
    const nodes = document.nodes;
    if (!nodes) continue;
    const ids = nodes.backendNodeId ?? [];
    const parents = nodes.parentIndex ?? [];
    const children = new Map<number, number[]>();
    for (let index = 0; index < ids.length; index += 1) {
      const parent = parents[index];
      if (parent === undefined || parent < 0) continue;
      const list = children.get(parent) ?? [];
      list.push(index);
      children.set(parent, list);
    }
    const visit = (index: number, mark: PageMark): void => {
      const id = ids[index];
      if (id !== undefined) {
        const held = spread.get(id);
        spread.set(id, {
          ...(mark.datetime || held?.datetime ? { datetime: held?.datetime ?? mark.datetime } : {}),
          ...(mark.title || held?.title ? { title: held?.title ?? mark.title } : {}),
        });
      }
      for (const child of children.get(index) ?? []) visit(child, mark);
    };
    for (let index = 0; index < ids.length; index += 1) {
      const id = ids[index];
      if (id === undefined) continue;
      const mark = marks.get(id);
      if (mark) visit(index, mark);
    }
  }
  return spread;
}

/**
 * A whole-page picture's size. The page's own width leaves out the
 * scrollbar, so a picture of the check's page is at least as wide as the
 * window it was read in, and never taller than `maxHeight`.
 */
export function fullPageClip(viewport: PageSize, content: PageSize, maxHeight: number): PageSize {
  return {
    width: Math.max(1, viewport.width, Math.ceil(Math.min(content.width, viewport.width * 2))),
    height: Math.max(1, Math.ceil(Math.min(content.height, maxHeight))),
  };
}

/**
 * An error the page logs that says nothing about the page the crewmate
 * opened: a signed-out site asking for its own navigation payload and
 * getting nothing. A real error on that page is still said.
 */
export function isPageNoise(text: string): boolean {
  return text.includes("/_global-navigation/payloads.json") && /\b404\b|Not Found/i.test(text);
}
