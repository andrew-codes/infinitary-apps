import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, realpath, rm } from "node:fs/promises";
import { join, posix } from "node:path";
import { pipeline } from "node:stream/promises";
import type { Exec, ExecEnd, ExecValues } from "../../../worker-environments/lib/client.ts";
import { EnvironmentError } from "../../../worker-environments/lib/protocol.ts";
import {
  type Bound,
  keepsHostVariable,
  type LaunchResult,
  nativeHead,
  operationKeys,
  type PreparedRecipient,
  type RecipientFacts,
  type RecipientRefusal,
  type RunsInside,
  SCRIPT_LINE_BYTES,
  scriptLine,
  type WorkingCopy,
} from "./recipient";
import { FAILURE_TAIL_BYTES, failureOf } from "./useFailure";

/** A task's open environment, as a protected run reaches it: through its driver's exec face alone. */
export type RunEnvironment = RunsInside & {
  exec(command: readonly string[], values?: ExecValues): Promise<Exec>;
};

/**
 * Finds files inside: the folder's real path, then for each asked word the
 * path it is started by, its real path, and whether the crew's own user could
 * change it (`w`) or start it (`x`). A word that names no regular file answers
 * three empty fields. Each field ends with a NUL, and a path keeps a line
 * break it ends with.
 */
const LOOK = String.raw`
cd -- "$1" || exit 3
shift
tell() { printf '%s\000' "$1"; }
changeable() {
  up=$1
  while [ ! -w "$up" ]; do
    [ "$up" != / ] || return 1
    up=${"$"}{up%/*}
    up=${"$"}{up:-/}
  done
}
here=$(pwd -P && printf x)
tell "${"$"}{here%?x}"
while [ $# -gt 0 ]; do
  at=
  if [ "$1" = search ]; then
    rest=$PATH:
    while [ -n "$rest" ]; do
      folder=${"$"}{rest%%:*}
      rest=${"$"}{rest#*:}
      case $folder in /*) ;; *) continue ;; esac
      if [ -f "$folder/$2" ] && [ -x "$folder/$2" ]; then
        at=$folder/$2
        break
      fi
    done
  else
    case $2 in /*) at=$2 ;; *) at=./$2 ;; esac
  fi
  shift 2
  if [ -n "$at" ] && [ -f "$at" ] && found=$(readlink -f "$at" && printf x); then
    found=${"$"}{found%?x}
    marks=
    if changeable "$found"; then marks=w; fi
    if [ -x "$found" ]; then marks="$marks"x; fi
    tell "$at"
    tell "$found"
    tell "$marks"
  else
    tell ""
    tell ""
    tell ""
  fi
done
`;
const NO_FOLDER = 3;

/** Writes its input as one file that only the crew's own user reads. */
const WRITE = String.raw`umask 077
mkdir -p "$1" && cat >"$1/$2" && chmod "$3" "$1/$2"`;

/** Says on the error stream that the program is next, so a start that never came is told from the program's own end. */
const START = String.raw`cd -- "$1" || exit 126
printf '%s\n' "$2" >&2
shift 2
exec "$@"`;

/** Every file under a folder, links included and never followed. */
const LEFT = String.raw`find "$1" ! -type d -exec sh -c 'for file; do printf "%s\000" "$file"; done' sh {} +`;

const sh = (script: string, ...words: string[]) => ["/bin/sh", "-c", script, "sh", ...words];

type Word = { search: string } | { file: string };
type Found = { at: string; real: string; changeable: boolean; starts: boolean };

class NotAllowed extends Error {}

/** The last bytes a run wrote, kept in memory and never on a disk. */
class Tail {
  private kept = Buffer.alloc(0);

  add(chunk: Buffer): void {
    this.kept = Buffer.concat([this.kept, chunk]).subarray(-FAILURE_TAIL_BYTES);
  }

  text(): string {
    return this.kept.toString("utf8");
  }
}

