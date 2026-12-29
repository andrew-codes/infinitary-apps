/**
 * One live-client count and one slot for store tasks on a Claude store.
 * Sessions renew themselves; an idle rejection may ask the client's usage
 * read once through the same slot as sign-in and sign-out. A refresh token
 * is single use, so the check and claim are synchronous, and a client attach
 * waits for the slot before it starts. A model list read is one more client
 * beside the work: it never waits, and a sign-in or sign-out ends it before
 * rewriting the store. Background operations never queue behind the slot or
 * a live session.
 */

type LeaseState = {
  /** Live clients holding the store open: sessions and list reads. */
  readers: number;
  mirrors: Set<() => Promise<void>>;
  /** The list reads among them, each ended by a sign-in or sign-out. */
  listReads: Set<ListRead>;
  /** A one-shot store task is running right now. */
  writer: boolean;
  /** Resolvers waiting for the current writer to finish. */
  waiting: (() => void)[];
};

type ListRead = { stop: AbortController; exited: Promise<void> };

const leases = new Map<string, LeaseState>();

function stateFor(configDir: string): LeaseState {
  let state = leases.get(configDir);
  if (!state) {
    state = { readers: 0, mirrors: new Set(), listReads: new Set(), writer: false, waiting: [] };
    leases.set(configDir, state);
  }
  return state;
}

function releaseWriter(state: LeaseState): void {
  state.writer = false;
  const waiting = state.waiting;
  state.waiting = [];
  for (const resolve of waiting) resolve();
}

export type StoreLeaseRefusal = "session_active" | "store_busy";

export type StoreLeaseResult<T> =
  | { ran: true; value: T }
  | { ran: false; refusal: StoreLeaseRefusal };

/**
 * Hold the store open for one live client session. Waits out an in-flight
 * one-shot task (bounded by that task's own timeout) so a session never starts
 * while the store is mid-rewrite, then registers before any client is spawned.
 */
export async function acquireSessionLease(
  configDir: string,
  mirror?: () => Promise<void>,
): Promise<() => void> {
  const state = stateFor(configDir);
  while (state.writer) {
    await new Promise<void>((resolve) => state.waiting.push(resolve));
  }
  state.readers += 1;
  if (mirror) state.mirrors.add(mirror);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (mirror) state.mirrors.delete(mirror);
    state.readers = Math.max(0, state.readers - 1);
  };
}

/** Save the live tails before logout can erase them, without waiting for a turn to end. */
export async function mirrorBeforeLogout(configDir: string): Promise<void> {
  await Promise.all(Array.from(stateFor(configDir).mirrors, (mirror) => mirror()));
}

/** A list read's hold on the store: `stop` aborts when a sign-in or sign-out needs it. */
export type ClientLease = { stop: AbortSignal; release: () => void };

/**
 * Count one model list read's client beside the live sessions, or refuse at
 * once while a store task (sign-in, sign-out, renewal) rewrites the store.
 * The check and the claim happen in one tick. The caller releases once its
 * client has exited, on every path, and stops its client when `stop` aborts:
 * a sign-in or sign-out waits for that release before it starts.
 */
export function tryClientLease(configDir: string): ClientLease | undefined {
  const state = stateFor(configDir);
  if (state.writer) return undefined;
  state.readers += 1;
  let exit: () => void = () => {};
  const read: ListRead = {
    stop: new AbortController(),
    exited: new Promise<void>((resolve) => {
      exit = resolve;
    }),
  };
  state.listReads.add(read);
  let released = false;
  return {
    stop: read.stop.signal,
    release: () => {
      if (released) return;
      released = true;
      state.readers = Math.max(0, state.readers - 1);
      state.listReads.delete(read);
      exit();
    },
  };
}

/** Ends every list read on the store and resolves once each has released. */
async function endListReads(state: LeaseState): Promise<void> {
  const reads = [...state.listReads];
  for (const read of reads) read.stop.abort();
  await Promise.all(reads.map((read) => read.exited));
}

/** Whether a live client session, not a list read, currently holds this account's store. */
export function hasActiveSession(configDir: string): boolean {
  const state = leases.get(configDir);
  return state !== undefined && state.readers - state.listReads.size > 0;
}

/**
 * Run a one-shot store task only if the store is free RIGHT NOW, and never
 * behind a live client, a list read included: the idle renewal defers to
 * both. The check and the claim happen in one tick, so the
 * caller cannot lose a race between deciding and spawning.
 */
export async function tryExclusiveStoreTask<T>(
  configDir: string,
  task: () => Promise<T>,
): Promise<StoreLeaseResult<T>> {
  const state = stateFor(configDir);
  if (state.readers > 0) return { ran: false, refusal: "session_active" };
  if (state.writer) return { ran: false, refusal: "store_busy" };
  state.writer = true;
  try {
    return { ran: true, value: await task() };
  } finally {
    releaseWriter(state);
  }
}

/**
 * Run a one-shot store task, waiting for another one to finish. Used by the
 * user-initiated paths (login, logout), which must happen rather than defer.
 * It still never overlaps another store task, and it ends every list read
 * first and waits for its client to exit: the slot is claimed before the
 * reads are ended, so no new one starts in between.
 */
export async function runExclusiveStoreTask<T>(
  configDir: string,
  task: () => Promise<T>,
): Promise<T> {
  const state = stateFor(configDir);
  while (state.writer) {
    await new Promise<void>((resolve) => state.waiting.push(resolve));
  }
  state.writer = true;
  try {
    // With no list read to end, the task starts in the tick that claims the
    // slot, so with the slot free its first synchronous step has run when
    // this call returns.
    if (state.listReads.size > 0) await endListReads(state);
    return await task();
  } finally {
    releaseWriter(state);
  }
}

/** Test seam: forget every lease. Never called in production. */
export function resetStoreLeasesForTest(): void {
  leases.clear();
}
