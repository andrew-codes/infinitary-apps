import { createHash } from "node:crypto";
import { parseDocument } from "htmlparser2";
import { escapeCardText } from "./cardText";

/**
 * A run card row's own form (docs/automation.md, "A run's card"): the
 * fields its card's body asks, read with the parser the host reads card
 * bodies with, as the card's frame reads them (`FRAME_FORM_SCRIPT`), and
 * the body under the row's aliases.
 */

/** One field a row's body asks, as its frame would send it. */
export type RowField = {
  /** The name the run card gives it. */
  alias: string;
  /**
   * One pick, a set of picks, typed words, a value the body holds, or a
   * name shared by controls of different kinds, which the run card cannot
   * check or size, so its row keeps its own card (`fits`).
   */
  kind: "single" | "multiple" | "text" | "hidden" | "mixed";
  /** The values its options may send; for a hidden field, the value it holds. */
  values: string[];
  /**
   * The label the frame sends with each value: the words of every label
   * that may name its control, or the option's own words, else the value.
   * A typed or hidden value has none.
   */
  labels: string[];
  /** It has a Something else row, whose words ride the answer as `written`. */
  writeIn: boolean;
  /**
   * How many of its controls send a value each on their own: each typed
   * control filled, each single select, and its radios together.
   */
  sources: number;
};

export type RowForm = {
  body: string;
  /** Each alias mapped to the name or id the card's own body gave it. */
  aliases: Map<string, string>;
  fields: RowField[];
};

/** The prefix of every name the run card gives a row's fields. */
export const RUN_ROW_FIELD = "inf-run-";

type Identity = { id: string; offerId?: string; lifecycleId?: string };

/**
 * The name the run card gives one of a row's own names or ids, or its
 * choice when `name` is undefined. It is drawn from the row's card, the
 * offer of it drawn and the original name, never the row's place, so a
 * draft the views restore by name reaches only that offer of that card:
 * a pick never moves to another row once an earlier one leaves or changes.
 * Short and plain, so it stays within the wire's bound on a name.
 */
export function rowAlias(card: Identity, name?: string): string {
  const hash = createHash("sha256")
    .update(
      [card.id, card.offerId ?? "", card.lifecycleId ?? "", name === undefined ? "" : `=${name}`]
        .map((part) => `${part.length}:${part}`)
        .join(""),
    )
    .digest("hex")
    .slice(0, 24);
  return `${RUN_ROW_FIELD}${hash}`;
}

type Node = {
  type: string;
  name?: string;
  data?: string;
  attribs?: Record<string, string>;
  children?: Node[];
  startIndex?: number | null;
  endIndex?: number | null;
};

/** The attributes that name a field or point at one; the aria ones hold a list of ids. */
const NAMING = [
  "name",
  "id",
  "for",
  "list",
  "aria-labelledby",
  "aria-describedby",
  "aria-controls",
];

const IGNORED_INPUTS = new Set(["submit", "button", "reset", "image", "file"]);

const textOf = (node: Node): string =>
  node.type === "text" ? (node.data ?? "") : (node.children ?? []).map(textOf).join("");

/** A node's words as the frame's `words` reads them: collapsed, trimmed, at most 500. */
const wordsOf = (node: Node): string => textOf(node).replace(/\s+/g, " ").trim().slice(0, 500);

/**
 * Read a row's form and give its body the row's aliases: every name and id
 * a naming attribute holds becomes `rowAlias`, the start tags that hold one
 * written again from their parsed attributes and the rest of the body kept
 * as written. A control the frame never reads - disabled by its own
 * attribute, inside a template, or one it never sends - asks nothing. The
 * card's own style sheets are left out: in the run card's one frame a sheet
 * would restyle every row and the run card's own words (INF-16969).
 */
