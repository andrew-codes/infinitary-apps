/**
 * Work that may rest between its parts, so a long answer never holds the
 * main thread for the whole of it: each `yield` is a place it can stop. The
 * same parts run either at once, for a reader that cannot wait, or over the
 * main thread's turns, and return the same value.
 */
export type Parts<T> = Generator<void, T, void>;

/**
 * How long the parts work before the turn is given back, in milliseconds.
 * Counted in time, not parts: one part costs a hundred times another. A turn
 * ends at the first rest past it, so it holds this long plus one part.
 */
export const TURN_SLICE_MS = 8;

/** How many times a read is taken over turns before it is taken at once (`atOneMoment`). */
const MOMENT_READS = 3;

export type TurnOptions = {
  sliceMs?: number;
  /** Runs what comes next on a later turn of the main thread; `setImmediate` by default. */
  nextTurn?: (run: () => void) => unknown;
  /** Runs one turn's parts, such as inside a timed step (docs/freeze-recorder.md). */
  turn?: <R>(run: () => R) => R;
};

/** Every part now, on this turn. */
export function atOnce<T>(parts: Parts<T>): T {
  for (;;) {
    const part = parts.next();
    if (part.done) return part.value;
  }
}

/** The parts over as many turns as they need, giving the turn back after every `sliceMs` of work. */
export async function inTurns<T>(
  parts: Parts<T>,
  { sliceMs = TURN_SLICE_MS, nextTurn = setImmediate, turn = (run) => run() }: TurnOptions = {},
): Promise<T> {
  const slice = (): IteratorResult<void, T> => {
    const since = performance.now();
    let part = parts.next();
    while (!part.done && performance.now() - since < sliceMs) part = parts.next();
    return part;
  };
  for (;;) {
    const part = turn(slice);
    if (part.done) return part.value;
    await new Promise<void>((resolve) => nextTurn(resolve));
  }
}

/**
 * A read over turns that answers what its record holds at one moment. What
 * the record holds may change at a rest, which would leave the answer part
 * from before the change and part from after, so the read is taken again when
 * `moment`, a mark that moves with every such change, moved meanwhile. While
 * it keeps moving, the last read is taken at once.
 */
export async function atOneMoment<T>(
  read: () => Parts<T>,
  moment: () => string | number,
  turns: TurnOptions = {},
): Promise<T> {
  for (let reads = 0; reads < MOMENT_READS; reads += 1) {
    const before = moment();
    const answer = await inTurns(read(), turns);
    if (moment() === before) return answer;
  }
  const { turn = (run) => run() } = turns;
  return turn(() => atOnce(read()));
}
