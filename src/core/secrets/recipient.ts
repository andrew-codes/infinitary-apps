import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import {
  access,
  chmod,
  copyFile,
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rm,
  stat,
} from "node:fs/promises";
import {
  basename,
  delimiter,
  dirname,
  extname,
  isAbsolute,
  join,
  type PlatformPath,
  posix,
  relative,
  resolve,
  sep,
  win32,
} from "node:path";
import type { SecretUseFailure } from "@shared/secretUseFailure";
import { hostPlatform } from "../platform";
import { windowsGit } from "../windowsGit";
import { readRunOutput, type SourceOutput } from "./bringOutput";
import { canonical, sha256 } from "./custody";
import {
  errorTail,
  failureOf,
  presentHere,
  type RunCopies,
  type StartCode,
  startCode,
} from "./useFailure";

/**
 * The only names a recipient keeps from the host environment (docs/secrets.md,
 * "The recipient"). Everything else - the task channel, the app's git sign-in
 * helper, the crewmate's own variables - is dropped, and a mapping onto one of
 * these names is refused rather than overwritten. `INFINITARY_GIT_DIR` names
 * the app's git tree for its `git` launcher (`scripts/git-launcher.c`), which
 * is first on the search path: without it that launcher steps aside, finds
 * itself again and exits 127.
 */
export const RECIPIENT_VARIABLES = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "LC_MESSAGES",
  "TZ",
  "TMPDIR",
  "TERM",
  "INFINITARY_GIT_DIR",
] as const;

/**
 * The names a recipient on Windows keeps besides those: what a Windows
 * program needs to start and find its own folders. Windows itself refuses
 * many programs without `SystemRoot`, and a command without an extension is
 * found through `PATHEXT`.
 */
export const WINDOWS_RECIPIENT_VARIABLES = [
  "SystemRoot",
  "SystemDrive",
  "windir",
  "ComSpec",
  "PATHEXT",
  "USERPROFILE",
  "USERNAME",
  "APPDATA",
  "LOCALAPPDATA",
  "ProgramData",
  "ProgramFiles",
  "ProgramFiles(x86)",
  "ProgramW6432",
  "CommonProgramFiles",
  "TEMP",
  "TMP",
  "HOMEDRIVE",
  "HOMEPATH",
  "OS",
  "NUMBER_OF_PROCESSORS",
  "PROCESSOR_ARCHITECTURE",
] as const;

/** The names a recipient keeps from the host on this platform. */
export function recipientVariables(platform: NodeJS.Platform = hostPlatform()): readonly string[] {
  return platform === "win32"
    ? [...RECIPIENT_VARIABLES, ...WINDOWS_RECIPIENT_VARIABLES]
    : RECIPIENT_VARIABLES;
}

/**
 * Whether a request's variable is one a recipient keeps from the host, which
 * a mapping may not overwrite. Windows reads a variable's name in any case,
 * so there `Path` is `PATH`.
 */
export function keepsHostVariable(
  name: string,
  platform: NodeJS.Platform = hostPlatform(),
): boolean {
  const kept = recipientVariables(platform);
  if (platform !== "win32") return kept.includes(name);
  const folded = name.toUpperCase();
  return kept.some((keep) => keep.toUpperCase() === folded);
}

/** The program extensions Windows starts directly, without a shell to read the file. */
const WINDOWS_PROGRAMS = [".exe", ".com"];

/** Whether Windows starts this file as a program, rather than a script an interpreter reads. */
export function windowsProgram(path: string): boolean {
  return WINDOWS_PROGRAMS.includes(win32.extname(path).toLowerCase());
}

/**
 * The file names a command name may be on Windows' search path: itself when
 * it names a program, else that name as a program. A batch file is never
 * one: Windows runs it only through a shell, which a recipient never asks.
 */
export function windowsProgramNames(name: string): string[] {
  if (windowsProgram(name)) return [name];
  if (extname(name) !== "") return [];
  return WINDOWS_PROGRAMS.map((extension) => `${name}${extension}`);
}

/**
 * Where a script's `#!` line points on Windows: a POSIX path such as
 * `/bin/sh` or `/usr/bin/bash` names that program in the Git for Windows the
 * app uses, as its Git Bash reads it (`/bin` is its `usr\bin`), so a script
 * written for Git Bash runs as it would there. Undefined where it names no
 * such place.
 */
