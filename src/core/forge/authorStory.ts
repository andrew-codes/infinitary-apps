import { TIERED_STORY_HEADINGS } from "@shared/cardHeadings";
import { RISK_DIMENSIONS, RISK_LEVELS, RISK_WORDS } from "@shared/risk";
import { z } from "zod";
import { presentationLines } from "./presentationText";
import { CARD_ONLY_MEDIA_WORDS } from "./presentationTiers";
import { githubAttachmentUrl } from "./providers/github/attachments";
import { gitlabAttachmentUrl } from "./providers/gitlab/attachments";

/**
 * The story its author's Infinitary wrote in a pull request's description
 * (`tieredPresentationMarkdown`), read back as plain text and pictures
 * (docs/forge.md, "Someone else's own story"). The description is a
 * stranger's text, so this reader keeps no markup: every string it returns is
 * words to escape, and every address is one of the host's own upload
 * addresses. Anything outside the shape the app writes, a hand edit or an
 * older shape included, answers undefined, never a partial story.
 */

/** Past this many characters a description is not read; GitHub keeps at most 65,536. */
export const AUTHOR_STORY_MAX_CHARS = 262_144;

const spanSchema = z.strictObject({ text: z.string(), strong: z.literal(true).optional() });
const spansSchema = z.array(spanSchema);
const mediaSchema = z.strictObject({
  kind: z.enum(["picture", "recording"]),
  url: z.string().refine((url) => uploadAddress(url) !== undefined),
  alt: z.string(),
});
const blockSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("text"), spans: spansSchema }),
  z.strictObject({
    kind: z.literal("list"),
    ordered: z.literal(true).optional(),
    items: z.array(
      z.strictObject({
        spans: spansSchema,
        nested: z.literal(true).optional(),
        checked: z.literal(true).optional(),
      }),
    ),
  }),
  z.strictObject({
    kind: z.literal("table"),
    head: z.array(spansSchema),
    rows: z.array(z.array(spansSchema)),
  }),
  z.strictObject({ kind: z.literal("code"), text: z.string() }),
  z.strictObject({
    kind: z.literal("heading"),
    text: z.string(),
    isNew: z.literal(true).optional(),
  }),
  z.strictObject({ kind: z.literal("media"), media: mediaSchema }),
  z.strictObject({
    kind: z.literal("pair"),
    before: z.array(mediaSchema),
    after: z.array(mediaSchema),
  }),
  z.strictObject({ kind: z.literal("row"), pictures: z.array(mediaSchema) }),
]);

export const authorStorySchema = z.strictObject({
  why: z.array(blockSchema),
  whatChanged: z.array(blockSchema),
  beforeAndAfter: z.array(blockSchema),
  checked: z.array(blockSchema),
  howChecked: z.array(blockSchema),
  sections: z.array(z.strictObject({ title: z.string(), blocks: z.array(blockSchema) })),
  riskLine: z.string(),
  risk: z.array(z.strictObject({ label: z.string(), level: z.enum(RISK_LEVELS), why: z.string() })),
  requiredActions: z.array(blockSchema),
  notDone: z.array(z.string()),
});

export type AuthorStory = z.infer<typeof authorStorySchema>;
export type AuthorStoryBlock = z.infer<typeof blockSchema>;
export type AuthorStoryMedia = z.infer<typeof mediaSchema>;
export type AuthorStorySpan = z.infer<typeof spanSchema>;

/** The hosts whose descriptions this reads; Bitbucket's shape has no folds. */
export type AuthorStoryHost = "github" | "gitlab";

/** One of a host's own upload addresses, or undefined for every other string. */
export function uploadAddress(url: unknown): string | undefined {
  return githubAttachmentUrl(url) ?? gitlabAttachmentUrl(url);
}

class NotTheShape extends Error {}
function no(): never {
  throw new NotTheShape();
}

const SPECIAL = new Set("\\`*_{}[]()#+.!|~/-");
const ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">" } as const;

