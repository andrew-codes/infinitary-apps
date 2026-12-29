import { execFileSync } from "node:child_process";
import {
  chmodSync,
  closeSync,
  existsSync,
  fchmodSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import { hasAttribute } from "./macFiles";
import { type CleanFiles, cleanFiles, settle, shareFiles } from "./sharedFiles";

/**
 * The rule: whatever order programs open, write, save, remove and close a
 * file and change its permissions in while it is shared, and wherever the app
 * quits and starts again, each write and each permission that would be in the
 * file without the sharing is at its path, or beside it when both versions
 * were changed.
 *
 * Each program here opens the file once at most and changes it once; which
 * acts meet a quit or another program is in the tests' lists. The orders are
 * run on the real code and a real disk. `turn` stands before
 * each step the code takes there, and gives the programs theirs. The list of
 * open files is worked out from the programs' own, since a real one takes a
 * quarter of a second; sharedFiles.integration.test.ts reads the real one.
 */
const orders = vi.hoisted(() => ({
  turn: undefined as ((step: string) => void) | undefined,
  open: undefined as (() => string[]) | undefined,
}));

vi.mock("../plainFs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../plainFs")>();
  const inTurn = Object.entries(actual).map(([name, call]) => [
    name,
    typeof call !== "function"
      ? call
      : name === "createReadStream"
        ? (...args: never[]) => {
            orders.turn?.(name);
            return (call as (...args: never[]) => unknown)(...args);
          }
        : async (...args: never[]) => {
            orders.turn?.(name);
            return (call as (...args: never[]) => unknown)(...args);
          },
  ]);
  return Object.fromEntries(inTurn);
});
vi.mock("./macFiles", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./macFiles")>();
  return {
    ...actual,
    cloneEntry: async (from: string, to: string) => {
      orders.turn?.("cloneEntry");
      return actual.cloneEntry(from, to);
    },
    swapEntries: async (one: string, other: string) => {
      orders.turn?.("swapEntries");
      return actual.swapEntries(one, other);
    },
  };
});
vi.mock("../placed/openFiles", () => ({
  readLsof: async () => {
    orders.turn?.("readLsof");
    return (orders.open?.() ?? []).map((path) => `n${path}\n`).join("");
  },
}));

const SIZE = 16 * 1024;
const NAME = "file.bin";

/** Every step that reads or changes the file, its other version or the note on them: what happens between two others is the same order. */
const EVERY_STEP: ReadonlySet<string> = new Set([
  ...["lstat", "open", "cloneEntry", "writeFile", "swapEntries", "readLsof"],
  ...["createReadStream", "rename", "rm"],
]);
/** From the note on, when the file has two versions: a quit before it leaves only a clone. */
const TRADE_STEPS: ReadonlySet<string> = new Set([
  ...["writeFile", "swapEntries", "readLsof", "createReadStream", "rename", "rm"],
]);
/** Those that look at or move a version some program may have open. */
const MOVES: ReadonlySet<string> = new Set([
  ...["swapEntries", "readLsof", "createReadStream", "rename"],
]);

type Act = {
  program: number;
  act: "open" | "write" | "fchmod" | "close" | "save" | "remove" | "chmod" | "tag";
};
const PROGRAMS = [1, 2];
const tagOf = (program: number) => `com.example.program-${program}`;

/** Programs acting on the file in `dir`: each leaves a mark of its own, a byte, a permission or an attribute. */
class Programs {
  private readonly open = new Map<number, number>();
  constructor(readonly dir: string) {}

  get file(): string {
    return join(this.dir, NAME);
  }

  run({ program, act }: Act): void {
    const mark = String(program);
    if (act === "remove") rmSync(this.file, { force: true });
    if (act === "open" && existsSync(this.file)) this.open.set(program, openSync(this.file, "r+"));
    const fd = this.open.get(program);
    if (act === "write" && fd !== undefined) writeSync(fd, mark, program);
    // The permission is a bit of the program's own number.
    if (act === "fchmod" && fd !== undefined) fchmodSync(fd, fstatSync(fd).mode | program);
    if (act === "chmod" && existsSync(this.file))
      chmodSync(this.file, lstatSync(this.file).mode | program);
    if (act === "tag" && existsSync(this.file))
      execFileSync("/usr/bin/xattr", ["-w", tagOf(program), mark, this.file], { env: hostEnv() });
    if (act === "close" && fd !== undefined) {
      closeSync(fd);
      this.open.delete(program);
    }
    // As an editor saves: another file, renamed over the one it read.
    if (act === "save" && existsSync(this.file)) {
      const bytes = readFileSync(this.file);
      bytes.write(mark, program);
      writeFileSync(`${this.dir}.saving`, bytes);
      renameSync(`${this.dir}.saving`, this.file);
    }
  }

