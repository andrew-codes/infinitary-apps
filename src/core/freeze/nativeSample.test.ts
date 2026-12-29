import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type FreezeIncident, freezeIncidentSchema } from "./freezeRecorder";
import { NATIVE_SAMPLER_SOURCE, READ_NATIVE_STACK } from "./nativeSample";
import { RECORD_WRITER_SOURCE } from "./recordWriter";
import { SYSTEM_READER_SOURCE } from "./systemReader";
import { WATCHDOG_SOURCE } from "./watchdog";

// INF-16244: "When a core main-thread stall passes a few seconds with no
// JavaScript frame captured, the freeze recorder keeps a native stack sample
// of the main thread beside the stall, so a wait outside JavaScript names its
// native frames." INF-16226 met one of 48 seconds the record could not name.

/**
 * Two real reports of `/usr/bin/sample` on Electron's main thread, cut to the
 * threads a case reads: one held in a wait, one busy parsing and compressing.
 */
const report = (name: string) =>
  readFileSync(
    join(__dirname, "../../../tests/fixtures/native-sample", `electron-${name}.txt`),
    "utf8",
  );
const WAIT = report("wait");
const BUSY = report("busy");

type NativeStack = NonNullable<FreezeIncident["native"]>;
const readNativeStack = new Function(`${READ_NATIVE_STACK}; return readNativeStack;`)() as (
  text: string,
) => NativeStack | null;

describe("the native stack in a sample's report", () => {
  it("names the wait a stuck main thread is in, innermost first", () => {
    const stack = readNativeStack(WAIT);
    expect(stack?.samples).toBe(89);
    expect(stack?.frames.slice(0, 2)).toEqual([
      { name: "__psynch_cvwait", library: "libsystem_kernel.dylib", samples: 89, offset: 8 },
      { name: "_pthread_cond_wait", library: "libsystem_pthread.dylib", samples: 89, offset: 1024 },
    ]);
    expect(stack?.frames.at(-1)).toEqual({
      name: "start",
      library: "dyld",
      samples: 89,
      offset: 6652,
    });
  });

  it("follows a busy main thread to the innermost function half its stacks share", () => {
    const stack = readNativeStack(BUSY);
    expect(stack?.samples).toBe(87);
    expect(stack?.frames[0]).toEqual({
      name: "v8::String::MakeExternal(v8::String::ExternalOneByteStringResource*)",
      library: "Electron Framework",
      samples: 47,
      offset: 112_088,
    });
    // Machine code V8 made for JavaScript belongs to no library, so it has no offset.
    expect(stack?.frames[3]).toEqual({ name: "???", library: "<unknown binary>", samples: 51 });
  });

  it("gives an unnamed function's place in its library, so its name can be looked up", () => {
    // The same busy report's thread that waits for the inspector's signal.
    const thread = BUSY.slice(BUSY.lastIndexOf("\n    87 Thread_"));
    const stack = readNativeStack(`Call graph:${thread}`);
    expect(stack?.frames.find((frame) => frame.name === "???")).toEqual({
      name: "???",
      library: "Electron Framework",
      samples: 87,
      offset: 0x5f70,
    });
  });

  it("reads nothing from a report with no call graph, as a refused sample leaves", () => {
    expect(readNativeStack("")).toBeNull();
  });
});

const RECORD = "/record/freezes.jsonl";
/** The silence that makes a stall here. */
const LINE_MS = 50;
/** How long before the line a silence is asked for its call path. */
const EARLY_MS = 5;
/** The watchdog looks at least once each line's length, so it has noticed a silence of two. */
const NOTICED_MS = 2 * LINE_MS;
const IN_WAIT = "__psynch_cvwait";
const IN_WORK = "v8::String::MakeExternal(v8::String::ExternalOneByteStringResource*)";

/** One run of `sample`: which stall it was started in, and what the check has had it do. */
type Sampler = {
  stall: number;
  args: string[];
  stderr: EventEmitter;
  finish: (error: Error | null, report: string) => void;
  taken?: "inside" | "after";
  finished?: boolean;
};

