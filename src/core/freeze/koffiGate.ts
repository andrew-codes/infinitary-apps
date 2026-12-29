/**
 * Keeps the freeze recorder's ready thread (./readyTime.ts) from being ended
 * while it is inside koffi (docs/freeze-recorder.md, "When the core stops").
 * Node refuses every exception raised on a thread it is ending, and koffi,
 * whose load raises some of its own, answers that refusal by aborting the
 * whole process. Nothing in JavaScript can catch it, so whoever ends the
 * thread first waits until it is out of koffi.
 *
 * The gate is one word of memory the threads share, a bit for a thread inside
 * and a bit for closed, changed only in single atomic steps: a thread goes in
 * only by finding the word empty, so none goes in once the gate has closed.
 */

/** A gate no thread has gone through yet. */
export const newKoffiGate = () => new Int32Array(new SharedArrayBuffer(4));

/**
 * `insideKoffi(gate, work)` runs work that uses koffi and gives its answer, or
 * undefined, running nothing, once the gate has closed. `closeKoffi(gate,
 * waitMs)` closes it for good and holds the calling thread until no thread is
 * inside, or for `waitMs` when given, and says whether the thread is out and
 * may be ended.
 */
// i18n-exempt: code the watchdog's and the ready thread's threads run
export const KOFFI_GATE_SOURCE = String.raw`
const KOFFI_INSIDE = 1;
const KOFFI_CLOSED = 2;
function insideKoffi(gate, work) {
  if (Atomics.compareExchange(gate, 0, 0, KOFFI_INSIDE) !== 0) return undefined;
  try {
    return work();
  } finally {
    Atomics.and(gate, 0, ~KOFFI_INSIDE);
    Atomics.notify(gate, 0);
  }
}
function closeKoffi(gate, waitMs) {
  Atomics.or(gate, 0, KOFFI_CLOSED);
  // The caller may end the thread before its own notify, so it wakes whoever else waits.
  if (Atomics.wait(gate, 0, KOFFI_INSIDE | KOFFI_CLOSED, waitMs) === "timed-out") return false;
  Atomics.notify(gate, 0);
  return true;
}
`;

/** The same for the process's main thread. */
// i18n-exempt: the threads' own source, which no person reads
export const closeKoffi = new Function(`${KOFFI_GATE_SOURCE}\nreturn closeKoffi;`)() as (
  gate: Int32Array,
  waitMs?: number,
) => boolean;
