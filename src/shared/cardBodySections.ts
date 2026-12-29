import { ElementType } from "htmlparser2";
import { ELEMENT_TYPES, HEADING_TAGS } from "./cardHeadings";
import {
  type CardSection,
  type CardSectionKind,
  SECTION_NAME_CHARS,
  SECTION_NAMED_BY,
  SECTION_SILENT_TAGS,
  sectionKey,
} from "./cardSectionName";
import {
  type BodyNode,
  LINES,
  PARAGRAPHS,
  parsedBody,
  type SectionMarks,
  wordsBySection,
} from "./cardWords";
import { cutText } from "./textCut";

/**
 * A card's sections, in one place (docs/live-voice/sections.md): each
 * heading, folded section, question and labelled figure of its body, in
 * reading order, by its own words. A call's card note, the window's Go to a
 * section and the card's page (`FRAME_SECTION_SCRIPT`) all name a section as
 * this reads it. A section without words of its own, and anything inside a
 * drawing or hidden, is none.
 */

const tagOf = (node: BodyNode): string | undefined =>
  ELEMENT_TYPES.has(node.type) ? (node.name?.toLowerCase() ?? "") : undefined;

const childrenOf = (node: BodyNode): BodyNode[] => (node.children ?? []) as BodyNode[];

const SILENT = new Set(SECTION_SILENT_TAGS);
const silent = (tag: string, node: BodyNode): boolean =>
  SILENT.has(tag) || node.attribs?.hidden !== undefined;

function rawName(node: BodyNode): string {
  if (node.type === ElementType.Text) return node.data ?? "";
  const tag = tagOf(node);
  if (tag === undefined || silent(tag, node)) return "";
  const words = childrenOf(node).map(rawName).join("");
  return tag === "br" || tag === "td" || tag === "th" || PARAGRAPHS.has(tag) || LINES.has(tag)
    ? ` ${words} `
    : words;
}

const nameOf = (node: BodyNode): string => rawName(node).replace(/\s+/gu, " ").trim();

type Found = { kind: CardSectionKind; name: string; opens: BodyNode; named?: BodyNode };

function found(nodes: BodyNode[], into: Found[]): void {
  for (const node of nodes) {
    const tag = tagOf(node);
    if (tag === undefined || silent(tag, node)) continue;
    if (HEADING_TAGS.has(tag)) {
      const name = nameOf(node);
      if (name) into.push({ kind: "heading", name, opens: node, named: node });
      continue;
    }
    const holder = Object.hasOwn(SECTION_NAMED_BY, tag) ? SECTION_NAMED_BY[tag] : undefined;
    const named = holder && childrenOf(node).find((child) => tagOf(child) === holder.by);
    if (holder) {
      const written = named && !silent(holder.by, named) ? nameOf(named) : "";
      const label = tag === "figure" ? (node.attribs?.["aria-label"] ?? "").trim() : "";
      const name = written || label.replace(/\s+/gu, " ");
      if (name)
        into.push({
          kind: holder.kind,
          name,
          opens: node,
          ...(written && named ? { named } : {}),
        });
    }
    // A heading inside a section's own name is that name, never a section of its own.
    found(
      childrenOf(node).filter((child) => child !== named),
      into,
    );
  }
}

function read(body: string): { nodes: BodyNode[]; sections: CardSection[]; marks: SectionMarks } {
  const nodes = parsedBody(body);
  const all: Found[] = [];
  found(nodes, all);
  const same = new Map<string, number>();
  const placed = all.map(({ kind, name }) => {
    const key = `${kind} ${sectionKey(name)}`;
    const nth = (same.get(key) ?? 0) + 1;
    same.set(key, nth);
    return { kind, name: cutText(name, SECTION_NAME_CHARS), nth, key };
  });
  return {
    nodes,
    sections: placed.map(({ key, ...section }) => ({ ...section, of: same.get(key) ?? 1 })),
    marks: {
      opens: new Map(all.map(({ opens }, at) => [opens, at])),
      // A name kept whole is said once, as the name; a longer one stays among the words too.
      names: new Set(
        all.flatMap(({ name, named }) =>
          named && name.length <= SECTION_NAME_CHARS ? [named] : [],
        ),
      ),
    },
  };
}

/** The body's sections in reading order. */
export function cardSections(body: string): CardSection[] {
  return read(body).sections;
}

/**
 * The body's sections with its words in reading order, each run under the
 * innermost section it stands in by its place in `sections` (`NO_SECTION`
 * for words outside every one). Words after a section inside another come
 * back under the outer one.
 */
export function cardSectionWords(body: string): {
  sections: CardSection[];
  runs: { section: number; words: string }[];
} {
  const { nodes, sections, marks } = read(body);
  return { sections, runs: wordsBySection(nodes, marks) };
}