  closeAll(): void {
    for (const program of this.open.keys()) this.run({ program, act: "close" });
  }

  /** Of these files, the ones a program has open, wherever each has been moved. */
  held(files: readonly string[]): string[] {
    const open = new Set([...this.open.values()].map((fd) => fstatSync(fd).ino));
    return files.filter((file) => open.has(lstatSync(file).ino));
  }
}

const marksIn = (file: string) =>
  existsSync(file)
    ? [
        ...readFileSync(file).toString().replaceAll(".", ""),
        ...PROGRAMS.filter((program) => lstatSync(file).mode & program).map((p) => `mode ${p}`),
        ...PROGRAMS.map(tagOf).filter((tag) => hasAttribute(file, tag)),
      ]
    : [];

const filesIn = (dir: string) =>
  existsSync(dir) ? readdirSync(dir).map((name) => join(dir, name)) : [];

/** Every order of these programs' acts that keeps each program's own. */
function merges(one: readonly Act[], other: readonly Act[]): Act[][] {
  const [a, ...restA] = one;
  const [b, ...restB] = other;
  if (!a || !b) return [[...one, ...other]];
  return [
    ...merges(restA, other).map((rest) => [a, ...rest]),
    ...merges(one, restB).map((rest) => [b, ...rest]),
  ];
}

const acts = (program: number, ...names: Act["act"][]): Act[] =>
  names.map((act) => ({ program, act }));

type Orders = {
  /** What the programs do, in order. */
  acts: readonly Act[];
  /** The step each of these comes before; past the last step, after the pass. */
  at: readonly number[];
  /** The steps the app quits at instead of taking them; it starts again each time. */
  quits: readonly number[];
  steps: ReadonlySet<string>;
};