export function rowForm(card: Identity & { body: string }): RowForm {
  const document = parseDocument(card.body, {
    decodeEntities: true,
    withStartIndices: true,
    withEndIndices: true,
  }) as unknown as Node;
  const aliases = new Map<string, string>();
  const aliasOf = (original: string) => {
    const alias = rowAlias(card, original);
    aliases.set(alias, original);
    return alias;
  };
  const splices: { start: number; end: number; tag: string }[] = [];
  const fields = new Map<string, RowField>();
  const field = (name: string, kind: RowField["kind"]) => {
    const alias = aliasOf(name);
    const known = fields.get(alias);
    if (known) {
      const picks = (each: RowField["kind"]) => each === "single" || each === "multiple";
      if (known.kind !== kind) known.kind = picks(known.kind) && picks(kind) ? "multiple" : "mixed";
      return known;
    }
    const made: RowField = { alias, kind, values: [], labels: [], writeIn: false, sources: 0 };
    fields.set(alias, made);
    return made;
  };
  // A template's content is inert: the frame never reads a control in it.
  const live = (node: Node): Node[] =>
    (node.children ?? []).filter((child) => child.name !== "template");
  const labelsFor = new Map<string, string[]>();
  (function bound(node: Node) {
    const target = node.name === "label" ? node.attribs?.for : undefined;
    if (target !== undefined)
      labelsFor.set(target, [...(labelsFor.get(target) ?? []), wordsOf(node)]);
    for (const child of live(node)) bound(child);
  })(document);
  const visit = (node: Node, around: string[]) => {
    const attribs = node.attribs;
    if (!attribs || !node.name) {
      for (const child of live(node)) visit(child, around);
      return;
    }
    if (node.name === "style" && typeof node.startIndex === "number") {
      const end = typeof node.endIndex === "number" ? node.endIndex + 1 : card.body.length;
      splices.push({ start: node.startIndex, end, tag: "" });
      return;
    }
    if (NAMING.some((attr) => attr in attribs) && typeof node.startIndex === "number")
      splices.push(retagged(card.body, node.startIndex, node.name, attribs, aliasOf));
    // The frame skips a control by its own disabled attribute, as `control.disabled` reads it.
    const name = attribs.name;
    const labels = [
      ...around,
      ...(attribs.id !== undefined ? (labelsFor.get(attribs.id) ?? []) : []),
    ];
    if (name && !("disabled" in attribs)) read(node, name, field, labels.join(" ").trim());
    const inner = node.name === "label" ? [...around, wordsOf(node)] : around;
    for (const child of live(node)) visit(child, inner);
  };
  visit(document, []);
  let body = card.body;
  for (const splice of splices.sort((a, b) => b.start - a.start))
    body = body.slice(0, splice.start) + splice.tag + body.slice(splice.end);
  return { body, aliases, fields: [...fields.values()] };
}

/** The fields whose radios are counted: one group sends one pick, however many radios it holds. */
const radioGroups = new WeakSet<RowField>();

/** What one named control asks, read as the frame's `answerOf` reads it. */
function read(
  node: Node,
  name: string,
  field: (name: string, kind: RowField["kind"]) => RowField,
  label: string,
): void {
  const attribs = node.attribs ?? {};
  // A typed control's `maxlength` binds neither a prefilled value nor a number field, so none is read.
  if (node.name === "textarea") {
    field(name, "text").sources++;
    return;
  }
  if (node.name === "select") {
    const asked = field(name, "multiple" in attribs ? "multiple" : "single");
    if (!("multiple" in attribs)) asked.sources++;
    const options = (function all(at: Node): Node[] {
      return (at.children ?? []).flatMap((child) =>
        child.name === "option" ? [child] : all(child),
      );
    })(node);
    // A disabled option still sends its value when it is selected.
    for (const option of options) {
      if ("data-inf-write-in" in (option.attribs ?? {})) {
        asked.writeIn = true;
        continue;
      }
      const value = option.attribs?.value ?? textOf(option).replace(/\s+/g, " ").trim();
      asked.values.push(value);
      asked.labels.push(wordsOf(option) || value);
    }
    return;
  }
  if (node.name !== "input") return;
  const type = (attribs.type ?? "text").toLowerCase();
  if (IGNORED_INPUTS.has(type)) return;
  if (type === "radio" || type === "checkbox") {
    const asked = field(name, type === "radio" ? "single" : "multiple");
    if (type === "radio" && !radioGroups.has(asked)) {
      radioGroups.add(asked);
      asked.sources++;
    }
    if ("data-inf-write-in" in attribs) {
      asked.writeIn = true;
      return;
    }
    const value = attribs.value ?? "on";
    asked.values.push(value);
    asked.labels.push(label || value);
    return;
  }
  if (type === "hidden") {
    const held = field(name, "hidden");
    held.values.push(attribs.value ?? "");
    held.labels.push("");
    return;
  }
  field(name, "text").sources++;
}

/** A start tag written again from its parsed attributes, its names and ids under their aliases. */
function retagged(
  body: string,
  start: number,
  tag: string,
  attribs: Record<string, string>,
  aliasOf: (original: string) => string,
): { start: number; end: number; tag: string } {
  const written = Object.entries(attribs).map(([attr, value]) => {
    let next = value;
    if (attr.startsWith("aria-") && NAMING.includes(attr))
      next = value.split(/\s+/).filter(Boolean).map(aliasOf).join(" ");
    else if (NAMING.includes(attr)) next = aliasOf(value);
    return next === "" && !NAMING.includes(attr) ? attr : `${attr}="${escapeCardText(next)}"`;
  });
  return { start, end: startTagEnd(body, start), tag: `<${[tag, ...written].join(" ")}>` };
}

/** Where a start tag ends: past its first `>` outside a quoted value; a quote inside an unquoted value opens nothing. */
function startTagEnd(body: string, start: number): number {
  let quote = "";
  let before = "";
  for (let at = start + 1; at < body.length; at++) {
    const char = body[at] ?? "";
    if (quote) {
      if (char === quote) quote = "";
    } else if ((char === '"' || char === "'") && before === "=") quote = char;
    else if (char === ">") return at + 1;
    if (!/\s/.test(char)) before = char;
  }
  return body.length;
}
