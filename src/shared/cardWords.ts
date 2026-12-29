import { ElementType, parseDocument } from "htmlparser2";
import { type DomNode, ELEMENT_TYPES, HEADING_TAGS, NON_COPY } from "./cardHeadings";

/** Elements that stand apart from the words around them, as a paragraph does. */
export const PARAGRAPHS: ReadonlySet<string> = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "details",
  "dl",
  "fieldset",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "ul",
]);

/** Elements that start a line of their own. */
export const LINES: ReadonlySet<string> = new Set([
  "caption",
  "dd",
  "div",
  "dt",
  "figcaption",
  "legend",
  "summary",
  "tr",
]);

/** What a picture shows the card keeps; its labels are not sentences. */
const DRAWINGS: ReadonlySet<string> = new Set([
  "audio",
  "canvas",
  "iframe",
  "img",
  "object",
  "svg",
  "video",
]);

const LINE = 1;
const PARAGRAPH = 2;

/** Words, a break of at least that strength, a list item's mark, or the section the words after it stand in. */
type Piece = string | typeof LINE | typeof PARAGRAPH | { mark: string } | { section: number };

export type BodyNode = DomNode & { attribs?: Record<string, string> };

/** Where a body's sections open (`./cardBodySections`): the element that opens each, and the names said apart from the words. */
export type SectionMarks = {
  opens: ReadonlyMap<BodyNode, number>;
  names: ReadonlySet<BodyNode>;
};

/** The section words stand in before the first one opens. */
export const NO_SECTION = -1;

type Reading = SectionMarks & { current: number };

/** `tight` inside a list item: what would stand apart there only starts a line. */
function pieces(
  nodes: BodyNode[],
  into: Piece[],
  list?: { ordered: boolean; count: number },
  tight = false,
  reading?: Reading,
): void {
  for (const node of nodes) {
    if (node.type === ElementType.Text) {
      into.push(node.data ?? "");
      continue;
    }
    if (!ELEMENT_TYPES.has(node.type)) continue;
    const name = node.name?.toLowerCase() ?? "";
    if (NON_COPY.has(name) || DRAWINGS.has(name) || node.attribs?.hidden !== undefined) continue;
    const opened = reading?.opens.get(node);
    if (reading && opened !== undefined) {
      const outer = reading.current;
      reading.current = opened;
      into.push({ section: opened });
      if (HEADING_TAGS.has(name)) {
        // A heading's section runs on past it, to the next heading or the end of what holds it.
        if (!reading.names.has(node)) pieces(node.children ?? [], into, list, tight, reading);
        continue;
      }
      pieces(node.children ?? [], into, undefined, tight, reading);
      reading.current = outer;
      into.push({ section: outer });
      continue;
    }
    if (reading?.names.has(node)) continue;
    if (name === "br") {
      into.push(LINE);
      continue;
    }
    if (name === "td" || name === "th") {
      pieces(node.children ?? [], into, list, tight, reading);
      into.push(" ");
      continue;
    }
    if (name === "li") {
      if (list) list.count += 1;
      into.push(LINE, { mark: list?.ordered ? `${list.count}. ` : "- " });
      pieces(node.children ?? [], into, undefined, true, reading);
      into.push(LINE);
      continue;
    }
    const gap = PARAGRAPHS.has(name) ? (tight ? LINE : PARAGRAPH) : LINES.has(name) ? LINE : 0;
    if (gap) into.push(gap);
    const inner = name === "ol" || name === "ul" ? { ordered: name === "ol", count: 0 } : list;
    pieces(node.children ?? [], into, inner, tight, reading);
    if (gap) into.push(gap);
  }
}

/** The pieces as text: a break or a list mark is written only once words follow it. */
function written(all: readonly Piece[]): string {
  let words = "";
  let owed = 0;
  let mark = "";
  for (const piece of all) {
    if (typeof piece === "number") {
      owed = Math.max(owed, piece);
      continue;
    }
    if (typeof piece === "object") {
      if ("mark" in piece) mark = piece.mark;
      continue;
    }
    const text = piece.replace(/\s+/g, " ");
    if (!text.trim()) {
      // Space between words on one line; a break or a mark replaces it.
      if (words && !owed && !mark) words += " ";
      continue;
    }
    if (!owed && !mark) {
      words += text;
      continue;
    }
    if (words) words = `${words.trimEnd()}${owed === PARAGRAPH ? "\n\n" : "\n"}`;
    words += mark + text.trimStart();
    owed = 0;
    mark = "";
  }
  return words
    .split("\n")
    .map((line) => line.replace(/ {2,}/g, " ").trim())
    .join("\n")
    .trim();
}

export const parsedBody = (body: string): BodyNode[] =>
  parseDocument(body, { decodeEntities: true }).children as unknown as BodyNode[];

/**
 * A card body's words, for a place that shows text rather than the card -
 * the task record, where a standalone answer is kept as its note card's
 * body (FI3-904). Paragraphs, headings, lists and figures stand apart, a
 * list item opens its own line with a dash (or its number), and a drawing,
 * a picture or a hidden element says nothing: the card itself keeps them.
 */
export function cardWords(body: string): string {
  const all: Piece[] = [];
  pieces(parsedBody(body), all);
  return written(all);
}

/** The words of a parsed body in reading order, each run with the section it stands in, `NO_SECTION` outside every one; a section opens with a run even when it holds no words. */
export function wordsBySection(
  nodes: BodyNode[],
  marks: SectionMarks,
): { section: number; words: string }[] {
  const all: Piece[] = [];
  pieces(nodes, all, undefined, false, { ...marks, current: NO_SECTION });
  const runs: { section: number; pieces: Piece[] }[] = [{ section: NO_SECTION, pieces: [] }];
  for (const piece of all) {
    if (typeof piece === "object" && "section" in piece)
      runs.push({ section: piece.section, pieces: [] });
    else runs.at(-1)?.pieces.push(piece);
  }
  const said: { section: number; words: string }[] = [];
  const opened = new Set([NO_SECTION]);
  for (const run of runs) {
    const words = written(run.pieces);
    // A section's opening is kept without words, so it holds its place in the reading order.
    if (!words && opened.has(run.section)) continue;
    opened.add(run.section);
    const last = said.at(-1);
    if (last?.section === run.section) last.words = `${last.words}\n\n${words}`.trim();
    else said.push({ section: run.section, words });
  }
  return said;
}
