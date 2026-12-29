import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { changeBase } from "./check-changed.ts";
import { printErrors } from "./github-errors.ts";

/**
 * One sentence per line for the project's prose: `docs/`, `primitives/` and the design
 * skill. Git merges line by line, so a paragraph kept on one line made two
 * edits to different sentences of it collide; with a line per sentence they
 * merge. Markdown renders a line break inside a paragraph as a space, so
 * the pages read exactly as before.
 *
 * A sentence can still be long enough that two changes meet on it, so a
 * line over `LONG_LINE` characters that a change adds or edits under
 * `docs/` or `primitives/` is also broken after its commas, semicolons and
 * colons, and a break there is kept. Only the changed lines are asked:
 * breaking whole pages would clash with every change still waiting to merge,
 * and a merge batch is not asked at all, since a change approved before this
 * rule would hold every change beside it.
 *
 * `node scripts/reflow-docs.ts` names every file and line that is not so and
 * exits 1; `--write` rewrites them. A unit test (tests/reflow-docs.test.ts)
 * holds every file to one sentence per line.
 *
 * Only paragraphs and list items move. Headings, tables, code, HTML, block
 * quotes, front matter and a paragraph with a hard line break stay exactly
 * as written, and a split that would start a line with block syntax (a list
 * marker, a heading, a table pipe, an HTML tag) is not made.
 */

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

export const SENTENCE_LINE_ROOTS = ["docs", "primitives", ".claude/skills/infinitary-design"] as const;

const LONG_LINE_ROOTS = ["docs", "primitives"] as const;

export const LONG_LINE = 200;

const SKIPPED_FOLDERS = new Set(["vendor", "node_modules"]);

export function sentenceLineFiles(root: string = REPO_ROOT): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_FOLDERS.has(entry.name)) walk(path);
      } else if (entry.name.endsWith(".md")) {
        found.push(relative(root, path));
      }
    }
  };
  for (const folder of SENTENCE_LINE_ROOTS) walk(join(root, folder));
  return found.sort();
}

const FENCE = /^(\s*)(`{3,}|~{3,})/;
const ATX_HEADING = /^\s{0,3}#{1,6}(\s|$)/;
const THEMATIC_BREAK = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const SETEXT_UNDERLINE = /^\s{0,3}(=+|-+)\s*$/;
const TABLE_DELIMITER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const LINK_DEFINITION = /^\s{0,3}\[[^\]]+\]:\s/;
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])( +)(\S.*)$/;
/** A line starting with any of these would leave the paragraph it sits in. */
const BLOCK_START = /^([-*+](\s|$)|\d{1,9}[.)](\s|$)|#{1,6}(\s|$)|>|\||<|`{3,}|~{3,}|=+\s*$|-+\s*$|\[[^\]]*\]:)/;
/** What may close a sentence after its stop: brackets, quotes and emphasis. */
const CLOSERS = new Set([")", "]", '"', "'", "”", "’", "*", "_"]);
const SENTENCE_START = /[\p{Lu}0-9`"“*_[(]/u;
/** Words whose stop does not end a sentence. */
const ABBREVIATION = /^(e\.g|i\.e|etc|vs|cf|al|approx|incl|Inc|Ltd|Mr|Mrs|Ms|Dr|St|Jr|Sr|Fig|[A-Za-z]|([A-Za-z]\.)+[A-Za-z])$/;
/** A one-letter unit after a number, as in `within 15 s.`: unlike an initial, its stop can end a sentence. */
const UNIT_AFTER_NUMBER = /(^|\s)\d[\d.,]* [A-Za-z]$/;

/** A line may break after these, with whatever closes around the mark. */
const CLAUSE_END = /[,;:][)\]"'”’*_]*$/;

/** A paragraph or a list item's text, as it was written, and the file line it starts on (from 0). */
type Run = { lines: string[]; prefix: string; indent: string; at: number };

export type ReflowOptions = {
  /** The lines (from 0) a change added or edited, which may not stay over `LONG_LINE`. */
  changed?: ReadonlySet<number>;
  /** False joins a sentence broken at its punctuation, so a page's length does not depend on where it broke. */
  keepBreaks?: boolean;
};

/** Splits one paragraph's text, joined on spaces, into its sentences. */
export function sentencesOf(text: string): string[] {
  const sentences: string[] = [];
  let start = 0;
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === "`") {
      // A code span: skip to the closing run of the same length.
      let ticks = 1;
      while (text[index + ticks] === "`") ticks++;
      const close = text.indexOf("`".repeat(ticks), index + ticks);
      index = close < 0 ? index + ticks : close + ticks;
      continue;
    }
    if (char === "<" && /[A-Za-z/!?]/.test(text[index + 1] ?? "")) {
      // An HTML tag or an autolink: skip to its end.
      const close = text.indexOf(">", index);
      index = close < 0 ? index + 1 : close + 1;
      continue;
    }
    if (char === "." || char === "!" || char === "?") {
      let end = index + 1;
      while (end < text.length && CLOSERS.has(text[end] ?? "")) end++;
      let next = end;
      while (text[next] === " ") next++;
      const word = text
        .slice(text.lastIndexOf(" ", index) + 1, index)
        .replace(/^[^\p{L}\p{N}]+/u, "");
      if (
        next > end &&
        next < text.length &&
        SENTENCE_START.test(text[next] ?? "") &&
        !(
          char === "." &&
          ABBREVIATION.test(word) &&
          !UNIT_AFTER_NUMBER.test(text.slice(start, index))
        ) &&
        !BLOCK_START.test(text.slice(next))
      ) {
        sentences.push(text.slice(start, end));
        start = next;
        index = next;
        continue;
      }
    }
    index++;
  }
  sentences.push(text.slice(start));
  return sentences;
}

