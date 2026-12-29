/**
 * The marks in a crewmate's own words, read for the Crewmate tab
 * (docs/task-card-tabs.md, "The Crewmate tab"). Models write Markdown by
 * default; this reads a small part of it - headings, bullet and numbered
 * lists, fenced code, **bold** and `code` - and leaves every other mark,
 * a lone one included, as the text it was. It returns data, never HTML, so
 * a tag in the words stays words on screen.
 *
 * Words with none of these marks come back as one text block holding the
 * words exactly, blank lines and all, so plain words draw as they always did.
 */

export type SaidInline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "bold"; parts: SaidInline[] };

export type SaidItem = { blocks: SaidBlock[] };

export type SaidList = { kind: "list"; ordered: boolean; start: number; items: SaidItem[] };

export type SaidBlock =
  | { kind: "text"; parts: SaidInline[] }
  | { kind: "heading"; parts: SaidInline[] }
  | { kind: "code"; text: string }
  | SaidList;

const FENCE = /^([ \t]*)(`{3,}|~{3,})(.*)$/;
const HEADING = /^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const ITEM = /^([ \t]*)(?:([-*+])|(\d{1,9})([.)]))[ \t]+(?=\S)/;

/** A tab counts as four columns, as Markdown reads it. */
function columns(space: string): number {
  let width = 0;
  for (const char of space) width = char === "\t" ? width + 4 - (width % 4) : width + 1;
  return width;
}

function indentOf(line: string): number {
  return columns(/^[ \t]*/.exec(line)?.[0] ?? "");
}

/** The line with up to `width` columns of its leading space taken off. */
function outdent(line: string, width: number): string {
  let at = 0;
  let taken = 0;
  while (at < line.length && taken < width) {
    const char = line[at];
    if (char === " ") taken += 1;
    else if (char === "\t") taken += 4 - (taken % 4);
    else break;
    at += 1;
  }
  return line.slice(at);
}

type Mark = { kind: "mark"; open: boolean; close: boolean; partner?: number };
type Token = { kind: "text"; text: string } | { kind: "code"; text: string } | Mark;

function runAt(line: string, at: number, char: string): number {
  let end = at;
  while (line[end] === char) end += 1;
  return end - at;
}

/** Where the next run of exactly `length` backticks starts, at or after `from`. */
function closingTicks(line: string, from: number, length: number): number {
  for (let at = line.indexOf("`", from); at >= 0; ) {
    const run = runAt(line, at, "`");
    if (run === length) return at;
    at = line.indexOf("`", at + run);
  }
  return -1;
}

const space = (char: string | undefined) => char === undefined || /\s/.test(char);

/**
 * One line's tokens. A `**` that has words after it may open a pair and one
 * that has words before it may close one; any other run of stars, and a run
 * of backticks with no partner of the same length, is text.
 */
function tokensOf(line: string): Token[] {
  const tokens: Token[] = [];
  let text = "";
  const flush = () => {
    if (text) tokens.push({ kind: "text", text });
    text = "";
  };
  for (let at = 0; at < line.length; ) {
    const char = line[at] ?? "";
    if (char === "`") {
      const run = runAt(line, at, "`");
      const close = closingTicks(line, at + run, run);
      if (close > at + run) {
        flush();
        const inner = line.slice(at + run, close);
        // Markdown drops one space on each side, so `` `x` `` can hold a backtick.
        const trimmed =
          inner.length > 2 && inner.startsWith(" ") && inner.endsWith(" ") && inner.trim()
            ? inner.slice(1, -1)
            : inner;
        tokens.push({ kind: "code", text: trimmed });
        at = close + run;
      } else {
        text += line.slice(at, at + run);
        at += run;
      }
      continue;
    }
    if (char === "*") {
      const run = runAt(line, at, "*");
      const open = run === 2 && !space(line[at + 2]);
      const close = run === 2 && !space(line[at - 1]);
      if (open || close) {
        flush();
        tokens.push({ kind: "mark", open, close });
      } else text += line.slice(at, at + run);
      at += run;
      continue;
    }
    text += char;
    at += 1;
  }
  flush();
  return tokens;
}

function pushText(parts: SaidInline[], text: string): void {
  const last = parts[parts.length - 1];
  if (last?.kind === "text") last.text += text;
  else parts.push({ kind: "text", text });
}

function build(tokens: Token[], from: number, to: number, parts: SaidInline[]): SaidInline[] {
  for (let at = from; at < to; at += 1) {
    const token = tokens[at];
    if (!token) break;
    if (token.kind === "code") parts.push(token);
    else if (token.kind === "text") pushText(parts, token.text);
    else if (token.partner !== undefined && token.partner > at) {
      parts.push({ kind: "bold", parts: build(tokens, at + 1, token.partner, []) });
      at = token.partner;
    } else pushText(parts, "**");
  }
  return parts;
}

/**
 * A line's inline marks. A closing `**` pairs with the nearest opening one
 * before it, so pairs nest and never cross, and a pair closes only on its
 * own line: a lone mark never reaches into the lines after it.
 */