/** What can hold a thread here: a write of the record, or the start of a program that reads the system. */
type Hold = "write" | "start";

type PathAnswer = (error: null, answer: unknown) => void;
type Threads = Record<string, unknown>;
type Source = (require: (name: string) => unknown, process: unknown, ...timers: unknown[]) => void;
const sources = new Map<string, Source>();

/** One of the recorder's threads: what reaches it waits until nothing holds it. */
class Thread {
  held = false;
  hear: (message: unknown) => void = () => {};
  readonly waiting: ({ message: unknown } | { work: () => void })[] = [];

  hearNext(): void {
    const next = this.waiting.shift();
    if (next && "work" in next) next.work();
    else if (next) this.hear(next.message);
  }

  takeMessage(): { message: unknown } | undefined {
    const at = this.waiting.findIndex((each) => "message" in each);
    return at < 0 ? undefined : (this.waiting.splice(at, 1)[0] as { message: unknown });
  }
}

/**
 * The real sources of the watchdog and the threads it starts, each a thread,
 * beside a main thread this check moves by hand: the clock and timers are
 * Vitest's, the record is kept in memory so it outlives a killed process, and
 * the inspector and the programs they start answer only when the check says
 * so. While writes of the record or program starts are stuck, each holds the
 * thread that makes it and the others go on.
 */
class Bench {
  readonly posted: unknown[] = [];
  readonly samplers: Sampler[] = [];
  /** The unanswered request for the JavaScript call path of each stall, by the stall's number. */
  readonly paths = new Map<number, PathAnswer>();
  /** The stalls whose call path the watchdog asked for while they went on. */
  readonly asked = new Set<number>();
  readonly endedAt: number[] = [];
  /** How long the main thread was silent in each stall that ended. */
  readonly lasted: number[] = [];
  /** Stalls ended so far, which is also the number of the one going on. */
  ended = 0;
  beatAt = 0;
  /** How late the timers set from now on run, as a busy computer runs them. */
  timersLateMs = 0;
  /** What holds every thread that does it, for as long as it is in here. */
  readonly stuck = new Set<Hold>();
  /** Goes on with everything else while a thread is held, and returns once nothing is. */
  whileHeld: () => void = () => {};
  private readonly threads: Thread[] = [];
  private readonly watchdog: Thread;
  private readonly beatClock = new BigInt64Array(new SharedArrayBuffer(32));
  private before: Record<string, unknown> | undefined;

  constructor(private readonly files: Map<string, string>) {
    // Vitest's hrtime starts at zero, again after clearAllTimers, where a computer's never is: the
    // sampler reads a heartbeat of zero as none yet, and would leave the first stall unsampled.
    vi.advanceTimersByTime(1);
    const bench = this;
    this.watchdog = this.run(
      WATCHDOG_SOURCE,
      {
        askEarlyMs: EARLY_MS,
        lateMs: 1_000,
        systemMs: 5_000,
        nativeAfterMs: 1_000,
        samplerSource: NATIVE_SAMPLER_SOURCE,
        writerSource: RECORD_WRITER_SOURCE,
        readerSource: SYSTEM_READER_SOURCE,
        armed: new Int32Array(new SharedArrayBuffer(4)),
      },
      (message) => this.posted.push(message),
      {
        Worker: class {
          private tell: (message: unknown) => void = () => {};
          private readonly thread: Thread;
          constructor(source: string, { workerData }: { workerData: unknown }) {
            this.thread = bench.run(source, workerData, (message) =>
              bench.watchdog.waiting.push({ work: () => this.tell(message) }),
            );
          }
          on(event: string, tell: (message: unknown) => void) {
            if (event === "message") this.tell = tell;
          }
          postMessage(message: unknown) {
            this.thread.waiting.push({ message: structuredClone(message) });
          }
          unref() {}
        },
      },
    );
    this.watchdog.waiting.push({
      message: {
        record: { path: RECORD, thresholdMs: LINE_MS, maxLines: 500, beatClock: this.beatClock },
      },
    });
  }

