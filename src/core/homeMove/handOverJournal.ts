import {
  appendFileSync,
  constants,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { writeOver } from "../workspace/linkFiles";

/**
 * One change the hand-over of a computer's work made (docs/devices.md,
 * "The work already there"), noted before it is made, so an undo, even after
 * a restart, takes back exactly what was done and nothing more:
 *
 * - `rename`: a file or folder moved from `from` to `to`, put back by moving
 *   it from `to` to `from` while `from` is free;
 * - `write`: a file written over, put back to `before` (base64), or removed
 *   when there was none;
 * - `made`: a folder or file made new, removed whole;
 * - `folder`: a folder made on the way to another step's path, removed
 *   only while it holds nothing, so nothing in it is ever lost;
 * - `kept`: a file or folder copied whole to `copy` before others change it
 *   in place, such as the record's database, put back from that copy, or
 *   removed when `copy` is null because there was none.
 */
export const handOverStepSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("rename"), from: z.string().min(1), to: z.string().min(1) }),
  z.object({
    kind: z.literal("write"),
    path: z.string().min(1),
    before: z.string().nullable(),
    mode: z.number().int().optional(),
  }),
  z.object({ kind: z.literal("made"), path: z.string().min(1) }),
  z.object({ kind: z.literal("folder"), path: z.string().min(1) }),
  z.object({ kind: z.literal("kept"), path: z.string().min(1), copy: z.string().nullable() }),
]);
export type HandOverStep = z.infer<typeof handOverStepSchema>;

/**
 * The hand-over's write-ahead list of what it changed on disk. Each step is
 * kept (`save`) before the change it names, so a step cut short is one the
 * undo finds either done or not yet done, and takes back only what is there.
 * `beforeStep` lets a test stop the hand-over at any step.
 */
/**
 * Where a journal keeps its steps: rewritten whole on each step, or a step
 * log (`HandOverStepLog`) that adds one line per step and per step taken
 * back, which a hand-over of thousands of tasks needs, since a whole rewrite
 * grows with every step before it.
 */
export type HandOverSave =
  | ((steps: readonly HandOverStep[]) => void)
  | { append: (step: HandOverStep) => void; undone: (step: HandOverStep) => void };

export class HandOverJournal {
  constructor(
    readonly steps: HandOverStep[],
    private readonly save: HandOverSave,
    /** Where an undo keeps what was made again at a path it puts back (`undoHandOver`). */
    private readonly aside: string,
    private readonly beforeStep?: (index: number, step: HandOverStep) => void,
  ) {}

  private note(step: HandOverStep): void {
    this.beforeStep?.(this.steps.length, step);
    this.steps.push(step);
    if (typeof this.save === "function") this.save(this.steps);
    else this.save.append(step);
  }

  /** Where the next step will be noted, for `undoSince`. */
  mark(): number {
    return this.steps.length;
  }

  /**
   * Takes back every step since `mark`, as one piece of the hand-over
   * falling back, and forgets each as it is back, before the next: a stop
   * part way leaves noted only what is not back yet, since taking a step back
   * twice could remove a working copy the first undo put back.
   */
  undoSince(mark: number, log: (line: string) => void): void {
    const save = this.save;
    const left = undoHandOver(this.steps.slice(mark), this.aside, log, mark, {
      undone:
        typeof save === "function"
          ? (step) => {
              this.steps.splice(this.steps.lastIndexOf(step), 1);
              save(this.steps);
            }
          : (step) => save.undone(step),
    });
    this.steps.splice(mark, this.steps.length - mark, ...left);
  }

  /** Moves `from` to `to`, making `to`'s folder; refuses a `to` already there, so nothing is written over. */
  rename(from: string, to: string): void {
    if (existsSync(to)) throw new Error(`${to} is already there.`);
    this.folder(dirname(to));
    this.note({ kind: "rename", from, to });
    renameSync(from, to);
  }

  /** Writes `text` at `path`, keeping what was there, and its mode, for the undo; a new file is 0600. */
  write(path: string, text: string | Uint8Array): void {
    const step = this.before(path);
    this.folder(dirname(path));
    this.note(step);
    writeAt(path, Buffer.from(text), step.mode);
  }

  /** Keeps what `path` holds now for the undo, before another program, such as git, writes it. */
  touch(path: string): void {
    this.note(this.before(path));
  }

