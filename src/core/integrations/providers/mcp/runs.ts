import { MCP_SIGN_IN_PICKS } from "@shared/integrations";
import type { McpServerFacts } from "@shared/mcpPolicy";
import { secretRefSchema } from "@shared/secrets";
import { isSlackAddress, SLACK_NAME } from "@shared/slack";
import { hostPlatform } from "../../../platform";

/**
 * What an MCP server runs (docs/integrations.md, "MCP servers"): the
 * person's one line, read as a server's address when it starts with
 * http:// or https://, and otherwise as a program with its arguments -
 * words split the way a shell splits them, quotes kept together, with
 * any NAME=value words before the program set in its environment. No
 * shell ever reads the line, so a pipe, a redirect or a second command
 * is refused rather than passed on as a word. A value written
 * NAME={secret:REF} names a key kept in Secrets (docs/integrations.md,
 * "Keys"): the line keeps only the reference, and the program gets the
 * key as it starts. PATH is a setting, never a key: it decides which
 * program runs, so it stays on the line as written.
 */

export type McpRuns =
  | { kind: "address"; url: string }
  | {
      kind: "program";
      command: string;
      args: string[];
      env: Record<string, string>;
      /** Each variable a kept key goes in, by its reference in Secrets. */
      keys: Record<string, string>;
      /** Where the NAME=value words end in the line, so a writer keeps the rest as written. */
      assignmentsEnd: number;
    };

/** The line could not be read; the message says why in the person's words. */
export class McpRunsError extends Error {}

const SHELL_ONLY = new Set(["|", "&", ";", "<", ">", "`", "$"]);
const ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s;
/** A kept key's reference, in the format Secrets gives one (`secretRefSchema`). */
const KEPT = /^\{secret:([^{}]+)\}$/;
/**
 * The variables that stay on the line as written, never kept in Secrets: the
 * program is found, checked and run with them, so each is part of which
 * program runs rather than a key it is given.
 */
export const STAYS_ON_LINE: ReadonlySet<string> = new Set(["PATH"]);

function keptRef(value: string): string | undefined {
  const ref = KEPT.exec(value)?.[1];
  return ref !== undefined && secretRefSchema.safeParse(ref).success ? ref : undefined;
}

