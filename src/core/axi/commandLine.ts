/**
 * A command line read the way a POSIX shell would for the plain forms a model
 * writes, without a shell. The first mate's command tool (seatCommands.ts), a
 * Claude crewmate's under a sandbox policy (crewCommandTool.ts) and the
 * evaluations' shell stand-in (scripts/evals/commandShell.ts) read a line
 * here, so none can start a program or expand anything. Only the
 * stand-in, which keeps a crewmate's files in memory, asks for the here-document
 * and redirections a file command takes (`files`); the command tools open none.
 */

/** Why a line is not plain commands: nothing on it runs. */
export class NotPlainCommand extends Error {
  readonly opened: number | undefined;
  readonly apostrophe: number | undefined;

  /**
   * For a quote that never closes, `opened` is where it opens, and `apostrophe` is where the last
   * single-quoted text before it ended between two letters, as an apostrophe ends it: an index
   * into the line each.
   */
  constructor(message: string, opened?: number, apostrophe?: number) {
    super(message);
    this.opened = opened;
    this.apostrophe = apostrophe;
  }
}

const META = new Set(["|", "&", ";", "<", ">", "(", ")", "`"]);

/** How a command follows the one before it on a line: always (`;`) or only when it succeeded (`&&`). */
export type Joiner = ";" | "&&";

/** A command's here-document and where its output goes, when the line gave it either. */
export type FileWords = { input?: string; output?: { path: string; append: boolean } };

/** One command of a line; `files` is there when the line gave it a here-document or a redirection. */
export type PlainCommand = { words: string[]; after?: Joiner; files?: FileWords };

/**
 * The plain commands of a line joined by `;` or `&&`, in order, each with its words and how it
 * follows the one before (the first has none). Single quotes keep everything, double quotes keep
 * all but `\"`, `\\`, `\$` and `` \` ``, a backslash outside quotes escapes the next character, a
 * backslash before a line break outside single quotes joins the lines,
 * and `"$(cat <<'EOF' ... EOF)"` is the heredoc's body without its last newline. A
 * trailing `;` ends the line as a shell lets it. Anything else a shell would expand, redirect or
 * run another way - pipes, `||`, `&`, redirections, variables, other substitutions, a line break
 * that starts a command with no `;` or `&&` before it, an empty command - throws
 * {@link NotPlainCommand}.
 *
 * With `files`, as the stand-in shell reads a line, a command may also take a here-document with a
 * quoted tag, send its output to a file (`>`, `>>`) and drop its errors (`2>/dev/null`), each kept
 * on the command's `files`, and a line break ends a command as `;` does.
 */