/**
 * Words the app escaped (`presentationMarkdownText`), unescaped. A special
 * character standing bare is not the app's writing, which is how a hand edit
 * shows, unless `bare` names it: the section templates write a few themselves.
 */
function plain(raw: string, bare = ""): string {
  let text = "";
  for (let at = 0; at < raw.length; at++) {
    const char = raw[at] as string;
    if (char === "\\") {
      const next = raw[++at];
      // An escaped line end is a command's hard break (`presentationCommandMarkdown`).
      if (next === undefined || (next !== "\n" && !SPECIAL.has(next))) no();
      text += next;
    } else if (char === "&") {
      const end = raw.indexOf(";", at);
      const entity = raw.slice(at, end + 1);
      if (!Object.hasOwn(ENTITIES, entity)) no();
      text += ENTITIES[entity as keyof typeof ENTITIES];
      at = end;
    } else if (char === "<" || char === ">" || char === "\n") no();
    else if (SPECIAL.has(char) && !bare.includes(char)) no();
    else text += char;
  }
  return text;
}

/** Words with `**strong**` runs, as the app and its section templates write them. */
function spans(raw: string, bare = ""): AuthorStorySpan[] {
  const parts: string[] = [];
  let from = 0;
  for (let at = 0; at < raw.length; at++) {
    if (raw[at] === "\\") at++;
    else if (raw[at] === "*" && raw[at + 1] === "*") {
      parts.push(raw.slice(from, at));
      from = at + 2;
      at++;
    }
  }
  parts.push(raw.slice(from));
  if (parts.length % 2 === 0) no();
  return parts.flatMap((part, index) => {
    const strong = index % 2 === 1;
    if (!part) return strong ? no() : [];
    return [{ text: plain(part, bare), ...(strong ? { strong: true as const } : {}) }];
  });
}

/** A paragraph of the author's own prose, which the app writes with nothing bare in it. */
function prose(raw: string | undefined): string {
  if (!raw) no();
  return plain(raw);
}

function cells(line: string): string[] {
  if (!line.startsWith("| ") || !line.endsWith(" |")) no();
  const found: string[] = [];
  let from = 2;
  for (let at = 2; at < line.length; at++) {
    if (line[at] === "\\") at++;
    else if (line[at] === "|") {
      found.push(line.slice(from, at - 1));
      if (line[at - 1] !== " ") no();
      if (at < line.length - 1 && line[at + 1] !== " ") no();
      from = at + 2;
    }
  }
  return found;
}

function table(chunk: string): { head: string[]; rows: string[][] } {
  const [first, rule, ...lines] = chunk.split("\n");
  const head = cells(first ?? "");
  if (!head.length || rule !== `|${" --- |".repeat(head.length)}`) no();
  const rows = lines.map(cells);
  if (rows.some((row) => row.length !== head.length)) no();
  return { head, rows };
}

