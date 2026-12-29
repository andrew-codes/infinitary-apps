import { type FileHandle, mkdir, open } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * One file written in the thread pool, never on the main thread: each thing
 * asked of it takes its turn, and is written where the file is by then.
 */
export class AwayFile {
  /** The last thing asked of the file off the main thread, which the next waits for (`inTurn`). */
  private lane: Promise<unknown> = Promise.resolve();

  constructor(
    /**
     * Where the file is now. Whoever renames it names its new place here in
     * the same step, and a write still waiting then goes there.
     */
    public file: string,
    /** The file's permissions when this creates it. */
    protected readonly mode = 0o600,
  ) {}

  /**
   * Runs `work` once everything asked of the file before it is written, and
   * holds what is asked after it until it ends: a rewrite of the file in
   * place would drop a line written while it runs.
   */
  inTurn<T>(work: () => Promise<T>): Promise<T> {
    const done = this.lane.then(work);
    this.lane = done.catch(() => undefined);
    return done;
  }

  /** Resolves once nothing asked of the file waits to be written: the app can stop then and lose none of it. */
  async written(): Promise<void> {
    let last: Promise<unknown>;
    do {
      last = this.lane;
      await last;
    } while (last !== this.lane);
  }

  /**
   * The file open with `flags`, where it is once it is open: the main thread
   * can move it while the thread pool opens it, and what is written to the
   * place it left would belong to whatever is kept there next.
   */
  protected async openAway(flags: string | number): Promise<FileHandle> {
    for (;;) {
      const { file } = this;
      let handle: FileHandle | undefined;
      try {
        await mkdir(dirname(file), { recursive: true });
        handle = await open(file, flags, this.mode);
      } catch (error) {
        if (file === this.file) throw error;
      }
      if (handle && file === this.file) return handle;
      await handle?.close();
    }
  }
}