export function windowsInterpreter(
  interpreter: string,
  gitRoot: string | undefined,
): string | undefined {
  if (!gitRoot || !interpreter.startsWith("/") || interpreter.startsWith("//")) return undefined;
  const parts = interpreter.split("/").filter((part) => part.length > 0);
  const name = parts.pop();
  if (!name) return undefined;
  const folder = parts.join("/");
  const inGit = folder === "bin" || folder === "usr/bin" ? ["usr", "bin"] : parts;
  return win32.join(gitRoot, ...inGit, windowsProgram(name) ? name : `${name}.exe`);
}

/**
 * Where a Windows recipient looks a name up, in Git Bash's own order: the Git
 * for Windows the app uses (`mingw64\\bin`, then `usr\\bin`) before Windows'
 * search path, so `bash` or `#!/usr/bin/env bash` means the program Git Bash
 * would run, never WSL's `bash.exe` in System32. Unchanged without that Git.
 */
export function gitBashSearchPath(searchPath: string, gitRoot: string | undefined): string {
  if (!gitRoot) return searchPath;
  const own = [win32.join(gitRoot, "mingw64", "bin"), win32.join(gitRoot, "usr", "bin")];
  return [...own, ...searchPath.split(win32.delimiter).filter((dir) => dir.length > 0)].join(
    win32.delimiter,
  );
}

/**
 * A file the approval covers, by its real path and digest. `copied` says it
 * runs from a private copy because this user could change it; otherwise
 * nothing this user runs can replace it, and it runs in place.
 */
export type Bound = { path: string; sha256: string; copied: boolean };

/**
 * The task's own environment a run starts in (docs/secrets.md, "In a task's
 * environment"): what the person knows it by, and who keeps the machine when
 * it is not one of the person's computers. Every key a saved decision may
 * name holds it, so a decision for a run on the computer never meets one here.
 */
export type RunsInside = { name: string; provider?: string };

/** Every fact an approval covers. Reasons and labels are not facts; they are shown beside them. */
export type RecipientFacts = {
  /** The program the request names, found from the working folder or on the search path. */
  executable: Bound;
  /** The interpreter a `#!` line names, when the program is a script; it is started directly. */
  interpreter?: Bound & { arg?: string };
  /** The arguments as the requester named them. */
  argv: string[];
  /** File arguments, each run from a private copy rather than its mutable path. */
  inputs: (Omit<Bound, "copied"> & { index: number })[];
  cwd: string;
  /** Recipient variable to secret reference. */
  env: Record<string, string>;
  delivery: "environment";
  /** Absent for a run on the computer itself. */
  environment?: RunsInside;
};

/**
 * Whether the run's secrets reach a machine its provider keeps. No saved
 * decision covers such a run (docs/secrets.md, "In a task's environment").
 */
export function leavesComputers(facts: Pick<RecipientFacts, "environment">): boolean {
  return facts.environment?.provider !== undefined;
}

/**
 * Which check a recipient failed, as a typed fact the crew's pre-check names
 * (docs/secrets.md, "The crew's pre-check"): the working folder, a variable a
 * recipient keeps from the host, the program, the interpreter a script's
 * `#!` line names, or one of Infinitary's own task commands named as the
 * program, its interpreter or a file argument (`task-command`). Never a path
 * or a value.
 */
export type RecipientRefusal = {
  refused: "folder" | "variable" | "program" | "interpreter" | "task-command";
};

/**
 * Which parts of a run start from a private copy (docs/secrets.md, "The
 * crew's pre-check"): a native program or interpreter, a script, and file
 * arguments. A copied script or program runs without the files beside it, and
 * a file argument's copy is read-only.
 */
export type CopiedSlot = "program" | "interpreter" | "script" | "files";

/**
 * The working copy the app made for the asking task, and the repository it
 * is a copy of (docs/secrets.md, "A decision that follows the project").
 * Only the host names it, from the task record, never the request.
 */
export type WorkingCopy = { root: string; project: string };

/**
 * Whether a run of these facts starts its script or a file argument from a
 * private copy, whose folder is removed when the use ends, so a file saved
 * beside one is lost (docs/secrets.md, "Files a run saves"). A program alone,
 * with no script or file argument, has no such place of its own to save to. A
 * run bound in place carries the same facts, so the caller rules that out.
 */
export function runsFromPrivateCopy(facts: RecipientFacts): boolean {
  return facts.inputs.length > 0 || (facts.interpreter !== undefined && facts.executable.copied);
}

/**
 * Which parts of a run start from private copies, read from its bound facts
 * alone, so a computer that runs work and the home name them alike. A run
 * bound in place carries the same facts, so the caller rules that out.
 */
export function copiedSlots(facts: RecipientFacts): CopiedSlot[] {
  const slots: CopiedSlot[] = [];
  if (facts.executable.copied) slots.push(facts.interpreter ? "script" : "program");
  if (facts.interpreter?.copied) slots.push("interpreter");
  if (facts.inputs.length > 0) slots.push("files");
  return slots;
}