/** The pieces of the text between blank lines, a fenced block whole however many it holds. */
function chunksOf(text: string): string[] {
  const chunks: string[] = [];
  let fence: string[] | undefined;
  for (const piece of text.split("\n\n")) {
    if (fence) fence.push(piece);
    else if (piece.startsWith("```")) fence = [piece];
    else chunks.push(piece);
    if (fence && (fence.length > 1 || piece.includes("\n")) && /(?:^|\n)```$/.test(piece)) {
      chunks.push(fence.join("\n\n"));
      fence = undefined;
    }
  }
  if (fence) no();
  return chunks;
}

const fold = (title: string) => `<details>\n<summary>${title}</summary>`;
const FOLD_END = "</details>";
const CELL = '<td width="50%">';
const NEXT_CELL = `</td>${CELL}`;
const PAIR = `<table><tr><th>Before</th><th>After</th></tr><tr>${CELL}`;
const ROW = `<table><tr>${CELL}`;
const TABLE_END = "</td></tr></table>";
// i18n-exempt: a heading as the description holds it
const HOW = fold("How it was checked");
// i18n-exempt: a heading as the description holds it
const FULL_RISK = fold("Full risk assessment");
// i18n-exempt: a heading as the description holds it
const NOT_DONE = fold("Not done");
// i18n-exempt: a heading as the description holds it
const RISK = "### Risk";
// i18n-exempt: a heading as the description holds it
const ACTIONS = "## Required actions";
const [WHY, WHAT, VIEWS, CHECKED] = TIERED_STORY_HEADINGS.map((title) => `## ${title}`) as [
  string,
  string,
  string,
  string,
];
const RESERVED = new Set([WHY, WHAT, VIEWS, CHECKED, ACTIONS]);
/** What ends a run of blocks: the next part of the story, or a fold's own ends. */
const ends = (chunk: string) =>
  chunk.startsWith("## ") || chunk === RISK || chunk.startsWith("<details>") || chunk === FOLD_END;

class Reader {
  private at = 0;
  constructor(
    private readonly chunks: readonly string[],
    private readonly host: AuthorStoryHost,
  ) {}

  peek(): string | undefined {
    return this.chunks[this.at];
  }
  take(): string {
    return this.chunks[this.at++] ?? no();
  }
  expect(chunk: string): void {
    if (this.take() !== chunk) no();
  }
  /** Whether the next piece is `chunk`, taken when it is. */
  given(chunk: string): boolean {
    if (this.peek() !== chunk) return false;
    this.at++;
    return true;
  }
  rest(): string {
    return this.chunks.slice(this.at).join("\n\n");
  }

  blocks(): AuthorStoryBlock[] {
    const found: AuthorStoryBlock[] = [];
    for (let next = this.peek(); next !== undefined && !ends(next); next = this.peek())
      found.push(this.block());
    return found;
  }

  private address(raw: string, kind?: AuthorStoryMedia["kind"]): string {
    const url = this.host === "github" ? githubAttachmentUrl(raw) : gitlabAttachmentUrl(raw);
    if (!url) no();
    if (this.host === "gitlab" && kind && (kind === "recording") !== url.endsWith(".mp4")) no();
    return url;
  }

  /** A picture in a table's cell: its address twice and its words, as `tieredPresentationMarkdown` writes one. */
  private cell(): AuthorStoryMedia {
    const found =
      /^<a href="([^"<>\s]+)"><img src="([^"<>\s]+)" alt="([^"<>]*)" width="320"><\/a>$/.exec(
        this.take(),
      );
    if (!found || found[1] !== found[2]) no();
    return {
      kind: "picture",
      url: this.address(found[1] as string, "picture"),
      alt: attributeWords(found[3] as string),
    };
  }

  private cellsUntil(end: string): AuthorStoryMedia[] {
    const found: AuthorStoryMedia[] = [];
    while (!this.given(end)) found.push(this.cell());
    if (!found.length) no();
    return found;
  }

  private block(): AuthorStoryBlock {
    const chunk = this.peek() ?? no();
    if (chunk === PAIR) {
      this.at++;
      return {
        kind: "pair",
        before: this.cellsUntil(NEXT_CELL),
        after: this.cellsUntil(TABLE_END),
      };
    }
    if (chunk === ROW) {
      this.at++;
      const pictures = [this.cell()];
      while (!this.given(TABLE_END)) {
        this.expect(NEXT_CELL);
        pictures.push(this.cell());
      }
      return { kind: "row", pictures };
    }
    this.at++;
    if (chunk.startsWith("### ")) {
      // i18n-exempt: the mark the description holds
      const isNew = chunk.startsWith("### New: ");
      return {
        kind: "heading",
        text: prose(chunk.slice(isNew ? 9 : 4)),
        ...(isNew ? { isNew: true as const } : {}),
      };
    }
    if (chunk.startsWith("![")) {
      const found = /^!\[((?:[^\\\]]|\\.)*)\]\(([^()\s]+)\)$/.exec(chunk);
      if (!found) no();
      const url = this.address(found[2] as string);
      return {
        kind: "media",
        media: {
          kind: url.endsWith(".mp4") ? "recording" : "picture",
          url,
          alt: plain(found[1] as string),
        },
      };
    }
    // GitHub plays a recording only from its bare address on a line of its own.
    if (this.host === "github" && chunk.startsWith("https://"))
      return {
        kind: "media",
        media: { kind: "recording", url: this.address(chunk), alt: prose(this.take()) },
      };
    if (chunk.startsWith("```")) {
      const lines = chunk.split("\n");
      if (!/^```[a-z]*$/.test(lines[0] as string) || lines.at(-1) !== "```") no();
      const body = lines.slice(1, -1);
      if (body.some((line) => line.startsWith("```"))) no();
      return { kind: "code", text: body.join("\n") };
    }
    if (chunk.startsWith("| ")) {
      const { head, rows } = table(chunk);
      const words = (cell: string) => spans(cell, "()");
      return { kind: "table", head: head.map(words), rows: rows.map((row) => row.map(words)) };
    }
    if (/^(?:[-*] | {2}- )/.test(chunk))
      return { kind: "list", items: chunk.split("\n").map(item) };
    if (/^1\. /.test(chunk))
      return {
        kind: "list",
        ordered: true,
        items: chunk.split("\n").map((line, index) => {
          const lead = `${index + 1}. `;
          if (!line.startsWith(lead)) no();
          return { spans: [{ text: prose(line.slice(lead.length)) }] };
        }),
      };
    // The app's one sentence it writes with nothing escaped, on a host that takes no uploads.
    if (chunk === CARD_ONLY_MEDIA_WORDS) return { kind: "text", spans: [{ text: chunk }] };
    if (/^\*[^*]/.test(chunk) && chunk.endsWith("*"))
      return { kind: "text", spans: [{ text: plain(chunk.slice(1, -1), ".") }] };
    return { kind: "text", spans: spans(chunk) };
  }
}