  private before(path: string): Extract<HandOverStep, { kind: "write" }> {
    if (!existsSync(path)) return { kind: "write", path, before: null };
    return {
      kind: "write",
      path,
      before: readFileSync(path).toString("base64"),
      mode: statSync(path).mode & 0o777,
    };
  }

  /** Makes `path` and each folder above it that is not there yet, each noted first. */
  folder(path: string): void {
    const missing: string[] = [];
    for (let at = path; !existsSync(at); at = dirname(at)) {
      missing.unshift(at);
      if (dirname(at) === at) break;
    }
    for (const each of missing) {
      this.note({ kind: "folder", path: each });
      mkdirSync(each, { mode: 0o700 });
    }
  }

  /**
   * Copies what `path` holds now to `copy`, a path not there yet, for the
   * undo to put back whole, before something changes it in place that no
   * other step notes, such as a database written through SQLite. A file is
   * cloned where the disk can, so a large one costs little room.
   */
  keep(path: string, copy: string): void {
    if (!existsSync(path)) {
      this.note({ kind: "kept", path, copy: null });
      return;
    }
    if (existsSync(copy)) throw new Error(`${copy} is already there.`);
    this.folder(dirname(copy));
    // Noted before the copy is made: an undo of a copy cut short finds it
    // part-made, so the step is taken back only once the copy is whole.
    const partial = `${copy}.partial`;
    this.note({ kind: "kept", path, copy });
    if (statSync(path).isDirectory()) cpSync(path, partial, { recursive: true });
    else copyFileSync(path, partial, constants.COPYFILE_FICLONE);
    renameSync(partial, copy);
  }

  /** Notes a folder or file about to be made at `path`, which the undo removes whole. */
  made(path: string): void {
    if (existsSync(path)) throw new Error(`${path} is already there.`);
    this.note({ kind: "made", path });
  }
}

/**
 * Takes back every step, newest first. A rename whose `to` is gone never
 * happened. One whose `from` was made again since goes back all the same:
 * what was made there moves into `aside` first, under the step's number, so
 * nothing is written over or left where the undo removes the placed record.
 * `first` is the number of the first of `steps` in its journal. Answers the
 * steps it could not take back, in journal order, for the next undo to try:
 * while any is left, what the record holds may be all that is left of it.
 */
export function undoHandOver(
  steps: readonly HandOverStep[],
  aside: string,
  log: (line: string) => void,
  first = 0,
  hooks: {
    /** A test's look before each step is taken back; a throw stands in for the app ending there. */
    before?: (step: HandOverStep) => void;
    /** Each step once it is back, or found as it was, so an undo cut short never takes it back twice. */
    undone?: (step: HandOverStep) => void;
  } = {},
): HandOverStep[] {
  const left: HandOverStep[] = [];
  for (const [index, step] of [...steps.entries()].reverse()) {
    hooks.before?.(step);
    try {
      takeBackStep(step, join(aside, `${first + index}-${basename(stepPath(step))}`), aside);
    } catch (caught) {
      // i18n-exempt: a line of the work log, not shown
      log(`could not take back a step of the hand-over: ${String(caught)}`);
      left.unshift(step);
      continue;
    }
    hooks.undone?.(step);
  }
  return left;
}

/**
 * `path`, or the first of `path-2`, `path-3` and on that is not there: an
 * undo run again numbers the steps left by their place among those, so its
 * name for what it keeps aside can be one an earlier run used, and a rename
 * onto a file there would remove it.
 */
function unused(path: string): string {
  let at = path;
  for (let n = 2; existsSync(at); n++) at = `${path}-${n}`;
  return at;
}

function stepPath(step: HandOverStep): string {
  return step.kind === "rename" ? step.from : step.path;
}

/** Writes `bytes` at `path`; a file already there, hidden or not, keeps its own mode. */
function writeAt(path: string, bytes: Uint8Array, mode = 0o600): void {
  try {
    writeOver(path, bytes);
  } catch (caught) {
    if ((caught as NodeJS.ErrnoException).code !== "ENOENT") throw caught;
    writeFileSync(path, bytes, { mode });
  }
}

