import type { HostChildProcess, HostChildSpawner } from "../host";

/** What the graphics chip answered; a part it did not answer is absent, never 0. */
export type GraphicsReading = {
  /** The share of the chip in use, 0 to 1. */
  busy?: number;
  /** The time the chip has spent on each program that uses it, in milliseconds by process number. */
  times?: ReadonlyMap<number, number>;
};

/** A reading as the process sends it (./graphicsProcess.ts). */
export type GraphicsAnswer = { busy?: number; times?: [number, number][] };

/** How long a resource reading waits for the chip's use before it goes on without it. */
export const GRAPHICS_WAIT_MS = 250;
/** A process silent this long is stuck in a read, not slow to start on a busy computer. */
export const GRAPHICS_SILENT_MS = 10_000;
/** The first process that ends may be followed at once; each later one waits twice as long as the last. */
export const GRAPHICS_START_GAP_MS = 60_000;

const NONE: GraphicsReading = {};

/**
 * Asks one lasting process for the graphics chip's use, so a fault in the
 * system's own calls ends that process and never this one. `read` never
 * rejects: a process that ends, hangs or cannot start answers nothing.
 *
 * The next reading starts a process that ended again. macOS records each crash
 * and may show it to the person, so the starts of one that keeps ending come
 * further and further apart. A chip that answers nothing at all, as on an
 * Intel Mac, has its process ended by the same rule rather than kept for nothing.
 */
export class GraphicsReader {
  private child: HostChildProcess | undefined;
  /** The one question under way; an answer that comes after its reading went on is dropped. */
  private asked: { at: number; answer: (reading: GraphicsReading) => void } | undefined;
  private startAfter = Number.NEGATIVE_INFINITY;
  private gap = GRAPHICS_START_GAP_MS;
  private disposed = false;

  constructor(
    private readonly spawner: HostChildSpawner,
    private readonly now: () => number = () => performance.now(),
  ) {}

  read(): Promise<GraphicsReading> {
    if (this.asked && this.now() - this.asked.at >= GRAPHICS_SILENT_MS) this.end();
    if (this.asked) return Promise.resolve(NONE);
    const child = this.child ?? this.start();
    if (!child) return Promise.resolve(NONE);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(NONE), GRAPHICS_WAIT_MS);
      this.asked = {
        at: this.now(),
        answer: (reading) => {
          clearTimeout(timer);
          resolve(reading);
        },
      };
      try {
        child.postMessage("read");
      } catch {
        this.end();
      }
    });
  }

  dispose(): void {
    this.disposed = true;
    this.end();
  }

  private start(): HostChildProcess | undefined {
    const now = this.now();
    if (this.disposed || now < this.startAfter) return undefined;
    // The first start sets no wait, so one fault costs one reading.
    if (this.startAfter !== Number.NEGATIVE_INFINITY) {
      this.startAfter = now + this.gap;
      this.gap *= 2;
    } else this.startAfter = now;
    let child: HostChildProcess;
    try {
      child = this.spawner.spawn();
    } catch {
      return undefined;
    }
    this.child = child;
    child.onMessage((message) => {
      if (this.child === child) this.heard(message as GraphicsAnswer);
    });
    child.onExit(() => {
      if (this.child === child) this.end();
    });
    return child;
  }

  private heard({ busy, times }: GraphicsAnswer): void {
    if (busy === undefined && times === undefined) {
      this.end();
      return;
    }
    this.settle({
      ...(busy === undefined ? {} : { busy }),
      ...(times === undefined ? {} : { times: new Map(times) }),
    });
  }

  private end(): void {
    const child = this.child;
    this.child = undefined;
    child?.kill();
    this.settle(NONE);
  }

  private settle(reading: GraphicsReading): void {
    const asked = this.asked;
    this.asked = undefined;
    asked?.answer(reading);
  }
}