/** Past the bracket that closes the one at `open`, or -1. */
function closing(text: string, open: number, pair: "[]" | "()"): number {
  let depth = 0;
  for (let index = open; index < text.length; index++) {
    if (text[index] === "\\") index++;
    else if (text[index] === pair[0]) depth++;
    else if (text[index] === pair[1] && --depth === 0) return index + 1;
  }
  return -1;
}

/** Past the code span that opens at `at`, or past its backticks when no run of the same length closes it. */
function pastCodeSpan(text: string, at: number): number {
  let end = at;
  while (text[end] === "`") end++;
  for (const run of text.slice(end).matchAll(/`+/g)) if (run[0].length === end - at) return end + run.index + run[0].length;
  return end;
}

/** Where a line may break inside a paragraph: the start of each clause, never inside code, a tag or a link. */
function clauseStarts(text: string): number[] {
  const starts: number[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index] ?? "";
    if (char === "\\") {
      index += 2;
    } else if (char === "`") {
      index = pastCodeSpan(text, index);
    } else if (char === "<" && /[A-Za-z/!?]/.test(text[index + 1] ?? "")) {
      const close = text.indexOf(">", index);
      index = close < 0 ? index + 1 : close + 1;
    } else if (char === "[") {
      let end = closing(text, index, "[]");
      if (end > 0 && text[end] === "(") end = closing(text, end, "()");
      else if (end > 0 && text[end] === "[") end = closing(text, end, "[]");
      index = end < 0 ? index + 1 : end;
    } else if (char === "," || char === ";" || char === ":") {
      let end = index + 1;
      while (end < text.length && CLOSERS.has(text[end] ?? "")) end++;
      let next = end;
      while (text[next] === " ") next++;
      if (next > end && next < text.length) starts.push(next);
      index = end;
    } else index++;
  }
  return starts;
}

/** Whether a line holding `line` would leave its paragraph. */
function leavesParagraph(line: string): boolean {
  return BLOCK_START.test(line) || THEMATIC_BREAK.test(line) || SETEXT_UNDERLINE.test(line) || TABLE_DELIMITER.test(line);
}

/** `text` cut at each of `starts` that leaves every line in its paragraph. */
function cutAt(text: string, starts: readonly number[]): string[] {
  const pieces: string[] = [];
  let end = text.length;
  // From the right, so a refused break is judged with what it joins.
  for (const start of starts.toReversed()) {
    if (leavesParagraph(text.slice(start, end).trimEnd())) continue;
    pieces.unshift(text.slice(start, end).trimEnd());
    end = start;
  }
  pieces.unshift(text.slice(0, end).trimEnd());
  return pieces;
}