/** One line of a list. The rule rows a runbook's section writes hold a few bare marks of their own. */
function item(line: string): Extract<AuthorStoryBlock, { kind: "list" }>["items"][number] {
  if (line.startsWith("- [x] ")) return { spans: spans(line.slice(6)), checked: true };
  if (line.startsWith("  - ")) return { spans: spans(line.slice(4), ".-"), nested: true };
  if (line.startsWith("* ")) return { spans: spans(line.slice(2), "()") };
  if (line.startsWith("- ")) return { spans: spans(line.slice(2)) };
  return no();
}

/** An attribute's words as `presentationHtmlText` wrote them, with nothing else that reads as an entity. */
function attributeWords(raw: string): string {
  return raw.replace(/&([^;&]*;?)/g, (_, name: string) => {
    const words: Record<string, string> = {
      "amp;": "&",
      "lt;": "<",
      "gt;": ">",
      "quot;": '"',
      "#39;": "'",
    };
    return Object.hasOwn(words, name) ? (words[name] as string) : no();
  });
}

function riskOf(reader: Reader): Pick<AuthorStory, "riskLine" | "risk"> {
  reader.expect(RISK);
  const riskLine = prose(reader.take());
  reader.expect(FULL_RISK);
  const { head, rows } = table(reader.take());
  reader.expect(FOLD_END);
  if (head.join("|") !== "Dimension|Level|Why" || rows.length !== RISK_DIMENSIONS.length) no();
  const risk = RISK_DIMENSIONS.map((key, index) => {
    const [label, level, why] = rows[index] as [string, string, string];
    const known = RISK_LEVELS.find((each) => each === level);
    if (label !== RISK_WORDS[key].label || !known) no();
    return { label, level: known, why: plain(why) };
  });
  // The open line is worked out from the table, so a level edited in one place shows here.
  const raised = risk.filter((each) => each.level !== "low");
  // i18n-exempt: the line as the description holds it
  const worked = raised.length
    ? `Risk above low: ${raised.map((each) => `${each.label}, ${each.level} — ${each.why}`).join("; ")}`
    : "Risk: low in every dimension.";
  if (riskLine !== worked) no();
  return { riskLine, risk };
}

