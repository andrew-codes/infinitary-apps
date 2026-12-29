import { access, readdir, readFile, stat } from "node:fs/promises";
import { basename, matchesGlob, posix, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { text } from "node:stream/consumers";
import {
  createEditToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createLsToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  DEFAULT_MAX_BYTES,
  detectSupportedImageMimeTypeFromFile,
  formatSize,
  type GrepToolDetails,
  type GrepToolInput,
  type ToolDefinition,
  truncateHead,
  truncateLine,
} from "@earendil-works/pi-coding-agent";
import { sniffImageType } from "@shared/attachments";
import {
  readFileInside,
  type Start,
  scriptInside,
  writeFileInside,
} from "../../../worker-environments/lib/files.ts";
import { EnvironmentError } from "../../../worker-environments/lib/protocol.ts";
import { workingCopyPath } from "../session/fencedReads";
import type { InsideFiles } from "../session/session";

/**
 * Pi's file tools for a session whose working copy is inside its environment:
 * each reads and writes there, over the driver's exec stream, and answers as
 * Pi's own does. Only the skills the session was served are read on the
 * computer (`served`), and nothing is written there.
 */
export function insidePiTools(
  cwd: string,
  { start, give }: InsideFiles,
  served: () => readonly string[],
): ToolDefinition[] {
  const here = (path: string) =>
    !isWithin(cwd, path) && served().some((folder) => workingCopyPath(folder, path) !== undefined);
  // One call asks for a file's access, kind and bytes in turn, each a command inside otherwise.
  const held = new Map<string, Promise<Buffer>>();
  const bytesOf = async (path: string): Promise<Buffer> => {
    const file = await readFileInside(start, path);
    if (typeof file !== "string") return file;
    // i18n-exempt: served to a crewmate's model in English
    throw new Error(
      file === "missing" ? `File not found: ${path}` : `Not a readable file: ${path}`,
    );
  };
  const files = {
    access: async (path: string) => {
      if (here(path)) return access(path);
      const reading = bytesOf(path);
      held.set(path, reading);
      await reading.catch((error: unknown) => {
        held.delete(path);
        throw error;
      });
    },
    readFile: (path: string) => {
      if (here(path)) return readFile(path);
      const reading = held.get(path) ?? bytesOf(path);
      held.delete(path);
      return reading;
    },
    detectImageMimeType: async (path: string) =>
      here(path)
        ? detectSupportedImageMimeTypeFromFile(path)
        : sniffImageType(await (held.get(path) ?? bytesOf(path))),
    writeFile: async (path: string, content: string) => {
      await writeFileInside(start, path, content);
    },
    // Writing a file makes the folders above it.
    mkdir: async () => {},
  };

  const listings = new Map<string, Listing>();
  const listed = async (path: string) => {
    const listing = await listInside(start, path);
    listings.set(path, listing);
    return listing;
  };
  const ls = createLsToolDefinition(cwd, {
    operations: {
      exists: async (path) =>
        here(path)
          ? access(path).then(
              () => true,
              () => false,
            )
          : (await listed(path)).kind !== "missing",
      stat: async (path) => {
        if (here(path)) return stat(path);
        const kind =
          listings.get(posix.dirname(path))?.entries.get(basename(path)) ??
          listings.get(path)?.kind ??
          (await listed(path)).kind;
        return { isDirectory: () => kind === "folder" };
      },
      readdir: async (path) =>
        here(path)
          ? readdir(path)
          : [...(listings.get(path) ?? (await listed(path))).entries.keys()],
    },
  });
  const find = createFindToolDefinition(cwd, {
    operations: {
      exists: async (path) =>
        here(path)
          ? access(path).then(
              () => true,
              () => false,
            )
          : (await listInside(start, path)).kind !== "missing",
      glob: async (pattern, path, { limit }) => {
        const names = here(path)
          ? await readdir(path, { recursive: true })
          : await namesInside(start, path);
        return found(pattern, path, names, limit);
      },
    },
  });
  const grepHere = createGrepToolDefinition(cwd);
  const grep: typeof grepHere = {
    ...grepHere,
    execute: async (id, input, signal, onUpdate, context) => {
      const path = resolve(cwd, input.path ?? ".");
      if (here(path)) return grepHere.execute(id, input, signal, onUpdate, context);
      return grepInside(start, path, input, signal);
    },
  };

  const tools = [
    createReadToolDefinition(cwd, { operations: files }),
    createEditToolDefinition(cwd, {
      operations: {
        ...files,
        access: (path) => (here(path) ? Promise.reject(readOnly(path)) : files.access(path)),
      },
    }),
    createWriteToolDefinition(cwd, { operations: files }),
    ls,
    find,
    grep,
  ] as ToolDefinition[];
  return tools.map((tool) => ({
    ...tool,
    execute: async (...given) => {
      await give();
      return tool.execute(...given);
    },
  }));
}

const isWithin = (root: string, path: string) =>
  path === resolve(root) || path.startsWith(resolve(root) + sep);

// i18n-exempt: served to a crewmate's model in English
const readOnly = (path: string) => new Error(`${path} is a skill's file, which cannot be changed`);

type Listing = { kind: "folder" | "file" | "missing"; entries: Map<string, "folder" | "file"> };

/** The kind of what is there, then each entry's kind and name. A name can hold any other byte than NUL. */
const LIST = `
if [ -d "$1" ]; then printf 'folder\\0'
elif [ -e "$1" ]; then printf 'file\\0'; exit
else printf 'missing\\0'; exit
fi
cd -- "$1" || exit 1
for name in * .[!.]* ..?*; do
  if [ -d "$name" ]; then printf 'folder\\0%s\\0' "$name"
  elif [ -e "$name" ] || [ -L "$name" ]; then printf 'file\\0%s\\0' "$name"
  fi
done
`;

async function listInside(start: Start, path: string): Promise<Listing> {
  const [kind, ...rest] = (await scriptInside(start, LIST, [path])).split("\0");
  const entries: Listing["entries"] = new Map();
  for (let at = 0; at + 1 < rest.length; at += 2)
    entries.set(rest[at + 1] as string, rest[at] as "folder" | "file");
  return { kind: kind as Listing["kind"], entries };
}

/** What git would show below a folder, or everything where it is no repository's. */
const NAMES = `
cd -- "$1" || exit 1
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  exec git -c core.fsmonitor=false ls-files -z --cached --others --exclude-standard
fi
exec find . \\( -name .git -o -name node_modules \\) -prune -o -type f -print0
`;

async function namesInside(start: Start, path: string): Promise<string[]> {
  const listed = await scriptInside(start, NAMES, [path]);
  return listed
    .split("\0")
    .filter(Boolean)
    .map((name) => name.replace(/^\.\//, ""));
}

/** Pi's own rules of a search by name: a pattern in small letters matches any, and one with no `/` a name at any depth. */
function found(pattern: string, root: string, names: readonly string[], limit: number): string[] {
  const wanted = pattern.replace(/^(?:\.\/)+/, "");
  const anyCase = wanted === wanted.toLowerCase();
  const below = posix.isAbsolute(wanted) ? posix.relative(root, wanted) : wanted;
  const every = new Set<string>();
  for (const name of names) {
    for (let at = name; at && at !== "."; at = posix.dirname(at)) every.add(at);
  }
  const matched: string[] = [];
  for (const name of every) {
    if (/(^|\/)(node_modules|\.git)(\/|$)/.test(name)) continue;
    const subject = below.includes("/") ? name : posix.basename(name);
    if (matchesGlob(anyCase ? subject.toLowerCase() : subject, below)) matched.push(name);
  }
  return matched
    .sort()
    .slice(0, limit)
    .map((name) => posix.join(root, name));
}

/**
 * <path> <pattern> <glob or nothing> <context> <any case or nothing> <literal or nothing>.
 * Ripgrep where the image has it, else git, which every image here has. Both
 * put NUL after a file's name.
 */
const GREP = `
[ -e "$1" ] || exit 3
if [ -d "$1" ]; then cd -- "$1" && at=. || exit 1
else cd -- "$(dirname -- "$1")" && at=./$(basename -- "$1") || exit 1
fi
pattern=$2 glob=$3 context=$4 any=$5 literal=$6
if command -v rg >/dev/null 2>&1; then
  set -- --no-config --no-heading --with-filename --null --line-number --column --color=never --hidden --context "$context"
  [ -z "$any" ] || set -- "$@" --ignore-case
  [ -z "$literal" ] || set -- "$@" --fixed-strings
  [ -z "$glob" ] || set -- "$@" --glob "$glob"
  exec rg "$@" --glob '!.git' -- "$pattern" "$at"
fi
set -- -n -z --column --no-color -I -C "$context"
[ -z "$any" ] || set -- "$@" -i
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then set -- "$@" --untracked
else set -- "$@" --no-index
fi
case $glob in
  '') ;;
  '!'*/*) at=":(exclude,glob)\${glob#!}" ;;
  '!'*) at=":(exclude,glob)**/\${glob#!}" ;;
  */*) at=":(glob)$glob" ;;
  *) at=":(glob)**/$glob" ;;
esac
search() { git -c core.fsmonitor=false grep "$@" -e "$pattern" -- "$at"; }
if [ -n "$literal" ]; then search "$@" -F; exit; fi
# A git built without Perl's patterns refuses them before it searches.
search "$@" -P 2>/dev/null
code=$?
[ "$code" -gt 1 ] || exit "$code"
search "$@" -E
`;

const MATCHES = 100;

async function grepInside(
  start: Start,
  path: string,
  { pattern, glob, ignoreCase, literal, context, limit }: GrepToolInput,
  signal: AbortSignal | undefined,
) {
  signal?.throwIfAborted();
  const most = Math.max(1, Math.floor(limit ?? MATCHES));
  const around = context && context > 0 ? Math.min(Math.floor(context), 1_000_000) : 0;
  const { child, ended } = await start([
    "/bin/sh",
    "-c",
    GREP,
    "workenv",
    path,
    pattern,
    (glob ?? "").replace(/^(!?)(?:\.\/)+/, "$1"),
    String(around),
    ignoreCase ? "1" : "",
    literal ? "1" : "",
  ]);
  child.stdin?.on("error", () => {});
  child.stdin?.end();
  const said = text(child.stderr as Readable);
  const stop = () => child.kill("SIGTERM");
  signal?.addEventListener("abort", stop, { once: true });
  const lines: string[] = [];
  let bytes = 0;
  let matches = 0;
  let cutLines = false;
  let last = { name: "", line: 0 };
  let over = false;
  try {
    for await (const line of createInterface({ input: child.stdout as Readable })) {
      const one = lineOf(line);
      if (!one) continue;
      // What follows the last match shown is still its context, and one more match says the limit cut some off.
      const trailing = matches === most;
      if (trailing) {
        const near = one.name === last.name && one.line <= last.line + around;
        if (one.matched) over = true;
        if (!near && over) break;
        if (!near) continue;
      }
      if (one.matched && !trailing) {
        matches++;
        last = one;
      }
      const { text: shown, wasTruncated } = truncateLine(one.text);
      cutLines ||= wasTruncated;
      const mark = one.matched && !trailing ? ":" : "-";
      const row = `${one.name}${mark}${one.line}${mark} ${shown}`;
      bytes += Buffer.byteLength(row) + 1;
      if (bytes <= 2 * DEFAULT_MAX_BYTES) lines.push(row);
    }
  } finally {
    stop();
    signal?.removeEventListener("abort", stop);
  }
  const end = await ended;
  signal?.throwIfAborted();
  if (end.failure && !over) throw new EnvironmentError(end.failure);
  // i18n-exempt: served to a crewmate's model in English
  if (end.code === 3) throw new Error(`Path not found: ${path}`);
  if (!over && end.code !== 0 && end.code !== 1)
    // i18n-exempt: served to a crewmate's model in English
    throw new Error((await said).trim() || `The search ended with ${end.code}`);
  const answer = (words: string, details?: GrepToolDetails) => ({
    content: [{ type: "text" as const, text: words }],
    details,
  });
  // i18n-exempt: served to a crewmate's model in English
  if (!matches) return answer("No matches found");
  const cut = truncateHead(lines.join("\n"), { maxLines: Number.MAX_SAFE_INTEGER });
  // i18n-exempt: served to a crewmate's model in English
  const notices = [
    ...(over
      ? [`${most} matches limit reached. Use limit=${most * 2} for more, or refine pattern`]
      : []),
    ...(cut.truncated ? [`${formatSize(DEFAULT_MAX_BYTES)} limit reached`] : []),
    ...(cutLines ? ["Some lines truncated. Use read tool to see full lines"] : []),
  ];
  const details: GrepToolDetails = {
    ...(over ? { matchLimitReached: most } : {}),
    ...(cut.truncated ? { truncation: cut } : {}),
    ...(cutLines ? { linesTruncated: true } : {}),
  };
  return notices.length
    ? answer(`${cut.content}\n\n[${notices.join(". ")}]`, details)
    : answer(cut.content);
}

/** One line of either program's output: ripgrep's `name NUL line:column:text`, or git's with a NUL for each mark. */
function lineOf(line: string) {
  const [, file, number, mark, rest = ""] = /^([^\0]+)\0(\d+)([:\0-])([\s\S]*)$/.exec(line) ?? [];
  if (!file) return undefined;
  const name = file.replace(/^\.\//, "");
  const column = mark === "-" ? null : (mark === ":" ? /^\d+:/ : /^\d+\0/).exec(rest);
  return {
    name,
    line: Number(number),
    matched: column !== null,
    text: (column ? rest.slice(column[0].length) : rest).replace(/\r$/, ""),
  };
}