function reflowRun(run: Run, { changed, keepBreaks = true }: ReflowOptions): string[] {
  const { lines } = run;
  // A hard line break is the author's own; keep that paragraph as written.
  if (lines.slice(0, -1).some((line) => / {2,}$|\\$/.test(line))) return lines;
  const parts = [lines[0]?.slice(run.prefix.length) ?? "", ...lines.slice(1)].map((line) => line.trim());
  const text = parts.join(" ");
  // Where each written line starts in `text`.
  const offsets: number[] = [];
  let offset = 0;
  for (const part of parts) {
    offsets.push(offset);
    offset += part.length + 1;
  }
  const kept = keepBreaks ? offsets.filter((_, line) => line > 0 && CLAUSE_END.test(parts[line - 1] ?? "")) : [];
  // Read over the whole paragraph, so code or a link is known wherever a sentence was cut.
  const clauses = changed ? clauseStarts(text) : [];
  const out: string[] = [];
  let from = 0;
  for (const sentence of sentencesOf(text)) {
    const start = text.indexOf(sentence, from);
    from = start + sentence.length;
    let at = start;
    const inside = kept.filter((each) => each > start && each < from).map((each) => each - start);
    for (const clause of cutAt(sentence, inside)) {
      const begins = text.indexOf(clause, at);
      at = begins + clause.length;
      const lead = out.length === 0 ? run.prefix : run.indent;
      const asked =
        changed &&
        [...`${lead}${clause}`].length > LONG_LINE &&
        offsets.some(
          (written, line) => changed.has(run.at + line) && written < at && written + (parts[line]?.length ?? 0) > begins,
        );
      const breaks = asked ? clauses.filter((each) => each > begins && each < at).map((each) => each - begins) : [];
      for (const piece of cutAt(clause, breaks))
        out.push(`${out.length === 0 ? run.prefix : run.indent}${piece}`);
    }
  }
  return out;
}

function leadingSpaces(line: string): number {
  return line.length - line.trimStart().length;
}

/**
 * The same Markdown with every paragraph and list item at one sentence per
 * line, and each changed line over `LONG_LINE` broken at its punctuation.
 */
export function reflowMarkdown(markdown: string, options: ReflowOptions = {}): string {
  const lines = markdown.split("\n");
  const out: string[] = [];
  let run: Run | null = null;
  let fence: { mark: string; length: number } | null = null;
  // Raw until a blank line: an HTML block, a table, a block quote.
  let raw = false;
  let comment = false;
  // The content columns of the list items still open, innermost last.
  const lists: number[] = [];

  const flush = () => {
    if (run) out.push(...reflowRun(run, options));
    run = null;
  };

  let index = 0;
  if (lines[0] === "---") {
    const end = lines.indexOf("---", 1);
    if (end > 0) {
      out.push(...lines.slice(0, end + 1));
      index = end + 1;
    }
  }

  for (; index < lines.length; index++) {
    const line = lines[index] ?? "";
    if (fence) {
      out.push(line);
      const close = FENCE.exec(line);
      if (close?.[2]?.[0] === fence.mark && close[2].length >= fence.length && line.trim() === close[2]) {
        fence = null;
      }
      continue;
    }
    if (comment) {
      out.push(line);
      if (line.includes("-->")) comment = false;
      continue;
    }
    if (line.trim() === "") {
      flush();
      raw = false;
      out.push(line);
      continue;
    }
    if (raw) {
      out.push(line);
      continue;
    }
    const opener = FENCE.exec(line);
    if (opener) {
      flush();
      fence = { mark: opener[2]?.[0] ?? "`", length: opener[2]?.length ?? 3 };
      out.push(line);
      continue;
    }
    const pending: Run | null = run;
    if (pending && (SETEXT_UNDERLINE.test(line) || TABLE_DELIMITER.test(line))) {
      // The paragraph so far is a heading's text or a table's header row.
      out.push(...pending.lines, line);
      run = null;
      raw = TABLE_DELIMITER.test(line) && line.includes("|");
      continue;
    }
    const indent = leadingSpaces(line);
    if (ATX_HEADING.test(line) || THEMATIC_BREAK.test(line) || LINK_DEFINITION.test(line)) {
      flush();
      while ((lists.at(-1) ?? -1) > indent) lists.pop();
      out.push(line);
      continue;
    }
    const trimmed = line.trimStart();
    if (trimmed.startsWith("<") || trimmed.startsWith("|") || trimmed.startsWith(">")) {
      flush();
      out.push(line);
      if (trimmed.startsWith("<!--") && !line.includes("-->")) comment = true;
      else raw = true;
      continue;
    }
    const item = LIST_ITEM.exec(line);
    if (item && !THEMATIC_BREAK.test(line)) {
      flush();
      const prefix = `${item[1]}${item[2]}${item[3]}`;
      while ((lists.at(-1) ?? -1) > indent) lists.pop();
      lists.push(prefix.length);
      if (BLOCK_START.test(item[4] ?? "")) {
        // A list item that opens with code, a table or HTML stays as written.
        out.push(line);
        raw = true;
        continue;
      }
      run = { lines: [line], prefix, indent: " ".repeat(prefix.length), at: index };
      continue;
    }
    if (run) {
      run.lines.push(line);
      continue;
    }
    while ((lists.at(-1) ?? -1) > indent) lists.pop();
    const column = lists.at(-1);
    if (indent >= (column ?? 0) + 4) {
      // An indented code block.
      out.push(line);
      continue;
    }
    const lead = line.slice(0, indent);
    run = { lines: [line], prefix: lead, indent: lead, at: index };
  }
  flush();
  return out.join("\n");
}