export function readInline(text: string): SaidInline[] {
  const parts: SaidInline[] = [];
  text.split("\n").forEach((line, index) => {
    if (index > 0) pushText(parts, "\n");
    const tokens = tokensOf(line);
    const open: number[] = [];
    tokens.forEach((token, at) => {
      if (token.kind !== "mark") return;
      const opener = token.close ? open.pop() : undefined;
      if (opener !== undefined) {
        (tokens[opener] as Mark).partner = at;
        token.partner = opener;
      } else if (token.open) open.push(at);
    });
    build(tokens, 0, tokens.length, parts);
  });
  return parts;
}

/** A text block still taking lines, held as typed until the words end. */
type Prose = { text: string; strip: number };

type RawItem = { blocks: RawBlock[] };
type RawList = { kind: "list"; ordered: boolean; start: number; items: RawItem[] };
type RawBlock =
  | { kind: "text"; prose: Prose }
  | { kind: "heading"; text: string }
  | { kind: "code"; text: string }
  | RawList;

/** A list item open while its lines are read: its marker's column and where its words start. */
type Level = { indent: number; content: number; list: RawList; item: RawItem };

/** Reads a crewmate's words into blocks; see the file's head for what it reads. */
export function readSaid(words: string): SaidBlock[] {
  const top: RawBlock[] = [];
  const stack: Level[] = [];
  let prose: Prose | null = null;
  let blanks = 0;
  const lines = words.split(/\r?\n/);

  const container = () => stack[stack.length - 1]?.item.blocks ?? top;
  /** Closes the items a line at `indent` does not sit inside. */
  const leave = (indent: number) => {
    while (stack.length && indent < (stack[stack.length - 1]?.content ?? 0)) stack.pop();
  };

  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at] ?? "";
    if (line.trim() === "") {
      if (prose) blanks += 1;
      continue;
    }
    const indent = indentOf(line);
    const fence = FENCE.exec(line);
    const item = ITEM.exec(line);
    const heading = item || fence ? null : HEADING.exec(line);
    const title = heading?.[1] ?? "";

    if (fence) {
      const [, , ticks = "```", info = ""] = fence;
      if (!(ticks.startsWith("`") && info.includes("`"))) {
        leave(indent);
        const body: string[] = [];
        let end = at + 1;
        for (; end < lines.length; end += 1) {
          const close = FENCE.exec(lines[end] ?? "");
          const [, , run = "", rest = ""] = close ?? [];
          if (close && run[0] === ticks[0] && run.length >= ticks.length && !rest.trim()) break;
          body.push(outdent(lines[end] ?? "", indent));
        }
        container().push({ kind: "code", text: body.join("\n") });
        at = end;
        prose = null;
        blanks = 0;
        continue;
      }
    }

    if (item) {
      const [whole, , bullet, number] = item;
      const ordered = bullet === undefined;
      const content = columns(whole);
      const fresh: RawItem = { blocks: [] };
      for (;;) {
        const level = stack[stack.length - 1];
        if (!level || indent >= level.content) {
          const list: RawList = {
            kind: "list",
            ordered,
            start: ordered ? Number(number) : 1,
            items: [fresh],
          };
          container().push(list);
          stack.push({ indent, content, list, item: fresh });
          break;
        }
        // A sibling keeps its list only with the same kind of marker, bullet or number.
        if (indent >= level.indent && level.list.ordered === ordered) {
          level.list.items.push(fresh);
          level.item = fresh;
          level.indent = indent;
          level.content = content;
          break;
        }
        stack.pop();
      }
      prose = { text: line.slice(whole.length), strip: content };
      fresh.blocks.push({ kind: "text", prose });
      blanks = 0;
      continue;
    }

    if (title) {
      leave(indent);
      container().push({ kind: "heading", text: title });
      prose = null;
      blanks = 0;
      continue;
    }

    // Words with no mark of their own: a line of the open text after no blank
    // line continues it, as Markdown's lazy continuation does; after a blank
    // line they join the text only where they sit inside its item.
    if (!(prose && blanks === 0)) leave(indent);
    const here = container();
    const last = here[here.length - 1];
    if (prose && last?.kind === "text" && last.prose === prose) {
      prose.text += `${"\n".repeat(blanks + 1)}${outdent(line, prose.strip)}`;
    } else {
      const strip = stack[stack.length - 1]?.content ?? 0;
      prose = { text: outdent(line, strip), strip };
      here.push({ kind: "text", prose });
    }
    blanks = 0;
  }
  return finish(top);
}

function finish(blocks: RawBlock[]): SaidBlock[] {
  return blocks.map((block): SaidBlock => {
    if (block.kind === "text") return { kind: "text", parts: readInline(block.prose.text) };
    if (block.kind === "heading") return { kind: "heading", parts: readInline(block.text) };
    if (block.kind === "code") return block;
    return {
      kind: "list",
      ordered: block.ordered,
      start: block.start,
      items: block.items.map((item) => ({ blocks: finish(item.blocks) })),
    };
  });
}