/** Runs one of the app's own commands inside, and throws when it did not run there. */
async function ask(
  environment: RunEnvironment,
  command: readonly string[],
  given: {
    /** A file here whose bytes become the command's input. */
    input?: string;
    values?: ExecValues;
    output?: (chunk: Buffer) => void | Promise<void>;
  } = {},
): Promise<number | null> {
  const { child, ended } = await environment.exec(command, given.values);
  const { stdin, stdout, stderr } = child;
  if (!stdin || !stdout || !stderr) throw new Error("The environment gave a command no streams.");
  stderr.resume();
  // A command that ends early closes its input; its exit says so.
  const sent = given.input
    ? pipeline(createReadStream(given.input), stdin).catch(() => undefined)
    : undefined;
  stdin.on("error", () => {});
  if (!sent) stdin.end();
  try {
    for await (const chunk of stdout) await given.output?.(chunk as Buffer);
  } catch (error) {
    child.kill("SIGTERM");
    throw error;
  }
  await sent;
  const end = await ended;
  if (end.failure) throw new EnvironmentError(end.failure);
  return end.code;
}

/** Runs a command, and answers its exit code and what it printed. */
async function printed(
  environment: RunEnvironment,
  command: readonly string[],
  given: { input?: string; values?: ExecValues } = {},
): Promise<{ code: number | null; output: Buffer }> {
  const chunks: Buffer[] = [];
  const code = await ask(environment, command, {
    ...given,
    output: (one) => void chunks.push(one),
  });
  return { code, output: Buffer.concat(chunks) };
}

async function look(
  environment: RunEnvironment,
  folder: string,
  words: readonly Word[],
  values?: ExecValues,
): Promise<{ cwd: string; found: (Found | undefined)[] } | "folder"> {
  const pairs = words.flatMap((word) =>
    "search" in word ? ["search", word.search] : ["file", word.file],
  );
  const { code, output } = await printed(environment, sh(LOOK, folder, ...pairs), {
    ...(values ? { values } : {}),
  });
  if (code === NO_FOLDER) return "folder";
  const [cwd = "", ...fields] = output.toString("utf8").split("\0");
  // Each field ends with a NUL, so the split leaves one empty string after the last.
  if (code !== 0 || !cwd || fields.length !== words.length * 3 + 1)
    throw new Error("The environment did not say where the run's files are.");
  const found = words.map((_, index): Found | undefined => {
    const [at = "", real = "", marks = ""] = fields.slice(index * 3, index * 3 + 3);
    if (!at || !real.startsWith("/")) return undefined;
    return { at, real, changeable: marks.includes("w"), starts: marks.includes("x") };
  });
  return { cwd, found };
}

/** Reads a file out over the stream: its digest, worked out here, its first bytes, and with `keep` a copy here. */
async function read(
  environment: RunEnvironment,
  path: string,
  keep?: string,
): Promise<{ sha256: string; head: Buffer }> {
  const hash = createHash("sha256");
  let head = Buffer.alloc(0);
  const copy = keep ? await open(keep, "wx", 0o600) : undefined;
  try {
    const code = await ask(environment, ["cat", path], {
      output: async (chunk) => {
        hash.update(chunk);
        if (head.length < SCRIPT_LINE_BYTES)
          head = Buffer.concat([head, chunk]).subarray(0, SCRIPT_LINE_BYTES);
        await copy?.writeFile(chunk);
      },
    });
    if (code !== 0) throw new Error("A file the run names could not be read inside.");
  } finally {
    await copy?.close();
  }
  return { sha256: hash.digest("hex"), head };
}

/** Whether a system starts this file by itself, on whichever system the environment runs. */
const native = (head: Buffer) => nativeHead(head, "linux") || nativeHead(head, "darwin");

/** A file the run starts from: where it is, or a private copy written from `kept` right before the start. */
type Part = { slot: string; bound: Bound; found: Found; kept?: string; mode: string };

