import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { newKoffiGate } from "./koffiGate";
import { READY_OF_SOURCE, READY_SAMPLE_MS, READY_SAMPLER_SOURCE } from "./readyTime";

// INF-17894: "Make each main-thread freeze record say how long that thread was
// ready to run but not running", and "Where a system cannot give this number,
// the record says so and never shows zero."

type Ready = { ms: number; overMs: number; samples: number } | { unavailable: string };

/** What the main thread does between two readings: on a processor, wanting one, or waiting for something else. */
type Doing = "runs" | "starves" | "waits";
type Slice = { doing: Doing; ms: number };

const RUN_STATE = { runs: 1, starves: 1, waits: 3 };
const MAIN = 7001n;

const readyOf = new Function(
  "slots",
  "beat",
  "supported",
  `${READY_OF_SOURCE}\nreturn readyOf(slots, beat, supported);`,
) as (slots: BigInt64Array, beat: bigint, supported: boolean) => Ready;
const startSampler = new Function("require", "process", "setTimeout", READY_SAMPLER_SOURCE) as (
  ...given: unknown[]
) => void;

/** The real ready thread on a Mac whose clock, main thread and kernel answers this check moves by hand. */
class Mac {
  readonly slots = new BigInt64Array(new SharedArrayBuffer(24));
  /** Whether the kernel answers for the main thread. */
  answers = true;
  private readonly beatClock = new BigInt64Array(new SharedArrayBuffer(32));
  private nowNs = 1_000_000_000n;
  private cpuNs = 5_000_000n;
  private doing: Doing = "runs";
  private due: (() => void) | undefined;
  private hear: (beat: bigint) => void = () => {};

  constructor() {
    const procPidinfo = (_pid: number, flavor: number, thread: bigint, into: Buffer) => {
      if (flavor === 28) {
        for (const [at, id] of [MAIN + 40n, MAIN, MAIN + 2n].entries()) {
          into.writeBigUInt64LE(id, at * 8);
        }
        return 24;
      }
      if (!this.answers || thread !== MAIN) return 0;
      into.writeBigUInt64LE(this.cpuNs, 0);
      into.writeInt32LE(RUN_STATE[this.doing], 24);
      return 112;
    };
    const standIns: Record<string, unknown> = {
      koffi: { load: () => ({ func: () => procPidinfo }) },
      "node:worker_threads": {
        parentPort: {
          on: (_event: string, hear: (beat: bigint) => void) => {
            this.hear = hear;
          },
        },
        workerData: {
          beatClock: this.beatClock,
          atSlot: 0,
          slots: this.slots,
          everyMs: READY_SAMPLE_MS,
          koffiPath: "koffi",
          koffiGate: newKoffiGate(),
        },
      },
    };
    const real = createRequire(import.meta.url);
    startSampler(
      (name: string) => standIns[name] ?? real(name),
      { platform: "darwin", pid: 4242, hrtime: { bigint: () => this.nowNs } },
      (work: () => void) => {
        this.due = work;
      },
    );
  }

  beat(): bigint {
    this.nowNs += 1_000_000n;
    Atomics.store(this.beatClock, 0, this.nowNs);
    return this.nowNs;
  }

  /** The watchdog notices the stall after `beat`, and the main thread goes through `slices` with a reading at each end. */
  stall(beat: bigint, slices: readonly Slice[]): void {
    this.doing = slices[0]?.doing ?? "runs";
    this.hear(beat);
    slices.forEach(({ doing, ms }, at) => {
      this.nowNs += BigInt(ms) * 1_000_000n;
      if (doing === "runs") this.cpuNs += BigInt(ms) * 1_000_000n;
      this.doing = slices[at + 1]?.doing ?? doing;
      this.read();
    });
  }

  /** The ready thread's next reading. */
  read(): void {
    const work = this.due;
    this.due = undefined;
    work?.();
  }

  ready(beat: bigint): Ready {
    return readyOf(this.slots, beat, true);
  }
}

/** On time, and late enough that the ready thread waited for a processor too. */
const SLICES: Slice[] = (["runs", "starves", "waits"] as const).flatMap((doing) =>
  [READY_SAMPLE_MS, 40].map((ms) => ({ doing, ms })),
);
const MOST_SLICES = 5;

function* everyStall(): Generator<Slice[]> {
  let of: Slice[][] = [[]];
  for (let count = 1; count <= MOST_SLICES; count++) {
    of = of.flatMap((before) => SLICES.map((next) => [...before, next]));
    yield* of;
  }
}

const sum = (slices: readonly Slice[], doing?: Doing) =>
  slices.reduce((ms, slice) => ms + (!doing || slice.doing === doing ? slice.ms : 0), 0);

describe("the time a stalled main thread was ready with no processor", () => {
  // Formal verification, a bounded check: every stall of up to five slices.
  // The state is read only at a slice's ends, so a slice the main thread left
  // for or from a wait can be off by half its length, and no other by anything.
  it("is that time, in every stall of up to five slices", () => {
    let stalls = 0;
    for (const slices of everyStall()) {
      const mac = new Mac();
      const beat = mac.beat();
      mac.stall(beat, slices);
      const next = mac.beat();
      mac.read();
      const ready = mac.ready(beat);
      if (!("ms" in ready)) throw new Error(`no time for ${JSON.stringify(slices)}`);
      expect(ready.overMs).toBe(sum(slices));
      expect(ready.samples).toBe(slices.length + 1);
      const unsure = slices.reduce((ms, slice, at) => {
        const after = slices[at + 1] ?? slice;
        return ms + ((slice.doing === "waits") !== (after.doing === "waits") ? slice.ms / 2 : 0);
      }, 0);
      const off = Math.abs(ready.ms - sum(slices, "starves"));
      if (off > unsure + 0.5) throw new Error(`${off} ms off in ${JSON.stringify(slices)}`);
      expect(ready.ms + sum(slices, "runs")).toBeLessThanOrEqual(ready.overMs + unsure);
      // The stall after it has readings of its own or none.
      expect(mac.ready(next)).toEqual({ unavailable: "missed" });
      mac.stall(next, []);
      expect(mac.ready(next)).toEqual({ unavailable: "missed" });
      stalls += 1;
    }
    expect(stalls).toBe(6 + 6 ** 2 + 6 ** 3 + 6 ** 4 + 6 ** 5);
  });

  it("is never given once the system stops answering, at any reading", () => {
    for (let good = 0; good <= MOST_SLICES; good++) {
      const mac = new Mac();
      const beat = mac.beat();
      if (good === 0) mac.answers = false;
      mac.stall(
        beat,
        Array.from({ length: Math.max(0, good - 1) }, () => ({ doing: "waits", ms: 5 })),
      );
      mac.answers = false;
      mac.read();
      expect(mac.ready(beat)).toEqual({ unavailable: "failed" });
    }
  });

  it("is said to be unavailable on a system with no such reading", () => {
    const mac = new Mac();
    const beat = mac.beat();
    mac.stall(beat, [{ doing: "waits", ms: 40 }]);
    expect(readyOf(mac.slots, beat, false)).toEqual({ unavailable: "system" });
  });
});