/**
 * How a launched program ended. `filesRemoved` is how many files it left in
 * the run's private folder, which goes when the use ends: a number only, never
 * a name or content, and absent when it left none or they could not be read.
 * `failure` is why a run that failed did, from the closed list (`failureOf`),
 * worked out before the folder goes; `notStarted` is a start the system
 * refused, so nothing ran.
 */
export type LaunchResult =
  | { exitCode: number; filesRemoved?: number; failure?: SecretUseFailure }
  | { signal: string; filesRemoved?: number; failure?: SecretUseFailure }
  | { notStarted: StartCode }
  | "changed"
  | "undeliverable";

export type PreparedRecipient = {
  facts: RecipientFacts;
  /**
   * The operation key a saved rule binds: every fact above, none of this run's
   * private paths, so a reviewed script keeps its rule across runs while any
   * change to its code, interpreter, inputs, arguments or mapping asks again.
   * Inside the asking task's working copy it names those paths by repository
   * and path inside it (`operationKeys`), so the rule follows the project.
   */
  operation: string;
  /**
   * Every key a saved decision may name for this run: `operation` first, then
   * the folder-bound key a decision saved before named, so it keeps matching.
   */
  operations: string[];
  /** `operation` names the project (`operationKeys`), so an exact-run Allow saved for it before follows the project. */
  follows?: true;
  /**
   * The program or interpreter paths that run where they are although this
   * user could change them: a native program, checked again right before it
   * starts. Shown beside the facts, never one of them.
   */
  checkedAgain?: string[];
  /** Recheck every bound digest and the working folder. */
  check(): Promise<boolean>;
  /**
   * Recheck, then synchronously verify authorization at spawn, then call
   * `launched` once the program started. Output stays private.
   */
  launch(
    values: Record<string, Buffer>,
    base: NodeJS.ProcessEnv,
    authorized: () => boolean,
    launched?: () => void,
  ): Promise<LaunchResult>;
  /** Remove copies and private output. Removal is not secure erasure. */
  dispose(): Promise<void>;
};

/**
 * Bind an exact recipient (docs/secrets.md, "The recipient"). The program, its
 * interpreter and every argument naming a regular file are bound by digest.
 * Each one this user could change - by writing it or any folder above it - is
 * copied into this run's private folder and runs from there; one it cannot
 * change runs in place and is hashed again right before it starts. A native
 * program or interpreter (`nativeProgram`) runs in place and is hashed again
 * too, whoever could change it, since it needs the libraries beside it, as a
 * Windows program does (the captain's choice on INF-7917's plan). A script's
 * interpreter is started directly with the script's copy, so neither the
 * script's `#!` line nor the search path is read again at launch. A shell is
 * never asked to evaluate a command string the request did not name as a
 * file. Sibling files a script reads while it runs are not bound, and the
 * approval says so.
 *
 * `inPlace` is a run a task's allowance covers (docs/secrets.md, "Allow for
 * this task") or one whose every secret is Always allowed ("Always allowed"),
 * neither of which names a script: the program that runs - the binary, or a
 * script's interpreter - is bound as above, while the script and
 * file arguments run where they are, unchecked at launch, so a script's own
 * imports work. Its facts and operation key are the same as the exact run's,
 * so every saved decision meets it as it meets that run.
 *
 * `commands` are the real paths of Infinitary's own command folders
 * (`axi-bin`, `load-bin`): a program, interpreter or file argument inside one
 * is refused (`task-command`), since those commands reach their task only
 * from its own shell, which a recipient never is.
 */