  /** Starts a thread, which runs its source before it hears anything. */
  private run(
    source: string,
    workerData: unknown,
    say: (message: unknown) => void,
    more: Threads = {},
  ): Thread {
    const thread = new Thread();
    this.threads.push(thread);
    const real = createRequire(import.meta.url);
    const hold = (what: Hold) => {
      if (!this.stuck.has(what)) return;
      thread.held = true;
      this.whileHeld();
      thread.held = this.stuck.has(what);
    };
    const ask = (answer: PathAnswer) => {
      this.asked.add(this.ended);
      this.paths.set(this.ended, answer);
    };
    const standIns: Threads = {
      "node:worker_threads": {
        parentPort: {
          on: (_event: string, hear: Thread["hear"]) => {
            thread.hear = hear;
          },
          postMessage: (message: unknown) => say(structuredClone(message)),
        },
        receiveMessageOnPort: () => thread.takeMessage(),
        workerData,
        ...more,
      },
      "node:inspector": {
        Session: class {
          connectToMainThread() {}
          post = (_method: string, _params: unknown, answer: PathAnswer) => ask(answer);
        },
      },
      "node:child_process": {
        execFile: (
          program: string,
          args: string[],
          _options: unknown,
          finish: Sampler["finish"],
        ) => {
          hold("start");
          const stderr = new EventEmitter();
          const sampler: Sampler = { stall: this.ended, args, stderr, finish };
          if (program === "/usr/bin/sample") this.samplers.push(sampler);
          return { stderr, kill: () => this.finish(sampler, new Error("killed")) };
        },
      },
      "node:fs": {
        readFileSync: (path: string) => {
          const text = this.files.get(path);
          if (text === undefined) throw new Error("ENOENT");
          return text;
        },
        openSync: (path: string) => {
          this.files.set(path, "");
          return path;
        },
        writevSync: (file: string, pieces: Buffer[]) => {
          hold("write");
          const bytes = Buffer.concat(pieces);
          this.files.set(file, bytes.toString());
          return bytes.length;
        },
        closeSync: () => {},
        renameSync: (from: string, to: string) => {
          this.files.set(to, this.files.get(from) ?? "");
          this.files.delete(from);
        },
      },
    };
    // What a thread's own clock has due reaches it as anything else does.
    const due = (work: () => void) => () => {
      thread.waiting.push({ work });
      this.settle();
    };
    const start =
      sources.get(source) ??
      (new Function("require", "process", "setTimeout", "setInterval", source) as Source);
    sources.set(source, start);
    thread.waiting.push({
      work: () =>
        start(
          (name: string) => standIns[name] ?? real(name),
          { platform: "darwin", pid: 4242, hrtime: process.hrtime, on: () => {} },
          (work: () => void, ms: number) => setTimeout(due(work), ms + this.timersLateMs),
          (work: () => void, ms: number) => setInterval(due(work), ms),
        ),
    });
    return thread;
  }

  /** Lets every thread nothing holds hear what has reached it, until none has more. */
  settle(): void {
    for (;;) {
      const thread = this.threads.find((each) => !each.held && each.waiting.length);
      if (!thread) return;
      thread.hearNext();
    }
  }

  private reach(message: unknown): void {
    this.watchdog.waiting.push({ message });
    this.settle();
  }

  /** The main thread's heartbeat, which ends the stall going on; the next one starts with it. */
  beat(): void {
    const reading = {
      at: process.hrtime.bigint(),
      probeNs: 6_000,
      cpu: { user: 0, system: 0 },
      memory: { major: 0, minor: 0, rss: 0, fsRead: 0, voluntary: 0 },
    };
    Atomics.store(this.beatClock, 0, reading.at);
    const before = this.before;
    if (before) {
      this.endedAt[this.ended] = Date.now();
      this.lasted[this.ended] = Date.now() - this.beatAt;
      this.ended += 1;
    }
    this.beatAt = Date.now();
    this.before = reading;
    this.reach({ ...reading, fastestNs: 6_000, ...(before ? { before } : {}) });
  }