/**
 * Binds an exact recipient in a task's own environment (docs/secrets.md, "In
 * a task's environment"), by the rules `prepareRecipient` holds on a
 * computer: every file the approval covers is read out through the driver and
 * digested here, a changeable script and every file argument run from a
 * private copy, and a native program runs where it is and is read again right
 * before the start. The copies wait on this computer, where nothing inside
 * reaches them, and are written inside only for the start.
 *
 * `inPlace` is as there: the script and file arguments run where they are.
 * A program, or an interpreter, starts by the path it was found at, since
 * exec carries no other name for it: BusyBox and a Python environment both
 * read theirs.
 */
export async function prepareInside(
  input: {
    argv: string[];
    cwd: string;
    env: Record<string, string>;
    place?: WorkingCopy;
  },
  environment: RunEnvironment,
  runDir: string,
  inPlace = false,
): Promise<PreparedRecipient | RecipientRefusal> {
  if (!posix.isAbsolute(input.cwd)) return { refused: "folder" };
  const names = Object.keys(input.env);
  if (names.some((name) => keepsHostVariable(name, "linux"))) return { refused: "variable" };
  const [program, ...rest] = input.argv;
  if (!program) return { refused: "program" };
  const words: Word[] = [
    program.includes("/") ? { file: program } : { search: program },
    ...rest.map((file) => ({ file })),
  ];
  let first: Awaited<ReturnType<typeof look>>;
  try {
    // The names go with nothing in them, so the driver refuses here one it would refuse at the start.
    first = await look(
      environment,
      input.cwd,
      words,
      Object.fromEntries(names.map((name) => [name, ""])),
    );
  } catch (error) {
    if (error instanceof EnvironmentError && error.failure.field?.startsWith("env."))
      return { refused: "variable" };
    throw error;
  }
  if (first === "folder") return { refused: "folder" };
  const { cwd } = first;
  const [source, ...files] = first.found;
  if (!source) return { refused: "program" };

  await mkdir(join(runDir, "inputs"), { recursive: true, mode: 0o700 });
  const kept = (slot: string) => join(runDir, "inputs", slot);
  const own = await read(environment, source.real, source.changeable ? kept("program") : undefined);
  const line = scriptLine(own.head);
  if (line === "unbound") return { refused: "interpreter" };
  if (!line && !(native(own.head) && source.starts)) return { refused: "program" };
  const copied = source.changeable && line !== undefined;
  // Only its first bytes say a program is native, and one starts where it is, so its copy goes at once.
  if (!copied) await rm(kept("program"), { force: true });
  const executable: Part = {
    slot: "program",
    found: source,
    bound: { path: source.real, sha256: own.sha256, copied },
    ...(copied ? { kept: kept("program") } : {}),
    mode: "500",
  };
  let interpreter: (Part & { word: Word; arg?: string }) | undefined;
  if (line) {
    const word = "search" in line ? line : { file: line.interpreter };
    const there = await look(environment, cwd, [word]);
    const found = there === "folder" ? undefined : there.found[0];
    if (!found?.starts) return { refused: "interpreter" };
    const { sha256, head } = await read(environment, found.real);
    // A script here names an interpreter of its own, which nothing would bind.
    if (!native(head)) return { refused: "interpreter" };
    interpreter = {
      slot: "interpreter",
      found,
      word,
      bound: { path: found.real, sha256, copied: false },
      mode: "500",
      ...("arg" in line && line.arg ? { arg: line.arg } : {}),
    };
  }
  const inputs: (Part & { index: number })[] = [];
  for (const [offset, found] of files.entries()) {
    if (!found) continue;
    const index = offset + 1;
    const slot = String(index);
    const copy = inPlace ? {} : { kept: kept(slot) };
    const { sha256 } = await read(environment, found.real, copy.kept);
    const bound = { path: found.real, sha256, copied: !inPlace };
    inputs.push({ slot, index, found, bound, ...copy, mode: "400" });
  }

  const facts: RecipientFacts = {
    executable: executable.bound,
    ...(interpreter
      ? {
          interpreter: {
            ...interpreter.bound,
            ...(interpreter.arg ? { arg: interpreter.arg } : {}),
          },
        }
      : {}),
    argv: [...input.argv],
    inputs: inputs.map(({ index, bound: { path, sha256 } }) => ({ index, path, sha256 })),
    cwd,
    env: { ...input.env },
    delivery: "environment",
    environment: {
      name: environment.name,
      ...(environment.provider !== undefined ? { provider: environment.provider } : {}),
    },
  };
  // In place, a script and the file arguments are read where they are, unchecked at the start.
  const placed = (part: Part) => inPlace && part !== interpreter && !(part === executable && !line);
  const parts: Part[] = [executable, ...(interpreter ? [interpreter] : []), ...inputs];
  const written = parts.filter((part) => part.kept && !placed(part));
  const again = parts.filter((part) => !part.kept && !placed(part));

  const check = async (): Promise<boolean> => {
    try {
      const now = await look(environment, input.cwd, words);
      if (now === "folder" || now.cwd !== cwd || now.found[0]?.real !== source.real) return false;
      if (interpreter) {
        const there = await look(environment, cwd, [interpreter.word]);
        if (there === "folder" || there.found[0]?.real !== interpreter.found.real) return false;
      }
      const digests = await Promise.all(again.map(({ found }) => read(environment, found.real)));
      return again.every(({ bound }, index) => digests[index]?.sha256 === bound.sha256);
    } catch {
      return false;
    }
  };

  /** Writes the checked copies into `folder` and reads each back; false when one is not what was checked. */
  const write = async (folder: string): Promise<boolean> => {
    for (const part of written) {
      const [into, name] = copyOf(folder, part);
      const code = await ask(environment, sh(WRITE, into, name, part.mode), {
        ...(part.kept ? { input: part.kept } : {}),
      });
      if (code !== 0) throw new Error("A checked copy could not be written inside.");
      if ((await read(environment, `${into}/${name}`)).sha256 !== part.bound.sha256) return false;
    }
    return true;
  };

  const command = (folder: string): string[] => {
    const from = (part: Part, otherwise: string) =>
      written.includes(part) ? copyOf(folder, part).join("/") : otherwise;
    const args = rest.map((arg, offset) => {
      const file = inputs.find(({ index }) => index === offset + 1);
      return file ? from(file, arg) : arg;
    });
    return interpreter
      ? [
          interpreter.found.at,
          ...(interpreter.arg ? [interpreter.arg] : []),
          from(executable, source.real),
          ...args,
        ]
      : [from(executable, source.at), ...args];
  };

  /** How many files the run left beside its copies, a changed copy included. */
  const left = async (folder: string): Promise<number> => {
    const { code, output } = await printed(environment, sh(LEFT, folder));
    if (code !== 0) return 0;
    const files = output.toString("utf8").split("\0").slice(0, -1);
    const given = new Map(
      written.map((part) => [copyOf(folder, part).join("/"), part.bound.sha256] as const),
    );
    let count = 0;
    for (const file of files) {
      const digest = given.get(file);
      if (!digest || (await read(environment, file)).sha256 !== digest) count += 1;
    }
    return count;
  };

  const start = async (
    folder: string,
    values: Record<string, string>,
    authorized: () => boolean,
    launched?: () => void,
  ): Promise<LaunchResult> => {
    const mark = `infinitary-start-${randomUUID()}`;
    let exec: Exec;
    try {
      exec = await environment.exec(sh(START, cwd, mark, ...command(folder)), () => {
        // The driver's process starts in this same turn, so nothing comes between this answer and it.
        if (!authorized()) throw new NotAllowed();
        return values;
      });
    } catch (error) {
      if (error instanceof NotAllowed) return "changed";
      throw error;
    }
    const { child, ended } = exec;
    child.stdin?.on("error", () => {});
    child.stdin?.end();
    const [errors, output] = [new Tail(), new Tail()];
    let started = false;
    let before = Buffer.alloc(0);
    child.stdout?.on("data", (chunk: Buffer) => output.add(chunk));
    child.stderr?.on("data", (chunk: Buffer) => {
      if (started) {
        errors.add(chunk);
        return;
      }
      before = Buffer.concat([before, chunk]);
      const at = before.indexOf(`${mark}\n`);
      if (at === -1) return;
      started = true;
      launched?.();
      errors.add(before.subarray(at + mark.length + 1));
    });
    const end: ExecEnd = await ended;
    // The shell that starts the program ended by itself, or the driver refused the command by a field.
    if (!started && end.code && (!end.failure || end.failure.kind === "spec"))
      return { notStarted: "other" };
    if (end.failure) throw new EnvironmentError(end.failure);
    if (!started) throw new Error("The run's start was never seen.");
    const result = end.code === null ? { signal: end.signal ?? "unknown" } : { exitCode: end.code };
    // The run has ended whatever a later look inside says, so none of these takes its end away.
    const failure = await failureOf(
      result,
      { errors: errors.text(), output: output.text() },
      {
        slotFolders: written
          .filter((part) => part === executable)
          .map((part) => copyOf(folder, part)[0]),
        inputs: written
          .filter((part) => part !== executable)
          .map((part) => copyOf(folder, part).join("/")),
        copies: written.map((part) => copyOf(folder, part).join("/")),
      },
      // i18n-exempt: a shell command
      async (path) => (await ask(environment, sh('[ -e "$1" ] || [ -L "$1" ]', path))) === 0,
    ).catch(() => undefined);
    const filesRemoved = await left(folder).catch(() => 0);
    return {
      ...result,
      ...(filesRemoved > 0 ? { filesRemoved } : {}),
      ...(failure ? { failure } : {}),
    };
  };

  const root = input.place ? await realpath(input.place.root).catch(() => undefined) : undefined;
  return {
    facts,
    ...operationKeys(
      facts,
      input.place && root ? { ...input.place, root, named: input.place.root } : undefined,
      posix,
    ),
    // Every file that runs where it is, is read again: who else could change it is only known inside.
    checkedAgain: again.map(({ bound }) => bound.path),
    check,
    launch: async (values, _base, authorized, launched) => {
      const given: Record<string, string> = {};
      for (const [name, value] of Object.entries(values)) {
        if (value.includes(0)) return "undeliverable";
        given[name] = value.toString("utf8");
      }
      let folder: string | undefined;
      let sent = false;
      try {
        // Outside every shared folder, so the copies are in this environment alone.
        const made = await printed(environment, ["mktemp", "-d", "/tmp/infinitary-run-XXXXXXXXXX"]);
        const named = made.output.toString("utf8").trimEnd();
        if (made.code !== 0 || !named.startsWith("/tmp/"))
          throw new Error("The environment made no private folder for the run.");
        folder = named;
        if (!(await write(folder)) || !(await check())) return "changed";
        const allowed = () => {
          sent = authorized();
          return sent;
        };
        return await start(folder, given, allowed, launched);
      } catch (error) {
        // Once the values were sent the end is unknown; before that, nothing received one.
        if (sent) throw error;
        return { notStarted: "other" };
      } finally {
        if (folder) await ask(environment, ["rm", "-rf", folder]).catch(() => undefined);
      }
    },
    dispose: async () => {
      await rm(runDir, { recursive: true, force: true });
    },
  };
}

/** A copy's own folder inside, named as the failure reasons read it, and its file's own name. */
function copyOf(folder: string, part: Part): [string, string] {
  return [`${folder}/inputs/${part.slot}`, posix.basename(part.found.real)];
}