/** The lines (from 0) each Markdown file under `docs/` and `primitives/` added or edited since `base`. */
export function changedLines(root: string, base: string): Map<string, Set<number>> {
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "core.quotepath=off", ...args], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
  const changed = new Map<string, Set<number>>();
  const add = (file: string, from: number, count: number) => {
    if (!file.endsWith(".md")) return;
    const lines = changed.get(file) ?? new Set<number>();
    for (let line = from; line < from + count; line++) lines.add(line);
    changed.set(file, lines);
  };
  // Renames are followed, so a moved page is asked only for the lines it changed.
  const diff = git(
    ...["diff", "-U0", "-M", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", base, "--"],
    ...LONG_LINE_ROOTS,
  );
  let file = "";
  for (const line of diff.split("\n")) {
    const named = /^\+\+\+ b\/(.*?)\t?$/.exec(line);
    if (named) file = named[1] ?? "";
    const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk) add(file, Number(hunk[1]) - 1, Number(hunk[2] ?? 1));
  }
  for (const path of git("ls-files", "--others", "--exclude-standard", "--", ...LONG_LINE_ROOTS).split("\n"))
    if (path) add(path, 0, readFileSync(join(root, path), "utf8").split("\n").length);
  return changed;
}

/** Each file of `root` that is not as `reflowMarkdown` writes it, and what it would write. */
export function unfinishedFiles(
  root: string,
  changed: ReadonlyMap<string, ReadonlySet<number>> = new Map(),
): { file: string; reflowed: string; problems: string[] }[] {
  return sentenceLineFiles(root).flatMap((file) => {
    const text = readFileSync(join(root, file), "utf8");
    const reflowed = reflowMarkdown(text, { changed: changed.get(file) });
    if (reflowed === text) return [];
    const problems = reflowMarkdown(text) === text ? [] : [`${file}: not at one sentence per line`];
    const written = new Set(reflowed.split("\n"));
    text.split("\n").forEach((line, index) => {
      if (changed.get(file)?.has(index) && [...line].length > LONG_LINE && !written.has(line))
        problems.push(`${file}: line ${index + 1} is over ${LONG_LINE} characters; break it at its punctuation`);
    });
    return [{ file, reflowed, problems }];
  });
}

function main(args: string[]): number {
  const write = args.includes("--write");
  const root = process.cwd();
  const batch = process.env.GITHUB_HEAD_REF?.startsWith("infinitary-batch/");
  const unfinished = unfinishedFiles(
    root,
    batch ? new Map() : changedLines(root, process.env.CHANGE_BASE || changeBase(root).base),
  );
  if (write) {
    for (const { file, reflowed } of unfinished) writeFileSync(join(root, file), reflowed);
    console.log(`Reflowed ${unfinished.length} file(s).`);
    return 0;
  }
  if (unfinished.length === 0) return 0;
  printErrors(
    [
      ...unfinished.flatMap((each) => each.problems),
      "Run node scripts/reflow-docs.ts --write to rewrite them.",
    ],
    { title: "Markdown lines" },
  );
  return 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