  /** The main thread answers a stall's request with the JavaScript it runs then. */
  answer(stall: number, name = "onStreamRead"): void {
    const answer = this.paths.get(stall);
    this.paths.delete(stall);
    const frames = [{ name, file: "stream_base_commons", line: 171, column: 22 }];
    const at = process.hrtime.bigint().toString();
    this.watchdog.waiting.push({
      work: () => answer?.(null, { result: { value: { frames, at } } }),
    });
    this.settle();
  }

  /** `sample` says its last stack is taken. */
  take(sampler: Sampler): void {
    sampler.taken = sampler.stall === this.ended ? "inside" : "after";
    sampler.stderr.emit("data", "Sampling completed, processing symbols...\n");
    this.settle();
  }

  /** `sample` has named its stacks and exits, unless it was stopped before; the first saw a wait, the next one work. */
  finish(sampler: Sampler, stopped: Error | null = null): void {
    sampler.finished = true;
    sampler.finish(stopped, stopped ? "" : sampler === this.samplers[0] ? WAIT : BUSY);
    this.settle();
  }

  lines(): FreezeIncident[] {
    return (this.files.get(RECORD) ?? "")
      .split("\n")
      .filter(Boolean)
      .map((text) => freezeIncidentSchema.parse(JSON.parse(text)));
  }
}

/**
 * Everything that can happen next: time passing, one of the parties the
 * watchdog waits on, or every write of the record or start of a program
 * holding its thread from then until they are free.
 */
type Step =
  | "time"
  | "beat"
  | `answer ${number}`
  | `take ${number}`
  | `end ${number}`
  | `hold ${Hold}`
  | "free";

/** One order of events, played from the start of an app whose main thread has just gone silent. */
class Order {
  readonly files = new Map<string, string>();
  readonly bench = new Bench(this.files);
  readonly answered = new Set<number>();
  /** Whether a write or a start holds its thread as the order ends. */
  held = false;
  /** What can happen after this order. */
  following: Step[] | undefined;
  // What stands at the order's last event, read there because a thread it leaves held runs on as the order returns.
  /** The stalls silent for long enough that the watchdog looked. */
  noticed: number[] = [];
  asked: number[] = [];
  lines: FreezeIncident[] = [];
  /** What an app killed here leaves on the disk, and what its main thread had heard. */
  disk = new Map<string, string>();
  heard: unknown[] = [];
  private readonly left: Step[];

  constructor(
    readonly steps: readonly Step[],
    private readonly stalls: number,
  ) {
    this.bench.whileHeld = () => {
      this.held = true;
      this.play(true);
    };
    // The main thread's first heartbeat starts the recorder's threads, so a hold before it is of what they start with.
    const first = steps[0]?.startsWith("hold") ? 1 : 0;
    this.left = [...steps.slice(0, first), "beat", ...steps.slice(first)];
    this.play(false);
  }

  /** How long the main thread has been silent. */
  silence(): number {
    return Date.now() - this.bench.beatAt;
  }

  /** Plays what is left, or, for a held thread, what happens until it is free. */
  private play(forHeld: boolean): void {
    for (let step = this.left.shift(); step; step = this.left.shift()) {
      const [what, which] = step.split(" ");
      const place = Number(which);
      const sampler = this.bench.samplers[place];
      if (what === "hold") this.bench.stuck.add(which as Hold);
      else if (what === "free") {
        this.bench.stuck.clear();
        this.held = false;
      } else if (what === "time") vi.advanceTimersByTime(2_050);
      else if (what === "beat") this.bench.beat();
      else if (what === "answer") {
        this.answered.add(place);
        this.bench.answer(place);
      } else if (sampler && what === "take") this.bench.take(sampler);
      else if (sampler) this.bench.finish(sampler);
      if (forHeld && !this.held) return;
    }
    if (this.following) return;
    this.following = this.next();
    this.asked = [...this.bench.asked];
    this.lines = this.bench.lines();
    this.disk = new Map(this.files);
    this.heard = [...this.bench.posted];
    this.noticed = [...this.bench.lasted, this.silence()].flatMap((ms, stall) =>
      ms >= NOTICED_MS ? [stall] : [],
    );
  }