export function parseRuns(line: string, platform: string = hostPlatform()): McpRuns {
  const runs = line.trim();
  if (/^https?:\/\//i.test(runs)) return { kind: "address", url: runs };
  const words = splitWords(runs, platform === "win32");
  const env: Record<string, string> = {};
  const keys: Record<string, string> = {};
  let assignmentsEnd = 0;
  while (words.length > 0) {
    const first = words[0] as Word;
    const assignment = /^[A-Za-z_][A-Za-z0-9_]*=/.test(runs.slice(first.start, first.end))
      ? ASSIGNMENT.exec(first.text)
      : null;
    if (!assignment) break;
    const name = assignment[1] as string;
    const value = assignment[2] as string;
    const ref = keptRef(value);
    // A later word for the same name wins, as a shell's would.
    if (ref) {
      keys[name] = ref;
      delete env[name];
    } else {
      env[name] = value;
      delete keys[name];
    }
    assignmentsEnd = first.end;
    words.shift();
  }
  const [command, ...args] = words.map((word) => word.text);
  if (!command)
    throw new McpRunsError("Runs names no program: write the program and its arguments.");
  return { kind: "program", command, args, env, keys, assignmentsEnd };
}

/**
 * What the administrator's MCP entries match a server by
 * (docs/managed-policy.md, "MCP servers"): its address as saved, or its
 * program and arguments with the NAME=value settings before them left out.
 */
export function factsOf(runs: McpRuns): McpServerFacts {
  return runs.kind === "address" ? { url: runs.url } : { command: [runs.command, ...runs.args] };
}

/** `factsOf` a saved line, or undefined for one this build cannot read. */
export function serverFacts(line: string): McpServerFacts | undefined {
  try {
    return factsOf(parseRuns(line));
  } catch {
    return undefined;
  }
}

/**
 * The line with every value before the program kept in Secrets: each
 * NAME=value word written NAME={secret:REF} from `refs`, which names every
 * plain value's variable but those that stay on the line, which keep their
 * own word as written, and the program and its arguments exactly as the
 * person wrote them.
 */
export function runsWithKeys(
  line: string,
  refs: Readonly<Record<string, string>>,
  platform: string = hostPlatform(),
): string {
  const runs = line.trim();
  const parsed = parseRuns(runs, platform);
  if (parsed.kind !== "program") return runs;
  const written = settingsOf(runs, parsed, platform).map(({ name, word }) => {
    const ref = parsed.keys[name] ?? refs[name];
    if (name in parsed.env && STAYS_ON_LINE.has(name)) return word;
    if (!ref || !secretRefSchema.safeParse(ref).success)
      throw new McpRunsError(`No kept key for ${name}.`);
    return `${name}={secret:${ref}}`;
  });
  const rest = runs.slice(parsed.assignmentsEnd).trim();
  return [...written, rest].join(" ");
}

/** The NAME=value words before a program: each name once, where its last word stood, in the line's own order. */
function settingsOf(
  runs: string,
  parsed: Extract<McpRuns, { kind: "program" }>,
  platform: string,
): { name: string; word: string }[] {
  const words = splitWords(runs.slice(0, parsed.assignmentsEnd), platform === "win32").map(
    ({ text, start, end }) => ({
      name: ASSIGNMENT.exec(text)?.[1] as string,
      word: runs.slice(start, end),
    }),
  );
  return words.filter(
    ({ name }, index) => words.findLastIndex((one) => one.name === name) === index,
  );
}

/**
 * Which program a line runs, as written, for a person to judge: the words
 * that stay on the line and decide it, the program and its arguments, and no
 * other NAME=value word.
 */
export function runsWithoutKeys(line: string, platform: string = hostPlatform()): string {
  const runs = line.trim();
  const parsed = parseRuns(runs, platform);
  if (parsed.kind !== "program") return runs;
  const kept = settingsOf(runs, parsed, platform).filter(
    ({ name }) => name in parsed.env && STAYS_ON_LINE.has(name),
  );
  return [...kept.map(({ word }) => word), runs.slice(parsed.assignmentsEnd).trim()].join(" ");
}

/**
 * The line with one variable naming a kept key, in place of what it named
 * before: the program, its arguments and every other word stay as written.
 */
export function runsWithKey(
  line: string,
  variable: string,
  ref: string,
  platform: string = hostPlatform(),
): string {
  const runs = line.trim();
  const parsed = parseRuns(runs, platform);
  if (parsed.kind !== "program") return runs;
  const named = [
    runs.slice(0, parsed.assignmentsEnd),
    `${variable}={secret:${ref}}`,
    runs.slice(parsed.assignmentsEnd).trim(),
  ];
  return runsWithKeys(named.filter(Boolean).join(" "), {}, platform);
}

type Word = { text: string; start: number; end: number };

/**
 * Shell-like words: single quotes keep everything, and double quotes keep
 * everything but $ and `. A backslash escapes the next character outside
 * quotes, and a ", $, ` or another backslash inside double quotes; with
 * `plainBackslash`, as on Windows, it is an ordinary character, so a " inside
 * a word goes in single quotes there.
 */
function splitWords(line: string, plainBackslash: boolean): Word[] {
  const words: Word[] = [];
  let text = "";
  let open = false;
  let start = 0;
  let at = 0;
  const end = () => {
    if (open) words.push({ text, start, end: at });
    text = "";
    open = false;
  };
  for (let index = 0; index < line.length; index++) {
    const char = line[index] as string;
    if (/\s/.test(char)) {
      at = index;
      end();
      continue;
    }
    if (!open) start = index;
    open = true;
    if (char === "'") {
      const close = line.indexOf("'", index + 1);
      if (close < 0) throw new McpRunsError("Runs has a ' with no closing '.");
      text += line.slice(index + 1, close);
      index = close;
    } else if (char === '"') {
      let closed = false;
      for (index++; index < line.length; index++) {
        const inner = line[index] as string;
        if (inner === '"') {
          closed = true;
          break;
        }
        if (!plainBackslash && inner === "\\" && /["\\$`]/.test(line[index + 1] ?? "")) {
          text += line[index + 1];
          index++;
        } else if (inner === "$" || inner === "`") {
          throw new McpRunsError(
            "Runs is one program and its arguments, read by no shell: write the value itself, not $ or `.",
          );
        } else text += inner;
      }
      if (!closed) throw new McpRunsError('Runs has a " with no closing ".');
    } else if (char === "\\" && !plainBackslash) {
      const next = line[index + 1];
      if (next === undefined) throw new McpRunsError("Runs ends in a \\ with nothing after it.");
      text += next;
      index++;
    } else if (SHELL_ONLY.has(char)) {
      throw new McpRunsError(
        "Runs is one program and its arguments, read by no shell: quote a | ; & < > $ or ` that belongs in an argument.",
      );
    } else text += char;
  }
  at = line.length;
  end();
  return words;
}

/**
 * The service an MCP connection reaches (`IntegrationConnection.service`):
 * its address with the case of its host and a trailing slash set aside, or
 * the program line as written, so two connections to one address are two
 * accounts of one service. A pick's address keeps the pick's name, which
 * picks none of them once there are two (docs/integrations.md, "Several
 * accounts").
 */
export function mcpService(line: string): { key: string; name?: string } {
  const key = serviceKey(line);
  const picked = isSlackAddress(line)
    ? SLACK_NAME
    : MCP_SIGN_IN_PICKS.find((pick) => serviceKey(pick.runs) === key)?.name;
  return picked ? { key, name: picked } : { key };
}

function serviceKey(line: string): string {
  const runs = line.trim();
  if (!/^https?:\/\//i.test(runs)) return runs;
  try {
    const url = new URL(runs);
    return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}${url.search}`;
  } catch {
    // A line no URL parses stays as written, the same for every connection that holds it.
    return runs;
  }
}