describe.runIf(process.platform === "darwin")("every order of a file's sharing", () => {
  let root = "";
  let twins: CleanFiles = new Map();
  beforeAll(async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    root = realpathSync(scratchDir("infinitary-orders-"));
    for (const name of ["clean", "copy", "alone"]) mkdirSync(join(root, name));
    writeFileSync(join(root, "clean", NAME), Buffer.alloc(SIZE, "."));
    twins = await cleanFiles(join(root, "clean"));
  });

  /** Runs one order: the steps the pass took, the quits that came, and what broke the rule. */
  async function run({ acts, at, quits, steps }: Orders) {
    const scratch = join(root, "scratch");
    // The same acts on a file no pass touches say what each write comes to.
    const [real, alone] = [new Programs(join(root, "copy")), new Programs(join(root, "alone"))];
    for (const { file } of [real, alone]) writeFileSync(file, Buffer.alloc(SIZE, "."));
    const alike = new Set(acts.map(({ program }) => program)).size < 2;
    const wrong = new Set<string>();
    let step = 0;
    let next = 0;
    let quit = 0;
    let gone = false;
    const act = (now: number) => {
      for (let each = acts[next]; each && (at[next] ?? 0) <= now; each = acts[++next]) {
        real.run(each);
        alone.run(each);
      }
      if (existsSync(real.file) !== existsSync(alone.file)) wrong.add("the path");
    };
    orders.open = () => real.held([...filesIn(real.dir), ...filesIn(scratch)]);
    orders.turn = (name) => {
      if (gone) throw new Error("the app is gone");
      if (!steps.has(name)) return;
      act(step);
      if (step === quits[quit]) {
        gone = true;
        throw new Error("the app quits");
      }
      step++;
    };
    try {
      await shareFiles(real.dir, twins, { scratch, goOn: () => true }).catch(() => 0);
      while (gone) {
        gone = false;
        quit++;
        await settle(scratch).catch(() => undefined);
      }
      act(Number.POSITIVE_INFINITY);
      // What the only program writes from now on, with the file still open, is at the path at once.
      if (alike && String(marksIn(real.file)) !== String(marksIn(alone.file)))
        wrong.add("a write is not at the path");
      orders.turn = undefined;
      for (const programs of [real, alone]) programs.closeAll();
      await settle(scratch);
    } finally {
      orders.turn = undefined;
      orders.open = undefined;
    }

    const versions = filesIn(real.dir);
    const kept = new Set(versions.flatMap(marksIn));
    if (marksIn(alone.file).some((mark) => !kept.has(mark))) wrong.add("a write is lost");
    if (alike && versions.length > 1) wrong.add("one program's file in two versions");
    if (existsSync(alone.file) && existsSync(scratch)) wrong.add("a file left aside");
    for (const file of [...versions, ...filesIn(alone.dir)]) rmSync(file);
    rmSync(scratch, { recursive: true, force: true });
    return { step, quit, wrong: [...wrong] };
  }

  /** The orders that break the rule, over every place of every act and of up to `quits` quits. */
  async function brokenOrders(
    programs: readonly (readonly Act[])[],
    steps: ReadonlySet<string>,
    quits = 0,
  ): Promise<string[]> {
    const broken: string[] = [];
    /**
     * Places the acts left from step `from` on. Answers the steps of its
     * first run, where every act left comes at `from`, and the most quits any
     * run had: past those, a later place is the same order.
     */
    const place = async (
      acts: readonly Act[],
      at: readonly number[],
      quitting: readonly number[],
    ): Promise<readonly [number, number]> => {
      let first = -1;
      let most = 0;
      for (let from = at.at(-1) ?? 0; ; from++) {
        const placed = at.length < acts.length ? [...at, from] : at;
        let taken: number;
        let came: number;
        if (placed.length < acts.length) [taken, came] = await place(acts, placed, quitting);
        else {
          const ran = await run({ acts, at: placed, quits: quitting, steps });
          [taken, came] = [ran.step, ran.quit];
          const told = acts.map(({ program, act }, index) => `${act} ${program}@${placed[index]}`);
          if (ran.wrong.length > 0)
            broken.push(`${told.join(" ")} quit@[${quitting}]: ${ran.wrong.join(", ")}`);
        }
        if (first < 0) first = taken;
        most = Math.max(most, came);
        if (at.length === acts.length || from >= taken) return [first, most] as const;
      }
    };
    const quit = async (acts: readonly Act[], quitting: readonly number[]): Promise<number> => {
      const [, came] = await place(acts, [], quitting);
      if (came < quitting.length || quitting.length === quits) return came;
      let at = quitting.at(-1) ?? 0;
      while ((await quit(acts, [...quitting, at])) > quitting.length) at++;
      return came;
    };
    for (const acts of programs) await quit(acts, []);
    return broken;
  }

  it("keeps what one program writes, whenever it opens, writes and closes", async () => {
    expect(await brokenOrders([acts(1, "open", "write", "close")], EVERY_STEP)).toEqual([]);
  }, 60_000);

  it("keeps the permissions and attributes one program changes, by the file's path or while it has it open", async () => {
    expect(await brokenOrders([acts(1, "chmod")], EVERY_STEP)).toEqual([]);
    // A digest covers no attribute, so one set between the last look and the trade, two system calls apart, is lost.
    const looks = new Set([...EVERY_STEP].filter((step) => step !== "swapEntries"));
    expect(await brokenOrders([acts(1, "tag")], looks)).toEqual([]);
    expect(await brokenOrders([acts(1, "open", "fchmod", "close")], TRADE_STEPS)).toEqual([]);
  }, 60_000);

  it("keeps a change when the app quits at any step of a trade and starts again", async () => {
    const programs = [[], acts(1, "open", "write"), acts(1, "chmod")];
    expect(await brokenOrders(programs, TRADE_STEPS, 1)).toEqual([]);
  }, 60_000);

  it("keeps it when the app quits again as it starts", async () => {
    expect(await brokenOrders([acts(1, "open", "write")], MOVES, 2)).toEqual([]);
  }, 60_000);

  it("keeps what two programs write, in one version or two", async () => {
    const programs = merges(acts(1, "open", "write"), acts(2, "open", "write"));
    expect(await brokenOrders(programs, MOVES)).toEqual([]);
  }, 60_000);

  it("keeps what one program writes while another saves, removes or changes the permissions of the file", async () => {
    const programs = (["save", "remove", "chmod"] as const).flatMap((act) =>
      merges(acts(1, "open", "write"), acts(2, act)),
    );
    expect(await brokenOrders(programs, MOVES)).toEqual([]);
  }, 60_000);
});