  private next(): Step[] {
    const { bench } = this;
    // One step of time already passes every wait the watchdog has, so two in a row add no order.
    const steps: Step[] = this.steps.at(-1) === "time" ? [] : ["time"];
    if (this.silence() >= LINE_MS && bench.ended < this.stalls) steps.push("beat");
    for (const stall of bench.paths.keys()) steps.push(`answer ${stall}`);
    for (const [place, sampler] of bench.samplers.entries()) {
      if (!sampler.taken) steps.push(`take ${place}`);
      else if (!sampler.finished) steps.push(`end ${place}`);
    }
    if (this.held) steps.push("free");
    return steps;
  }
}

/** Plays every order of `length` events that begins with `from`, and hands each to `check`. */
function everyOrder(
  from: Step[],
  length: number,
  stalls: number,
  check: (order: Order) => void,
  after: (order: Order) => Step[] = (order) => order.following ?? [],
): void {
  const walk = (steps: Step[]): void => {
    vi.clearAllTimers();
    const order = new Order(steps, stalls);
    const following = after(order);
    check(order);
    if (steps.length < length) for (const step of following) walk([...steps, step]);
  };
  walk(from);
}

/** The stalls among what the threads told the main one, each of which it counts. */
function counted(messages: unknown[]): FreezeIncident[] {
  return messages.flatMap((message) => {
    const line = freezeIncidentSchema.safeParse(message);
    return line.success ? [line.data] : [];
  });
}

function useBenchClock(): void {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "hrtime"],
      now: new Date("2026-12-20T08:10:46.089Z"),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}

