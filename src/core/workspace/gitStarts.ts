import { TurnStarts } from "../turnStarts";

/**
 * How long one turn of the main thread may spend starting the app's own
 * gits. A start takes about 0.2 ms of it on a Mac, to build git's
 * environment, before the programs' thread runs git (`gitProcess.ts`), and
 * one pass can ask for 156 at once (INF-15658). Two slices back to back, the
 * turn that asked and the one right after it, stay well inside the freeze
 * recorder's 50 ms line with room for the work around them.
 */
export const GIT_START_SLICE_MS = 8;

/** Every git the app starts, in the order asked and a few per turn of the main thread. */
export const gitStarts = new TurnStarts({ sliceMs: GIT_START_SLICE_MS });