function read(chunks: readonly string[], host: AuthorStoryHost): AuthorStory {
  const reader = new Reader(chunks, host);
  const part = (heading: string) => {
    reader.expect(heading);
    return reader.blocks();
  };
  const why = part(WHY);
  const whatChanged = part(WHAT);
  const beforeAndAfter = part(VIEWS);
  const starts = (block: AuthorStoryBlock | undefined, words: string) =>
    block?.kind === "text" && block.spans[0]?.strong === true && block.spans[0].text === words;
  // i18n-exempt: the word the description holds
  const before = beforeAndAfter.findIndex((block) => starts(block, "Before:"));
  if (
    !why.some((block) => block.kind === "text") ||
    !whatChanged.some((block) => block.kind === "list") ||
    // A short story's description holds neither line, only its pictures or why there are none.
    (before < 0
      ? !beforeAndAfter.length ||
        // i18n-exempt: the word the description holds
        beforeAndAfter.some((block) => starts(block, "After:"))
      : // i18n-exempt: the word the description holds
        !starts(beforeAndAfter[before + 1], "After:"))
  )
    no();
  const checked = part(CHECKED);
  let howChecked: AuthorStoryBlock[] = [];
  if (reader.given(HOW)) {
    howChecked = reader.blocks();
    if (!howChecked.length) no();
    reader.expect(FOLD_END);
  }
  const sections: AuthorStory["sections"] = [];
  while (reader.peek()?.startsWith("## ")) {
    const heading = reader.take();
    if (RESERVED.has(heading)) no();
    sections.push({ title: prose(heading.slice(3)), blocks: reader.blocks() });
  }
  const risk = riskOf(reader);
  const requiredActions = reader.given(ACTIONS) ? reader.blocks() : [];
  const notDone: string[] = [];
  if (reader.given(NOT_DONE)) {
    while (!reader.given(FOLD_END)) notDone.push(prose(reader.take()));
    if (!notDone.length) no();
  }
  // Words below the story are a person's own and stay out of it, but a part of the
  // story that no longer reads would drop silently, so it means no story at all.
  if (/not done|required actions|full risk assessment|how it was checked/i.test(reader.rest()))
    no();
  return {
    why,
    whatChanged,
    beforeAndAfter,
    checked,
    howChecked,
    sections,
    ...risk,
    requiredActions,
    notDone,
  };
}

/** The author's own story in a description, or undefined for any description that does not hold exactly one. */
export function readAuthorStory(
  description: string,
  host: AuthorStoryHost,
): AuthorStory | undefined {
  if (description.length > AUTHOR_STORY_MAX_CHARS) return undefined;
  const text = `\n\n${presentationLines(description)}`;
  const start = text.indexOf(`\n\n${WHY}\n\n`);
  if (start < 0 || text.indexOf(`\n${WHY}\n`, start + 2) >= 0) return undefined;
  const above = text.slice(0, start);
  // A story inside a comment, a fold or a code block above it is not the one the page shows.
  if (
    above.lastIndexOf("<!--") > above.lastIndexOf("-->") ||
    /<details|<table|```|~~~/i.test(above) ||
    above.includes(`\n${WHY}\n`)
  )
    return undefined;
  try {
    return read(chunksOf(text.slice(start + 2).trimEnd()), host);
  } catch (caught) {
    if (caught instanceof NotTheShape) return undefined;
    throw caught;
  }
}

/** Every picture and recording a story names, in reading order, each address once. */
export function authorStoryMedia(story: AuthorStory): AuthorStoryMedia[] {
  const found = new Map<string, AuthorStoryMedia>();
  const blocks = [
    story.why,
    story.whatChanged,
    story.beforeAndAfter,
    story.checked,
    story.howChecked,
    ...story.sections.map((section) => section.blocks),
    story.requiredActions,
  ].flat();
  for (const block of blocks)
    for (const media of block.kind === "media"
      ? [block.media]
      : block.kind === "pair"
        ? [...block.before, ...block.after]
        : block.kind === "row"
          ? block.pictures
          : [])
      if (!found.has(media.url)) found.set(media.url, media);
  return [...found.values()];
}