// INF-17299: "The freeze recorder asks for the call path of every stall while
// it goes on, even when its own write of the record waits on the disk."
describe("a stall's call path", () => {
  useBenchClock();

  /** A stall whose request the main thread has yet to answer, though it has run JavaScript since. */
  const owed = ({ bench }: Order) => [...bench.paths.keys()].find((stall) => stall < bench.ended);

  /**
   * What can follow an order when the main thread answers as soon as it runs
   * JavaScript: just before the heartbeat that ends a stall, or right after it.
   * The native sampler has its own cases below.
   */
  function answeringAtOnce(order: Order): Step[] {
    const stall = owed(order);
    if (stall !== undefined) return [`answer ${stall}`];
    return (order.following ?? []).filter((step) => !/^(take|end) /.test(step));
  }

  // Rule: every stall is asked for its call path while it goes on, whatever
  // write of the record or start of a program is held meanwhile, and the
  // record holds each stall once, with the path read for it, as soon as no
  // write is held.
  it.each<{ held: string; from: Step[] }>([
    { held: "the write of the first stall's start", from: ["hold write", "time"] },
    { held: "a later write", from: ["time", "hold write"] },
    { held: "every program's start", from: ["hold start", "time"] },
  ])(
    "is asked for while the stall goes on, in every order of nine events with $held held",
    ({ from }) => {
      let askedInOneHold = 0;
      everyOrder(
        from,
        9,
        4,
        (order) => {
          if (owed(order) !== undefined) return;
          const { bench, held, steps, answered, noticed, asked, lines } = order;
          const words = steps.join(", ");
          expect(asked, words).toEqual(expect.arrayContaining(noticed));
          if (held) askedInOneHold = Math.max(askedInOneHold, asked.length);
          // Only a held write keeps lines from the record.
          if (held && from.includes("hold write")) return;
          expect(new Set(lines.map((line) => line.incidentId)).size, words).toBe(lines.length);
          expect(lines, words).toHaveLength(asked.length);
          const named = lines.filter((line) => "frames" in line && line.frames.length);
          const over = [...answered].filter((stall) => stall < bench.ended);
          expect(named, words).toHaveLength(over.length);
        },
        answeringAtOnce,
      );
      // The orders reach far enough that one hold outlasted several stalls.
      expect(askedInOneHold).toBeGreaterThanOrEqual(3);
    },
    60_000,
  );

  // INF-21502's goal: "make the freeze recorder keep a place for freezes that
  // end before it asks". Of an alpha's newest 500 freezes, 36 had been asked
  // for nothing, 34 of them of 50 to 53 ms.
  // Rule: every silence that reaches the line is recorded once, at its length,
  // and one that ends before the line is not; and each call path on record was
  // read for that silence, there whenever the watchdog, however late its timers
  // run, came to ask before the silence ended.
  const LENGTHS = [44, 46, 49, 50, 51, 53, 60];
  it.each([
    { answers: "as it is asked" },
    { answers: "as it runs again, before its heartbeat" },
    { answers: "after its heartbeat" },
  ])(
    "is kept for a stall that ends just past the line, with the main thread answering $answers",
    ({ answers }) => {
      let nearLine = 0;
      const lates = Array.from({ length: 9 }, (_, late) => late);
      for (const late of lates.flatMap((first) => lates.map((second) => [first, second])))
        for (const silences of LENGTHS.flatMap((first) =>
          LENGTHS.map((second) => [first, second]),
        )) {
          vi.clearAllTimers();
          const files = new Map<string, string>();
          const bench = new Bench(files);
          bench.beat();
          const reply = (silence: number) => {
            if (bench.paths.has(silence)) bench.answer(silence, `silence ${silence}`);
          };
          for (const [silence, length] of silences.entries()) {
            bench.timersLateMs = late[silence] ?? 0;
            for (let ms = 1; ms <= length; ms += 1) {
              vi.advanceTimersByTime(1);
              if (answers === "as it is asked") reply(silence);
            }
            if (answers === "as it runs again, before its heartbeat") reply(silence);
            bench.beat();
            reply(silence);
          }
          const words = `silences of ${silences.join(" and ")} ms, ${late.join(" and ")} ms late`;
          const stalls = silences.flatMap((length, silence) =>
            length >= LINE_MS ? [{ silence, length }] : [],
          );
          const lines = bench.lines();
          expect(
            lines.map((line) => line.status === "completed" && line.wallMs),
            words,
          ).toEqual(stalls.map(({ length }) => length));
          for (const [at, { silence, length }] of stalls.entries()) {
            const line = lines[at] as FreezeIncident & { status: "completed" };
            const names = line.frames.map((frame) => frame.name);
            // The look a silence gets may have been set in the one before it.
            const latest = Math.max(...late.slice(0, silence + 1));
            const due = LINE_MS - EARLY_MS + latest <= length;
            if (due || names.length > 0) expect(names, words).toEqual([`silence ${silence}`]);
          }
          nearLine += silences.filter(
            (length, silence) => length >= LINE_MS && length < LINE_MS + (late[silence] ?? 0),
          ).length;
        }
      // Stalls that ended before a watchdog looking only at the line would have asked.
      expect(nearLine).toBeGreaterThan(2_000);
    },
  );

  // Rule: the main thread hears of a stall only once its line is written, so a
  // stall is counted once even when the app is killed while a write is held.
  it("is counted once when the app is killed with a write held, in every order of nine events", () => {
    let completed = 0;
    everyOrder(
      ["time", "hold write"],
      9,
      4,
      ({ held, steps, disk, heard }) => {
        if (!held) return;
        vi.clearAllTimers();
        const recovering = new Bench(disk);
        recovering.settle();
        const stalls = counted([...heard, ...recovering.posted]).map((line) => line.incidentId);
        expect(new Set(stalls).size, steps.join(", ")).toBe(stalls.length);
        completed = Math.max(completed, stalls.length);
      },
      answeringAtOnce,
    );
    expect(completed).toBeGreaterThan(0);
  }, 60_000);
});

