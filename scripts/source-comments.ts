/**
 * Whether an edit to a phone or Android app file changes only its comments (docs/testing.md, "The phone parts a request
 * runs" and "The Android check on request"). It reads Swift and Kotlin with a small lexer of its own, not a compiler's.
 */

export type SourceLanguage = "swift" | "kotlin";

/**
 * The language whose comments a file's code ignores; undefined for any other file, whose every edit counts.
 * `Package.swift` is left out: Swift Package Manager reads its first comment, `// swift-tools-version:`.
 */
export function sourceLanguage(path: string): SourceLanguage | undefined {
  if (/(^|\/)Package\.swift$/.test(path)) return undefined;
  if (path.endsWith(".swift")) return "swift";
  if (path.endsWith(".kt") || path.endsWith(".kts")) return "kotlin";
  return undefined;
}

/**
 * The source's code without its comments, undefined when a comment, string or interpolation is left open. Each string
 * literal stays whole, interpolations and spacing included, on one line of its own quoting, so a string that holds `//`
 * hides nothing and an edit inside a string is never read as spacing. Outside strings, each comment and each run of
 * spaces counts as one space, and indentation and blank lines count for nothing, since neither language reads them.
 */
export function sourceCode(source: string, language: SourceLanguage): string | undefined {
  const pieces: string[] = [];
  let code = "";
  const end = scan(source, 0, language, undefined, {
    code: (text) => { code += text; },
    literal: (text) => { pieces.push(code.replace(/[^\S\n]+/g, " "), JSON.stringify(text)); code = ""; },
  });
  if (end === undefined) return undefined;
  pieces.push(code.replace(/[^\S\n]+/g, " "));
  return pieces.join("").split("\n").map((line) => line.trim()).filter(Boolean).join("\n");
}

/** Whether a file's edit changes only comments; a side that is missing or cannot be read whole counts as code. */
export function commentOnly(path: string, before: string | undefined, after: string | undefined): boolean {
  const language = sourceLanguage(path);
  if (!language || before === undefined || after === undefined) return false;
  const code = sourceCode(before, language);
  return code !== undefined && code === sourceCode(after, language);
}

type Emit = { code: (text: string) => void; literal: (text: string) => void };

/**
 * Reads code from `at` until `closer` at its own depth, an interpolation's `)` in Swift or `}` in Kotlin, or the end of
 * the source with none; returns the index after it, undefined when the source ends first.
 */
function scan(source: string, at: number, language: SourceLanguage, closer: ")" | "}" | undefined, emit?: Emit): number | undefined {
  const opener = closer === ")" ? "(" : "{";
  let depth = 0;
  let index = at;
  while (index < source.length) {
    const char = source[index]!;
    if (source.startsWith("//", index)) {
      const line = source.indexOf("\n", index);
      index = line < 0 ? source.length : line;
      emit?.code(" ");
    } else if (source.startsWith("/*", index)) {
      // Swift and Kotlin block comments nest.
      let nested = 0;
      do {
        if (source.startsWith("/*", index)) { nested++; index += 2; }
        else if (source.startsWith("*/", index)) { nested--; index += 2; }
        else index++;
      } while (nested > 0 && index < source.length);
      if (nested > 0) return undefined;
      emit?.code(" ");
    } else if (language === "swift" ? /^#*"/.test(source.slice(index, index + 8)) : char === '"' || char === "'") {
      const stop = language === "swift" ? swiftString(source, index) : kotlinString(source, index);
      if (stop === undefined) return undefined;
      emit?.literal(source.slice(index, stop));
      index = stop;
    } else {
      if (closer && char === opener) depth++;
      else if (closer && char === closer && depth-- === 0) return index + 1;
      emit?.code(char);
      index++;
    }
  }
  return closer ? undefined : index;
}

/** The index after a Swift string literal starting at `at`, raw (`#"…"#`) and multi-line ones included. */
function swiftString(source: string, at: number): number | undefined {
  const hashes = /^#*/.exec(source.slice(at))![0];
  const multi = source.startsWith('"""', at + hashes.length);
  const close = (multi ? '"""' : '"') + hashes;
  let index = at + hashes.length + (multi ? 3 : 1);
  while (index < source.length) {
    if (source.startsWith(close, index)) return index + close.length;
    if (!multi && source[index] === "\n") return undefined;
    if (source[index] === "\\" && source.startsWith(hashes, index + 1)) {
      const after = index + 1 + hashes.length;
      if (source[after] === "(") {
        const stop = scan(source, after + 1, "swift", ")");
        if (stop === undefined) return undefined;
        index = stop;
      } else index = after + 1;
    } else index++;
  }
  return undefined;
}

/** The index after a Kotlin string or character literal starting at `at`, raw (`"""…"""`) strings included. */
function kotlinString(source: string, at: number): number | undefined {
  if (source[at] === "'") {
    let index = at + 1;
    while (index < source.length && source[index] !== "'" && source[index] !== "\n") index += source[index] === "\\" ? 2 : 1;
    return source[index] === "'" ? index + 1 : undefined;
  }
  const raw = source.startsWith('"""', at);
  let index = at + (raw ? 3 : 1);
  while (index < source.length) {
    if (raw && source.startsWith('"""', index)) {
      // A raw string's closing quotes are the last three of their run: `"""a""""` holds `a"`.
      index += 3;
      while (source[index] === '"') index++;
      return index;
    }
    if (!raw && source[index] === '"') return index + 1;
    if (!raw && source[index] === "\n") return undefined;
    if (source.startsWith("${", index)) {
      const stop = scan(source, index + 2, "kotlin", "}");
      if (stop === undefined) return undefined;
      index = stop;
    } else index += !raw && source[index] === "\\" ? 2 : 1;
  }
  return undefined;
}
