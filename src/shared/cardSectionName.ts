/**
 * How a card's section is named (`./cardBodySections` lists a body's): apart from
 * the reader, so the call's wire and the card's page name sections without
 * the HTML parser it reads a body with.
 */

export const CARD_SECTION_KINDS = ["heading", "fold", "question", "figure"] as const;
export type CardSectionKind = (typeof CARD_SECTION_KINDS)[number];

/** The longest section name kept, in characters. */
export const SECTION_NAME_CHARS = 400;
/** How much of a name tells sections apart, in characters that are not spaces. A name cut at `SECTION_NAME_CHARS` always holds as many. */
export const SECTION_KEY_CHARS = 199;

export type CardSection = {
  kind: CardSectionKind;
  /** Its heading, summary, legend, caption or label, on one line. */
  name: string;
  /** Which of the body's sections of this kind and name it is, counted from 1. */
  nth: number;
  /** How many sections of this kind and name the body has. */
  of: number;
};

/**
 * A section's name as the note and the card's page compare it: without any
 * space, since a browser and a parser place the space between a name's parts
 * differently.
 */
export const sectionKey = (name: string): string =>
  name.replace(/\s+/gu, "").slice(0, SECTION_KEY_CHARS);

/** Whether two readings name the same section. */
export const sameSection = (one: CardSection, other: CardSection): boolean =>
  one.kind === other.kind &&
  one.nth === other.nth &&
  one.of === other.of &&
  sectionKey(one.name) === sectionKey(other.name);

/** The element holding a container section's name, and the section's kind; a heading is named by its own words. */
export const SECTION_NAMED_BY: Readonly<Record<string, { kind: CardSectionKind; by: string }>> = {
  details: { kind: "fold", by: "summary" },
  fieldset: { kind: "question", by: "legend" },
  figure: { kind: "figure", by: "figcaption" },
};

/** Elements whose words name nothing and hold no section: code, and drawings. `noscript` too, which a page that runs scripts never reads. */
export const SECTION_SILENT_TAGS: readonly string[] = [
  "script",
  "style",
  "template",
  "noscript",
  "audio",
  "canvas",
  "iframe",
  "img",
  "object",
  "svg",
  "video",
];