describe("a stall's native sample", () => {
  useBenchClock();

  it("is asked for once a stall has gone a second with no JavaScript frame read", () => {
    const bench = new Bench(new Map());
    bench.beat();
    vi.advanceTimersByTime(950);
    expect(bench.samplers).toEqual([]);
    vi.advanceTimersByTime(20_000);
    expect(bench.samplers.map((sampler) => sampler.args)).toEqual([
      ["4242", "1", "10", "-file", "/dev/stdout"],
    ]);
    // A process that dies stuck shows the sample was asked for, even with none back.
    expect(bench.lines()).toEqual([
      expect.objectContaining({ status: "started", nativeRequestedAt: expect.any(String) }),
    ]);
  });

  it("is never asked for in a stall whose JavaScript was read", () => {
    const bench = new Bench(new Map());
    bench.beat();
    vi.advanceTimersByTime(60);
    bench.answer(0);
    vi.advanceTimersByTime(20_000);
    expect(bench.samplers).toEqual([]);
  });

  /** Kills the app after an order, and checks what the next start finds and what was counted. */
  function check(order: Order, kept: Set<string>): void {
    const { bench, files, answered } = order;
    const now = Date.now();
    const stalls = bench.ended + (order.silence() >= NOTICED_MS ? 1 : 0);
    vi.clearAllTimers();
    const recovering = new Bench(files);
    recovering.settle();
    const lines = recovering.lines().sort((a, b) => a.at.localeCompare(b.at));
    const told = counted([...bench.posted, ...recovering.posted]);
    const joined = bench.posted.flatMap((message) =>
      message && typeof message === "object" && "sampled" in message
        ? [freezeIncidentSchema.parse(message.sampled)]
        : [],
    );
    const words = order.steps.join(", ");
    expect(lines, words).toHaveLength(stalls);
    for (const [stall, line] of lines.entries()) {
      const complete =
        stall < bench.ended &&
        (!bench.asked.has(stall) ||
          answered.has(stall) ||
          now - (bench.endedAt[stall] ?? now) >= 1_000);
      expect(line.status, words).toBe(complete ? "completed" : "interrupted");
      const mine = told.filter((one) => one.incidentId === line.incidentId);
      expect(mine, words).toHaveLength(1);
      const place = bench.samplers.findIndex((sampler) => sampler.stall === stall);
      const sampler = bench.samplers[place];
      const named = sampler?.finished && sampler.taken === "inside";
      const name = named ? (place === 0 ? IN_WAIT : IN_WORK) : undefined;
      expect(line.native?.frames[0]?.name, words).toBe(name);
      const heard = [...mine, ...joined.filter((one) => one.incidentId === line.incidentId)];
      expect(heard.at(-1)?.native?.frames[0]?.name, words).toBe(name);
      if (name) kept.add(name);
    }
  }

  /** The samples kept over every order, each order checked. */
  function kept(from: Step[], length: number, stalls: number): Set<string> {
    const names = new Set<string>();
    everyOrder(from, length, stalls, (order) => {
      if (!order.held) check(order, names);
    });
    return names;
  }

  // Rule: whatever order a long stall's native sample, its call path and its
  // end come in, and wherever the app is then killed, the stall has one line
  // and is counted once, and both hold its own sample once that is read,
  // unless the stall ended before its last stack was taken.
  it("stays with its own stall, counted once, in every order of eight events and a kill", () => {
    // The orders reach far enough that each of the two stalls kept a sample in some of them.
    expect(kept(["time"], 8, 2)).toEqual(new Set([IN_WAIT, IN_WORK]));
  }, 60_000);

  // INF-17252: a write of the record waited on the disk through the whole of
  // the next, longer stall.
  it("stays with a stall that came and went while the write before it was held", () => {
    expect(kept(["hold write", "time"], 8, 3)).toEqual(new Set([IN_WAIT, IN_WORK]));
  }, 60_000);

  it("stays with its own stall when a write is held partway through", () => {
    expect(kept(["time", "hold write"], 7, 3)).toEqual(new Set([IN_WAIT]));
  }, 60_000);

  it("stays with the middle one of three stalls when writing the first was held", () => {
    expect(kept(["time", "answer 0", "hold write"], 8, 3)).toEqual(new Set([IN_WAIT]));
  }, 60_000);
});