/** Puts back one step; what was made again at a rename's `from` meanwhile goes to `made`, under `aside`. */
function takeBackStep(step: HandOverStep, made: string, aside: string): void {
  if (step.kind === "rename") {
    if (!existsSync(step.to)) return;
    if (existsSync(step.from)) {
      mkdirSync(aside, { recursive: true, mode: 0o700 });
      renameSync(step.from, unused(made));
    }
    mkdirSync(dirname(step.from), { recursive: true, mode: 0o700 });
    renameSync(step.to, step.from);
  } else if (step.kind === "write") {
    if (step.before === null) rmSync(step.path, { force: true });
    else {
      mkdirSync(dirname(step.path), { recursive: true, mode: 0o700 });
      writeAt(step.path, Buffer.from(step.before, "base64"), step.mode);
    }
  } else if (step.kind === "made") rmSync(step.path, { recursive: true, force: true });
  else if (step.kind === "kept") {
    if (step.copy === null) rmSync(step.path, { recursive: true, force: true });
    // A copy cut short before it was whole changed nothing yet: what is at the path is as it was.
    else if (existsSync(step.copy)) {
      rmSync(step.path, { recursive: true, force: true });
      mkdirSync(dirname(step.path), { recursive: true, mode: 0o700 });
      if (statSync(step.copy).isDirectory()) cpSync(step.copy, step.path, { recursive: true });
      else copyFileSync(step.copy, step.path, constants.COPYFILE_FICLONE);
    }
  } else if (existsSync(step.path) && readdirSync(step.path).length === 0) rmdirSync(step.path);
}

/**
 * A journal's steps as one JSON line each (`HandOverSave`), and after them a
 * mark line for each step taken back, so an undo a stop cut short, read
 * again, skips what it already took back: taking a step back twice is not
 * safe, as a second undo of a copy made again would remove the copy the
 * first undo put back. A step is appended before its change is made, so a
 * last line a crash cut short names a change never made, and reading cuts it
 * from the file; any other unreadable line makes the whole log unreadable
 * (null).
 */
export class HandOverStepLog {
  /** Each step's place among the log's step lines, which its mark names. */
  private readonly places = new Map<HandOverStep, number>();
  private count = 0;

  constructor(readonly path: string) {}

  append(step: HandOverStep): void {
    this.line(step);
    this.places.set(step, this.count++);
  }

  /**
   * Starts the log with steps kept elsewhere, such as a move's in its
   * `arriving.json`, before an undo marks them: written whole beside it and
   * moved into place, so a log there always holds every one of them.
   */
  start(steps: readonly HandOverStep[]): void {
    const partial = `${this.path}.partial`;
    writeAt(partial, Buffer.from(steps.map((step) => `${JSON.stringify(step)}\n`).join("")));
    renameSync(partial, this.path);
  }

  undone(step: HandOverStep): void {
    const place = this.places.get(step);
    if (place !== undefined) this.line({ undone: place });
  }

  /** The steps not yet taken back, in the order they were taken. */
  read(): HandOverStep[] | null {
    if (!existsSync(this.path)) return [];
    const lines = this.cutToWholeLines().toString("utf8").split("\n");
    lines.pop();
    const steps: HandOverStep[] = [];
    const undone = new Set<number>();
    for (const line of lines) {
      const value = safeJson(line);
      const mark = undoneMarkSchema.safeParse(value);
      if (mark.success) {
        undone.add(mark.data.undone);
        continue;
      }
      const step = handOverStepSchema.safeParse(value);
      if (!step.success) return null;
      steps.push(step.data);
    }
    this.places.clear();
    const left: HandOverStep[] = [];
    for (const [place, step] of steps.entries()) {
      if (undone.has(place)) continue;
      this.places.set(step, place);
      left.push(step);
    }
    this.count = steps.length;
    return left;
  }

  private line(value: unknown): void {
    try {
      appendFileSync(this.path, `${JSON.stringify(value)}\n`, { mode: 0o600 });
    } catch (caught) {
      // A full disk can write part of a line before the write fails: the same run's next line,
      // such as an undo's mark, must not join it.
      this.cutToWholeLines();
      throw caught;
    }
  }

  /**
   * Cuts what follows the log's last newline, nothing or an append a crash or
   * a failed write cut short, so the next line appended starts a line of its
   * own; answers the whole lines.
   */
  private cutToWholeLines(): Buffer {
    if (!existsSync(this.path)) return Buffer.alloc(0);
    const bytes = readFileSync(this.path);
    const whole = bytes.lastIndexOf(0x0a) + 1;
    if (whole < bytes.length) truncateSync(this.path, whole);
    return bytes.subarray(0, whole);
  }
}

const undoneMarkSchema = z.object({ undone: z.number().int().nonnegative() }).strict();

function safeJson(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}
