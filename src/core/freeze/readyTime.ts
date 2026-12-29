import { KOFFI_GATE_SOURCE } from "./koffiGate";

/**
 * How the freeze recorder measures the time the main thread was ready to run
 * and had no processor (docs/freeze-recorder.md, "The ready time"), as source a
 * thread the watchdog starts runs (./watchdog.ts) and as source the watchdog
 * reads its answer with. Neither loads anything the thread does not need.
 *
 * No system hands a program that time for one thread in a form the record can
 * take whole: macOS keeps no such count, and Linux adds a wait to its count
 * only once it is over. Both say, for next to nothing, whether a thread is
 * ready or waiting and how much processor time it has used. A ready thread is
 * one that runs or wants to, so its ready time less its processor time is the
 * time it wanted a processor and had none.
 */

/** How often a stalled main thread is read: often enough to place a wait of tens of milliseconds, at a few microseconds each. */
export const READY_SAMPLE_MS = 5;

/**
 * The memory the ready thread and the watchdog share. `reading` packs the
 * ready time and the span it was measured over, in whole milliseconds, and
 * the count of readings into one word, so the watchdog never reads one of
 * them from before an update and another from after it.
 */
// i18n-exempt: code the watchdog's and the ready thread's threads run
const READY_SLOTS = "const READY_SLOT = { beat: 0, reading: 1, failed: 2 };";

/**
 * `readyOf(slots, beat, supported)`: what the record says of the stall that
 * followed a heartbeat. A time is given only from two readings or more inside
 * the stall; anything less says why there is none, never zero.
 */
// i18n-exempt: code the watchdog's thread runs
export const READY_OF_SOURCE = String.raw`
${READY_SLOTS}
function readyOf(slots, beat, supported) {
  if (!supported) return { unavailable: "system" };
  if (Atomics.load(slots, READY_SLOT.failed) !== 0n) return { unavailable: "failed" };
  if (Atomics.load(slots, READY_SLOT.beat) !== beat) return { unavailable: "missed" };
  const packed = Atomics.load(slots, READY_SLOT.reading);
  const samples = Number(packed & 0xffffn);
  if (samples < 2) return { unavailable: "missed" };
  return { ms: Number(packed >> 40n), overMs: Number((packed >> 16n) & 0xffffffn), samples };
}
`;

/**
 * The ready thread. It hears the heartbeat a stall followed and reads the main
 * thread every `everyMs` until the next heartbeat, so it wakes for nothing at
 * rest. A reading counts only when that heartbeat is still the newest after
 * it, so none is of what ran after the stall.
 *
 * Between two readings the thread counts as ready for as much of the time as
 * its state at the two ends says: all, half or none. Processor time is taken
 * off the whole sum and not off each piece, since a piece that begins and ends
 * in a wait can hold running time that the pieces beside it make up for.
 *
 * It uses koffi, its load included, only through the gate (./koffiGate.ts),
 * whose closing says this thread is about to be ended: it then reads no more,
 * and marks no failure, since the system never refused.
 */
// i18n-exempt: code the ready thread's thread runs
export const READY_SAMPLER_SOURCE = String.raw`
const { parentPort, workerData } = require("node:worker_threads");
const { beatClock, atSlot, slots, everyMs, koffiPath, koffiGate } = workerData;
${READY_SLOTS}
${KOFFI_GATE_SOURCE}
const nowMs = () => Number(process.hrtime.bigint() / 1000n) / 1000;

// macOS: libproc's answer for one thread of this process.
function macReader() {
  const PROC_PIDTHREADID64INFO = 15;
  const PROC_PIDLISTTHREADIDS = 28;
  const TH_STATE_RUNNING = 1;
  const proc_pidinfo = require(koffiPath).load("/usr/lib/libSystem.B.dylib")
    .func("int proc_pidinfo(int pid, int flavor, uint64_t arg, void *buffer, int size)");
  const ids = Buffer.alloc(8 * 4096);
  const listed = proc_pidinfo(process.pid, PROC_PIDLISTTHREADIDS, 0n, ids, ids.length);
  // The system numbers threads upward as they start, so a process's lowest is its first: the main one.
  let main;
  for (let at = 0; at + 8 <= listed; at += 8) {
    const id = ids.readBigUInt64LE(at);
    if (main === undefined || id < main) main = id;
  }
  if (main === undefined) throw new Error("no thread listed");
  // struct proc_threadinfo: user and system time in nanoseconds, then usage, policy and run state.
  const info = Buffer.alloc(112);
  return () => {
    if (proc_pidinfo(process.pid, PROC_PIDTHREADID64INFO, main, info, info.length) !== info.length) return null;
    return {
      cpuMs: Number(info.readBigUInt64LE(0) + info.readBigUInt64LE(8)) / 1e6,
      ready: info.readInt32LE(24) === TH_STATE_RUNNING,
    };
  };
}

// Linux: the main thread's files under /proc, which no disk stands behind.
function linuxReader() {
  const fs = require("node:fs");
  const open = (name) => fs.openSync("/proc/self/task/" + process.pid + "/" + name, "r");
  const stat = open("stat");
  const schedstat = open("schedstat");
  const bytes = Buffer.alloc(1024);
  const textOf = (file) => bytes.toString("latin1", 0, fs.readSync(file, bytes, 0, bytes.length, 0));
  return () => {
    const state = textOf(stat);
    const ran = Number(textOf(schedstat).split(" ")[0]);
    // A kernel built without scheduler counts answers zeros, and the main thread has run.
    if (!(ran > 0)) return null;
    return { cpuMs: ran / 1e6, ready: state.charAt(state.lastIndexOf(")") + 2) === "R" };
  };
}

function fail() {
  Atomics.store(slots, READY_SLOT.failed, 1n);
}

function sampleStall(read, beat) {
  let first = null;
  let last = null;
  let readyMs = 0;
  let samples = 0;
  const take = () => {
    let main = null;
    try { main = insideKoffi(koffiGate, read); } catch {}
    if (main === undefined) return;
    const at = nowMs();
    if (Atomics.load(beatClock, atSlot) !== beat) return;
    if (!main) return fail();
    if (last) readyMs += ((at - last.at) * (Number(last.ready) + Number(main.ready))) / 2;
    last = { at, ...main };
    first ??= last;
    samples = Math.min(samples + 1, 0xffff);
    const overMs = Math.min(Math.round(at - first.at), 0xffffff);
    const ms = Math.min(Math.max(0, Math.round(readyMs - (main.cpuMs - first.cpuMs))), overMs);
    Atomics.store(slots, READY_SLOT.reading, (BigInt(ms) << 40n) | (BigInt(overMs) << 16n) | BigInt(samples));
    Atomics.store(slots, READY_SLOT.beat, beat);
    setTimeout(take, everyMs);
  };
  take();
}

try {
  const read = insideKoffi(koffiGate, () => {
    const reader = process.platform === "darwin" ? macReader() : linuxReader();
    if (!reader()) throw new Error("no reading");
    return reader;
  });
  if (read) parentPort.on("message", (beat) => sampleStall(read, beat));
} catch {
  fail();
}
`;