export async function prepareRecipient(
  input: {
    argv: string[];
    cwd: string;
    env: Record<string, string>;
    place?: WorkingCopy;
    commands?: readonly string[];
  },
  runDir: string,
  searchPath: string,
  capture?: { limitMs: number; authorized(): boolean; receive(output: SourceOutput): void },
  inPlace = false,
): Promise<PreparedRecipient | RecipientRefusal> {
  if (!isAbsolute(input.cwd)) return { refused: "folder" };
  const platform = hostPlatform();
  const windows = platform === "win32";
  if (Object.keys(input.env).some((name) => keepsHostVariable(name, platform)))
    return { refused: "variable" };
  let cwd: string;
  try {
    cwd = await realpath(input.cwd);
    if (!(await stat(cwd)).isDirectory()) return { refused: "folder" };
  } catch {
    return { refused: "folder" };
  }
  const [program, ...rest] = input.argv;
  if (!program) return { refused: "program" };
  const named = program.includes("/") || (windows && program.includes("\\"));
  const gitRoot = windows ? windowsGit()?.root : undefined;
  const lookup = windows ? gitBashSearchPath(searchPath, gitRoot) : searchPath;
  const source = named
    ? await regularFile(resolve(cwd, program))
    : await onSearchPath(program, lookup, windows);
  if (!source) return { refused: "program" };
  const own = await commandFolders(input.commands ?? []);
  if (insideAny(source, own)) return { refused: "task-command" };
  if (
    capture &&
    !(await access(source, constants.X_OK).then(
      () => true,
      () => false,
    ))
  )
    return { refused: "program" };

  await mkdir(join(runDir, "inputs"), { recursive: true, mode: 0o700 });
  await mkdir(join(runDir, "out"), { recursive: true, mode: 0o700 });
  /** Where each bound file runs from, and the digest it must still have there. */
  const runs = new Map<string, { path: string; sha256: string }>();
  const checkedAgain: string[] = [];
  // A Windows or native program needs the libraries beside it, so it runs where
  // it is and is hashed again right before it starts (docs/secrets.md, "The recipient").
  const runsInPlace = async (from: string): Promise<boolean> => {
    const mutable = await changeable(from);
    if (!mutable) return true;
    if ((windows && windowsProgram(from)) || (await nativeProgram(from, platform))) {
      checkedAgain.push(from);
      return true;
    }
    return false;
  };
  const bind = async (slot: string, from: string, mode: number): Promise<Bound> => {
    if (await runsInPlace(from)) {
      const bound = { path: from, sha256: await digestFile(from) };
      runs.set(slot, bound);
      return { ...bound, copied: false };
    }
    const folder = join(runDir, "inputs", slot);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const path = join(folder, basename(from));
    // A clone where the file system makes one, so a large program costs no copy.
    await copyFile(from, path, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
    await chmod(path, mode);
    const digest = await digestFile(path);
    runs.set(slot, { path, sha256: digest });
    return { path: from, sha256: digest, copied: true };
  };

  // In place, a script is read where it is; only its interpreter is bound.
  // Its facts say what an exact run of it would, so both meet one decision.
  const placed = async (from: string): Promise<Bound> => ({
    path: from,
    sha256: await digestFile(from),
    copied: !(await runsInPlace(from)),
  });
  const scripted =
    inPlace && !capture && (await scriptInterpreter(source, lookup, windows)) !== undefined;
  const executable = scripted ? await placed(source) : await bind("program", source, 0o500);
  const programPath = runs.get("program")?.path ?? source;
  const shebang = await scriptInterpreter(programPath, lookup, windows);
  if (shebang === "unbound") return { refused: "interpreter" };
  if (shebang && insideAny(shebang.path, own)) return { refused: "task-command" };
  // Windows starts only a program directly: anything else needs a `#!` line naming one.
  if (windows && !shebang && !windowsProgram(source)) return { refused: "program" };
  const interpreter = shebang
    ? {
        ...(await bind("interpreter", shebang.path, 0o500)),
        ...(shebang.arg ? { arg: shebang.arg } : {}),
      }
    : undefined;

  const inputs: RecipientFacts["inputs"] = [];
  const launchArgs: string[] = [];
  for (const [offset, arg] of rest.entries()) {
    const index = offset + 1;
    const file = await regularFile(resolve(cwd, arg));
    if (!file) {
      launchArgs.push(arg);
      continue;
    }
    if (insideAny(file, own)) return { refused: "task-command" };
    // A bring cannot snapshot a file that might hold source values.
    if (capture) return { refused: "program" };
    if (inPlace) {
      // Read where it is, by the argument as named; its digest is still a fact.
      inputs.push({ index, path: file, sha256: await digestFile(file) });
      launchArgs.push(arg);
      continue;
    }
    // A file argument is always copied: it is input the recipient reads, not a program.
    const folder = join(runDir, "inputs", String(index));
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const path = join(folder, basename(file));
    await copyFile(file, path, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
    await chmod(path, 0o400);
    const digest = await digestFile(path);
    runs.set(String(index), { path, sha256: digest });
    inputs.push({ index, path: file, sha256: digest });
    launchArgs.push(path);
  }

  const facts: RecipientFacts = {
    executable,
    ...(interpreter ? { interpreter } : {}),
    argv: [...input.argv],
    inputs,
    cwd,
    env: { ...input.env },
    delivery: "environment",
  };
  const interpreterPath = runs.get("interpreter")?.path;
  const command = interpreterPath
    ? {
        path: interpreterPath,
        args: [...(shebang?.arg ? [shebang.arg] : []), programPath, ...launchArgs],
        argv0: shebang?.name ?? interpreterPath,
      }
    : { path: programPath, args: launchArgs, argv0: program };

  /**
   * The run's own copies by the paths it was started with and by their real
   * paths, since a program may name either in its errors (Node names its
   * script by its real path).
   */
  const runCopies = async (): Promise<RunCopies> => {
    const real = await realpath(runDir).catch(() => runDir);
    const both = (path: string) =>
      real === runDir ? [path] : [path, join(real, relative(runDir, path))];
    const slotFolders = (["program", "interpreter"] as const)
      .filter((slot) => runs.get(slot)?.path.startsWith(join(runDir, "inputs", slot)))
      .flatMap((slot) => both(join(runDir, "inputs", slot)));
    const copiedInputs = inputs
      .map((file) => runs.get(String(file.index))?.path)
      .filter((path): path is string => path !== undefined)
      .flatMap(both);
    const copiedSlots = (["program", "interpreter"] as const)
      .map((slot) => runs.get(slot)?.path)
      .filter((path): path is string => path?.startsWith(join(runDir, "inputs")) === true)
      .flatMap(both);
    return { slotFolders, inputs: copiedInputs, copies: [...copiedSlots, ...copiedInputs] };
  };

  const check = async (): Promise<boolean> => {
    try {
      if ((await realpath(input.cwd)) !== cwd) return false;
      for (const bound of runs.values())
        if ((await digestFile(bound.path)) !== bound.sha256) return false;
      return true;
    } catch {
      return false;
    }
  };

  const root = input.place ? await realpath(input.place.root).catch(() => undefined) : undefined;
  const keys = operationKeys(
    facts,
    input.place && root ? { ...input.place, root, named: input.place.root } : undefined,
    undefined,
    checkedAgain,
  );

  return {
    facts,
    ...keys,
    checkedAgain,
    check,
    launch: async (values, base, authorized, launched) => {
      const env = recipientBase(base, platform, gitRoot);
      for (const [name, value] of Object.entries(values)) {
        if (value.includes(0)) return "undeliverable";
        env[name] = value.toString("utf8");
      }
      if (capture) {
        if (!(await check()) || !authorized() || !capture.authorized()) return "changed";
        const result = readRunOutput(
          command.path,
          command.args,
          {
            argv0: command.argv0,
            cwd,
            env,
          },
          capture.limitMs,
        );
        for (const name of Object.keys(values)) delete env[name];
        const output = await result;
        capture.receive(output);
        if (output === "changed") return "changed";
        if (output === "too-large") return "undeliverable";
        if ("output" in output) return { exitCode: 0 };
        return output.failed.exitCode !== undefined
          ? { exitCode: output.failed.exitCode }
          : { signal: output.failed.signal ?? "unknown" };
      }
      // Readable too: the reason is read back through the handles the run
      // wrote, never by their paths, which the run could replace.
      const stdout = await open(join(runDir, "out", "stdout"), "w+", 0o600);
      try {
        const stderr = await open(join(runDir, "out", "stderr"), "w+", 0o600);
        try {
          // Finish every awaited launch check before the owner's synchronous
          // authorization check. No await separates that decision from spawn.
          if (!(await check()) || !authorized()) return "changed";
          const ended = await new Promise<
            { exitCode: number } | { signal: string } | { notStarted: unknown }
          >((settle, fail) => {
            let started = false;
            let child: ReturnType<typeof spawn>;
            try {
              child = spawn(command.path, command.args, {
                argv0: command.argv0,
                cwd,
                env,
                stdio: ["ignore", stdout.fd, stderr.fd],
                // The installed app has no console: a console program opens none.
                windowsHide: true,
              });
            } catch (error) {
              // Node throws a refused start, such as ENOEXEC, for every code
              // outside the few it reports as an error event: nothing ran.
              settle({ notStarted: error });
              return;
            }
            // Before its start event the system refused the start: nothing ran.
            child.once("error", (error) => (started ? fail(error) : settle({ notStarted: error })));
            child.once("spawn", () => {
              started = true;
              launched?.();
            });
            child.once("exit", (code, signal) =>
              settle(code !== null ? { exitCode: code } : { signal: signal ?? "unknown" }),
            );
          });
          if ("notStarted" in ended) return { notStarted: startCode(ended.notStarted) };
          // Read before the folder goes: the output's ends and the files beside the copies.
          // A read that fails leaves the run with no reason, never without its end.
          const failure = await (async () =>
            failureOf(
              ended,
              { errors: await errorTail(stderr), output: await errorTail(stdout) },
              await runCopies(),
              presentHere,
            ))().catch(() => undefined);
          const filesRemoved = await filesLeft(runDir, runs.values()).catch(() => 0);
          return {
            ...ended,
            ...(filesRemoved > 0 ? { filesRemoved } : {}),
            ...(failure ? { failure } : {}),
          };
        } finally {
          await stderr.close();
        }
      } finally {
        await stdout.close();
      }
    },
    dispose: async () => {
      await rm(runDir, { recursive: true, force: true });
    },
  };
}

/**
 * How many files a run left in its private folder: every entry but its own
 * output files and the copies it was given. A copy the run changed counts,
 * since that change goes with the folder. A link counts as one file and is
 * never followed, as removal follows none.
 */
async function filesLeft(
  runDir: string,
  copies: Iterable<{ path: string; sha256: string }>,
): Promise<number> {
  const given = new Map([...copies].map(({ path, sha256 }) => [path, sha256]));
  const output = new Set(["stdout", "stderr"].map((name) => join(runDir, "out", name)));
  let left = 0;
  for (const entry of await readdir(runDir, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    if (entry.isDirectory() || output.has(path)) continue;
    const digest = given.get(path);
    if (digest === undefined || !entry.isFile() || (await digestFile(path)) !== digest) left += 1;
  }
  return left;
}

/**
 * The keys a saved decision may name for a run (docs/secrets.md, "A decision
 * that follows the project"). The folder-bound key is the digest of the facts
 * as bound. When the folder, the program, its interpreter, a file argument or
 * an argument naming an absolute path lies inside the asking task's working
 * copy, the run's own key names each such path by the repository and its path
 * inside the copy instead, beside every digest, argument and variable as
 * bound, so the same unchanged run from another task's copy of the same
 * repository meets the same decision. `root` is the copy's real path; `named`
 * is how the host named it, since an argument is kept as the requester wrote it.
 */
export function operationKeys(
  facts: RecipientFacts,
  place?: WorkingCopy & { named: string },
  rules: Pick<PlatformPath, "isAbsolute" | "relative" | "sep"> = { isAbsolute, relative, sep },
  checkedAgain: readonly string[] = [],
): { operation: string; operations: string[]; follows?: true } {
  const keys = (one: RecipientFacts) => {
    const bound = sha256(canonical(one));
    const placed = placedOperation(one, place, rules);
    return placed ? [placed, bound] : [bound];
  };
  const [operation = "", ...rest] = keys(facts);
  return {
    operation,
    operations: withEarlier([operation, ...rest], facts, checkedAgain, keys),
    // Only a project key leads a second key of the run's own.
    ...(rest.length > 0 ? { follows: true as const } : {}),
  };
}

/**
 * The run's keys, then the keys an earlier version gave the same run when it
 * copied a program or interpreter that now runs in place (a native program,
 * `nativeProgram`), so a saved Never or Always allow keeps meeting it. The
 * file, its digest and every other fact are the same; only where it starts
 * moved. `checkedAgain` names those files, as the recipient that bound the
 * run found them (`PreparedRecipient.checkedAgain`): a file the person
 * cannot change, or a Windows program, always ran in place and has no such
 * decision to meet.
 */
function withEarlier(
  keys: string[],
  facts: RecipientFacts,
  checkedAgain: readonly string[],
  of: (facts: RecipientFacts) => string[],
): string[] {
  const earlier = copiedBefore(facts, checkedAgain);
  return earlier ? [...keys, ...of(earlier).filter((key) => !keys.includes(key))] : keys;
}

/** The facts with each program or interpreter in `checkedAgain` read as copied; none when nothing changes. */
function copiedBefore(
  facts: RecipientFacts,
  checkedAgain: readonly string[],
): RecipientFacts | undefined {
  const flip = <T extends Bound>(file: T): T =>
    file.copied || !checkedAgain.includes(file.path) || windowsProgram(file.path)
      ? file
      : { ...file, copied: true };
  const executable = flip(facts.executable);
  const interpreter = facts.interpreter ? flip(facts.interpreter) : undefined;
  if (executable === facts.executable && interpreter === facts.interpreter) return undefined;
  return { ...facts, executable, ...(interpreter ? { interpreter } : {}) };
}

/**
 * The project key of a run whose facts name something inside `place`, by the
 * path rules of the computer that bound them; none when nothing lies inside.
 * The same key on every computer, so an identical placed run meets one
 * decision wherever it runs (INF-10598's plan, part 2, the captain's answer).
 */
export function placedOperation(
  facts: RecipientFacts,
  place: (WorkingCopy & { named: string }) | undefined,
  rules: Pick<PlatformPath, "isAbsolute" | "relative" | "sep">,
): string | undefined {
  if (!place) return undefined;
  const roots = [...new Set([place.root, place.named])];
  let placed = false;
  const inside = (path: string): string | { inside: string } => {
    for (const root of roots) {
      const rel = rules.relative(root, path);
      if (rel === ".." || rel.startsWith(`..${rules.sep}`) || rules.isAbsolute(rel)) continue;
      placed = true;
      return { inside: rel === "" ? "." : rel.split(rules.sep).join("/") };
    }
    return path;
  };
  const file = <T extends { path: string }>(one: T) => ({ ...one, path: inside(one.path) });
  const placedFacts = {
    executable: file(facts.executable),
    ...(facts.interpreter ? { interpreter: file(facts.interpreter) } : {}),
    argv: facts.argv.map((arg) => (rules.isAbsolute(arg) ? inside(arg) : arg)),
    inputs: facts.inputs.map(file),
    cwd: inside(facts.cwd),
    env: facts.env,
    delivery: facts.delivery,
    ...(facts.environment ? { environment: facts.environment } : {}),
  };
  return placed ? sha256(canonical({ project: place.project, facts: placedFacts })) : undefined;
}

/**
 * The host variables a recipient starts with. On Windows its `PATH` is Git
 * Bash's order (gitBashSearchPath), the one its name was looked up in, so a
 * script started through Git's `usr\\bin\\sh.exe` or `bash.exe`, which add no
 * folders of their own, finds `cat`, `grep` or `sed` as it would in Git Bash.
 */
export function recipientBase(
  base: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  gitRoot: string | undefined,
): NodeJS.ProcessEnv {
  const windows = platform === "win32";
  const env: NodeJS.ProcessEnv = {};
  for (const name of recipientVariables(platform)) {
    const value = hostVariable(base, name, windows);
    if (value !== undefined) env[name] = value;
  }
  if (windows && gitRoot) env.PATH = gitBashSearchPath(env.PATH ?? "", gitRoot);
  return env;
}

/** The real paths of the command folders that exist; a missing one names nothing. */
async function commandFolders(folders: readonly string[]): Promise<string[]> {
  const real: string[] = [];
  for (const folder of folders) {
    const found = await realpath(folder).catch(() => undefined);
    if (found) real.push(found);
  }
  return real;
}

/** Whether a real path lies inside one of these real folders. */
function insideAny(path: string, folders: readonly string[]): boolean {
  return folders.some((folder) => {
    const rel = relative(folder, path);
    return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
  });
}

/** The first bytes of a native program: Mach-O (thin either way round, or universal) and ELF. */
const MACH_O = [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca];
const ELF = 0x7f454c46;

/**
 * Whether a file is a native program for this system, read from its first
 * bytes as a script's `#!` line is: a Mach-O on a Mac, an ELF on Linux. A
 * Windows program is told by its extension instead (`windowsProgram`).
 */
export async function nativeProgram(
  path: string,
  platform: NodeJS.Platform = hostPlatform(),
): Promise<boolean> {
  if (platform !== "darwin" && platform !== "linux") return false;
  const handle = await open(path, "r");
  try {
    const head = Buffer.alloc(4);
    const { bytesRead } = await handle.read(head, 0, 4, 0);
    return nativeHead(head.subarray(0, bytesRead), platform);
  } finally {
    await handle.close();
  }
}

/** The same, from a file's first bytes alone. */
export function nativeHead(head: Buffer, platform: "darwin" | "linux"): boolean {
  if (head.length < 4) return false;
  const magic = head.readUInt32BE(0);
  return platform === "darwin" ? MACH_O.includes(magic) : magic === ELF;
}

export async function regularFile(path: string): Promise<string | undefined> {
  try {
    await lstat(path);
    const real = await realpath(path);
    return (await stat(real)).isFile() ? real : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether a program this user runs could replace the file: write access to it
 * or to any folder above it. A system program (`/bin/sh`) is not, and runs in
 * place: macOS stops a copy of one from starting at all.
 */
export async function changeable(path: string): Promise<boolean> {
  let current = path;
  for (;;) {
    try {
      await access(current, constants.W_OK);
      return true;
    } catch {
      // Not writable by this user; the folder above decides next.
    }
    const parent = dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

/** A host variable by its name, in any case on Windows, where a copied environment may say `Path`. */
function hostVariable(base: NodeJS.ProcessEnv, name: string, windows: boolean): string | undefined {
  if (base[name] !== undefined || !windows) return base[name];
  const folded = name.toUpperCase();
  const key = Object.keys(base).find((candidate) => candidate.toUpperCase() === folded);
  return key === undefined ? undefined : base[key];
}

async function onSearchPath(
  name: string,
  searchPath: string,
  windows = false,
): Promise<string | undefined> {
  const names = windows ? windowsProgramNames(name) : [name];
  for (const dir of searchPath.split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    for (const candidate of names) {
      const file = await regularFile(join(dir, candidate));
      if (!file) continue;
      try {
        await access(file, constants.X_OK);
        return file;
      } catch {
        // Not executable; keep looking, as a shell would.
      }
    }
  }
  return undefined;
}

/** How much of a file's start holds its `#!` line. */
export const SCRIPT_LINE_BYTES = 256;

/** What a `#!` line names: an interpreter by its path, or a name `env` looks up. */
export type ScriptLine = { interpreter: string; arg?: string } | { search: string };

/** Reads a file's `#!` line from its first bytes: none for no script, `unbound` for one that names nothing to bind. */
export function scriptLine(head: Buffer): ScriptLine | undefined | "unbound" {
  const text = head.subarray(0, SCRIPT_LINE_BYTES).toString("utf8");
  if (!text.startsWith("#!")) return undefined;
  const line = text.slice(2).split("\n")[0]?.trim() ?? "";
  const [interpreter, ...args] = line.split(/\s+/);
  if (!interpreter || !isAbsolute(interpreter) || args.length > 1) return "unbound";
  const [arg] = args;
  if (basename(interpreter) !== "env") return { interpreter, ...(arg ? { arg } : {}) };
  return !arg || arg.startsWith("-") ? "unbound" : { search: arg };
}

/**
 * The interpreter a script's `#!` line names, by real path, with the one
 * argument the line passes it. `env NAME` resolves NAME on the recipient's own
 * search path and starts it directly. A `#!` line naming nothing that resolves
 * is refused rather than left unbound.
 */
export async function scriptInterpreter(
  path: string,
  searchPath: string,
  windows = false,
): Promise<{ path: string; name: string; arg?: string } | undefined | "unbound"> {
  const handle = await open(path, "r");
  let line: ScriptLine | undefined | "unbound";
  try {
    const buffer = Buffer.alloc(SCRIPT_LINE_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    line = scriptLine(buffer.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
  if (!line || line === "unbound") return line;
  if ("search" in line) {
    // A Windows caller passes Git Bash's lookup order (gitBashSearchPath).
    const resolved = await onSearchPath(line.search, searchPath, windows);
    return resolved ? { path: resolved, name: line.search } : "unbound";
  }
  const { interpreter, arg } = line;
  const mapped = windows ? windowsInterpreter(interpreter, windowsGit()?.root) : undefined;
  const resolved = await regularFile(mapped ?? interpreter);
  return resolved ? { path: resolved, name: interpreter, ...(arg ? { arg } : {}) } : "unbound";
}

export async function digestFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/** A path a Windows computer bound or named: a drive letter then a separator, or a share's `\\server\`. */
const WINDOWS_ROOT = /^(?:[A-Za-z]:[\\/]|\\\\)/;

/**
 * The keys a saved decision may name for a run on a computer that runs work
 * (docs/secrets.md, "A decision that follows the project"). The computer key
 * is its bound facts and that computer, so a decision saved with it never
 * covers the same run here or on another computer. When the home names the
 * task's working copy there (`place`, from its own record, never the
 * request) and the run names something inside it, the run's own key is the
 * project key `operationKeys` gives a run here, read with that computer's
 * path rules: a Windows PC's, whose paths start with a drive letter or a
 * share, ignore case and take either slash. The computer key stays second,
 * so a decision saved before keeps matching, and a run whose real paths lie
 * outside the folder the home named keeps only the computer key.
 */
export function elsewhereOperations(
  computer: string,
  facts: RecipientFacts,
  place?: WorkingCopy,
  checkedAgain: readonly string[] = [],
): { operation: string; operations: string[]; follows?: true } {
  const keys = (one: RecipientFacts) => {
    const there = sha256(canonical({ computer, facts: one }));
    const placed = place
      ? placedOperation(
          one,
          { ...place, named: place.root },
          WINDOWS_ROOT.test(place.root) ? win32 : posix,
        )
      : undefined;
    return placed ? [placed, there] : [there];
  };
  const [operation = "", ...rest] = keys(facts);
  return {
    operation,
    operations: withEarlier([operation, ...rest], facts, checkedAgain, keys),
    // Only a project key leads a second key of the run's own.
    ...(rest.length > 0 ? { follows: true as const } : {}),
  };
}