export function shellCommands(line: string, { files = false } = {}): PlainCommand[] {
  const commands: PlainCommand[] = [];
  let words: string[] = [];
  let given: FileWords | undefined;
  // The redirection whose target is the next word, and the here-documents whose bodies start at the
  // next line, in order, each with the command's files it goes to.
  let target: ">" | ">>" | "2>" | undefined;
  let bodies: { tag: string; into: FileWords }[] = [];
  let word: string | undefined;
  let joiner: Joiner | undefined;
  let apostrophe: number | undefined;
  let i = 0;
  const add = (text: string) => {
    word = (word ?? "") + text;
  };
  const endWord = () => {
    if (word !== undefined) {
      if (target === undefined) words.push(word);
      else if (target !== "2>")
        (given as FileWords).output = { path: word, append: target === ">>" };
      // i18n-exempt: served to a model in English
      else if (word !== "/dev/null") throw new NotPlainCommand("a shell operator or expansion");
      target = undefined;
    }
    word = undefined;
  };
  const close = () => {
    commands.push({
      words,
      ...(joiner ? { after: joiner } : {}),
      ...(given ? { files: given } : {}),
    });
    words = [];
    given = undefined;
  };
  const endCommand = (next: Joiner) => {
    endWord();
    // i18n-exempt: served to a model in English
    if (target) throw new NotPlainCommand("a redirection to nothing");
    // i18n-exempt: served to a model in English
    if (words.length === 0) throw new NotPlainCommand("an empty command");
    close();
    joiner = next;
  };
  while (i < line.length) {
    const ch = line.charAt(i);
    if (files && ch === "\n") {
      endWord();
      i++;
      for (const { tag, into } of bodies) {
        const end = new RegExp(`^${tag}$`, "gm");
        end.lastIndex = i;
        const found = end.exec(line);
        // i18n-exempt: served to a model in English
        if (!found) throw new NotPlainCommand("an unterminated heredoc");
        into.input = line.slice(i, found.index);
        i = Math.min(found.index + tag.length + 1, line.length);
      }
      bodies = [];
      if (words.length > 0) endCommand(";");
      continue;
    }
    if (files && ch === ">") {
      // A lone 1 or 2 right before it is the stream it redirects, never a word.
      const stream = word === "1" || word === "2" ? word : undefined;
      if (stream) word = undefined;
      endWord();
      const append = line[i + 1] === ">";
      i += append ? 2 : 1;
      if (target || given?.output || "&|".includes(line[i] ?? " ") || (stream === "2" && append))
        // i18n-exempt: served to a model in English
        throw new NotPlainCommand("a shell operator or expansion");
      target = stream === "2" ? "2>" : append ? ">>" : ">";
      given ??= {};
      continue;
    }
    if (files && ch === "<") {
      const head = /^<<\s*(['"])([A-Za-z_][A-Za-z0-9_]*)\1/.exec(line.slice(i));
      // i18n-exempt: served to a model in English
      if (!head) throw new NotPlainCommand("a heredoc whose tag is not quoted");
      endWord();
      given ??= {};
      bodies.push({ tag: head[2] ?? "", into: given });
      i += head[0].length;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\n") {
      if (ch === "\n" && (word !== undefined || words.length > 0) && line.slice(i + 1).trim())
        // i18n-exempt: served to a model in English
        throw new NotPlainCommand("more than one command");
      endWord();
      i++;
      continue;
    }
    if (ch === ";" && line[i + 1] !== ";") {
      endCommand(";");
      i++;
      continue;
    }
    if (ch === "&" && line[i + 1] === "&") {
      endCommand("&&");
      i += 2;
      continue;
    }
    if (ch === "'") {
      const end = line.indexOf("'", i + 1);
      // i18n-exempt: served to a model in English
      if (end < 0) throw new NotPlainCommand("an unterminated quote", i, apostrophe);
      if (/[A-Za-z]/.test(line.charAt(end - 1)) && /[A-Za-z]/.test(line.charAt(end + 1)))
        apostrophe = end;
      add(line.slice(i + 1, end));
      i = end + 1;
      continue;
    }
    if (ch === '"') {
      const opened = i;
      i++;
      let text = "";
      for (;;) {
        // i18n-exempt: served to a model in English
        if (i >= line.length)
          throw new NotPlainCommand("an unterminated quote", opened, apostrophe);
        const c = line.charAt(i);
        if (c === '"') {
          i++;
          break;
        }
        if (c === "\\" && i + 1 < line.length && '"\\$`'.includes(line.charAt(i + 1))) {
          text += line[i + 1];
          i += 2;
          continue;
        }
        if (c === "\\" && line[i + 1] === "\n") {
          i += 2;
          continue;
        }
        if (c === "$" && line.startsWith("$(cat <<", i)) {
          const heredoc = readHeredoc(line, i);
          text += heredoc.body;
          i = heredoc.end;
          continue;
        }
        // i18n-exempt: served to a model in English
        if (c === "$" || c === "`") throw new NotPlainCommand("a shell expansion");
        text += c;
        i++;
      }
      add(text);
      continue;
    }
    if (ch === "\\") {
      // i18n-exempt: served to a model in English
      if (i + 1 >= line.length) throw new NotPlainCommand("a trailing backslash");
      if (line[i + 1] !== "\n") add(line.charAt(i + 1));
      i += 2;
      continue;
    }
    if (ch === "$" || (ch === "#" && word === undefined) || META.has(ch))
      // i18n-exempt: served to a model in English
      throw new NotPlainCommand(ch === "#" ? "a comment" : "a shell operator or expansion");
    add(ch);
    i++;
  }
  endWord();
  // i18n-exempt: served to a model in English
  if (bodies.length) throw new NotPlainCommand("an unterminated heredoc");
  // i18n-exempt: served to a model in English
  if (target || (given && words.length === 0))
    throw new NotPlainCommand("a redirection to nothing");
  if (words.length > 0) close();
  // i18n-exempt: served to a model in English
  else if (joiner === "&&") throw new NotPlainCommand("a line that ends in &&");
  return commands;
}

/** `$(cat <<'TAG'\n...\nTAG\n)` from `at`, the tag quoted so the body is literal. */
export function readHeredoc(line: string, at: number): { body: string; end: number } {
  const head = /^\$\(cat <<-?\s*(['"])([A-Za-z_][A-Za-z0-9_]*)\1\n/.exec(line.slice(at));
  // i18n-exempt: served to a model in English
  if (!head) throw new NotPlainCommand("a heredoc whose tag is not quoted");
  const start = at + head[0].length;
  const tag = head[2] ?? "";
  const close = new RegExp(`\\n${tag}\\n?\\s*\\)`, "g");
  close.lastIndex = start - 1;
  const found = close.exec(line);
  // i18n-exempt: served to a model in English
  if (!found) throw new NotPlainCommand("an unterminated heredoc");
  return { body: line.slice(start, found.index), end: found.index + found[0].length };
}
