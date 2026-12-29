import { Worker } from "node:worker_threads";
import { settingFrom } from "@shared/envSettings";
import { isAlphaVersion } from "@shared/semver";
import { KOFFI_GATE_SOURCE } from "./koffiGate";
import { NATIVE_SAMPLER_SOURCE } from "./nativeSample";
import { READY_OF_SOURCE, READY_SAMPLE_MS, READY_SAMPLER_SOURCE } from "./readyTime";
import { RECORD_WRITER_SOURCE } from "./recordWriter";
import { SYSTEM_READER_SOURCE } from "./systemReader";

/**
 * The freeze recorder's watchdog (docs/freeze-recorder.md), kept apart from
 * the record's shape and the first mate's wake so the app's main entry can
 * arm it before the app's own code loads: this module loads nothing a
 * script of any size comes from.
 */

/**
 * How long before the line the watchdog asks for the call path. Its look comes
 * up to a few milliseconds late on a busy computer, and a stall that ended by
 * then was never asked: INF-21502 found 36 such stalls of 50 to 60 ms among an
 * alpha's newest 500, 34 of them of 50 to 53 ms.
 */
const ASK_EARLY_MS = 5;
/** How long the watchdog waits for a call path after the stall ended before writing the line without one. */
const LATE_NAMES_MS = 1_000;
/** How often the whole computer's memory state is read (./systemReader.ts), besides once as each stall begins. */
const SYSTEM_READING_MS = 5_000;
/**
 * How long a stall lasts with no JavaScript frame read before the main
 * thread's native stack is sampled. The stacks are all taken one and a half to
 * three seconds later, and several of the long waits INF-17252 counted ended
 * within three to four, so a later start would miss them.
 */
const NATIVE_SAMPLE_AFTER_MS = 1_000;
/**
 * How long arming waits for the watchdog to start and connect to the main
 * thread. A physical bound, not a judgment: armed before the app's code
 * loads, a watchdog thread starts in tens of milliseconds, and one that
 * cannot never holds the app's start longer than this.
 */
const ARMING_WAIT_MS = 2_000;

/**
 * Whether this build runs the recorder: an alpha build, and nothing else
 * (the captain's answer on INF-2061, "activate it only in alpha builds"). A
 * run that sets INFINITARY_FREEZE_RECORDER=1 turns it on too, for an
 * end-to-end journey that reads the record of an unpackaged build.
 */
export function isFreezeRecorderEnabled(build: {
  packaged: boolean;
  version: string;
  env: Readonly<Record<string, string | undefined>>;
}): boolean {
  if (settingFrom(build.env, "FREEZE_RECORDER") === "1") return true;
  return build.packaged && isAlphaVersion(build.version);
}

/**
 * The watchdog, run as a worker thread from source so no build step or
 * packaged archive stands between the app and it. It connects an inspector
 * session to the main thread as it starts and says so through `armed`,
 * which the main thread waits on (`armWatchdog`). It watches, and sets no
 * timer, only once the recorder hands it its record (`{ record }`), then
 * reads the main thread's heartbeats, each stamped on the process's monotonic
 * clock. The main thread keeps its newest stamp in memory the two threads
 * share, so the watchdog reads how long the main thread has been silent with
 * no message. The main thread posts a heartbeat only when it ends a silence
 * near the line, carries a changed window state or is its first, with
 * `process.threadCpuUsage()`, the step runs since the heartbeat before it and
 * that heartbeat's readings. The watchdog looks a few milliseconds before a
 * silence would reach the line and asks the main thread once for its call
 * path, then looks again at the line: a silence that ends before it writes
 * nothing and its answer is dropped. The main thread answers
 * where it is running, reading its stack frames and nothing else: a
 * debugger pause, which this used, read every frame's scopes on the main
 * thread and added tens of milliseconds to the stall it named (INF-4535).
 * The incident start goes to the record as the silence reaches the line,
 * never waiting for the answer, and completion adds the
 * processor time when the next heartbeat arrives, and the stall's length as
 * the gap between the two heartbeats' stamps, so nothing the watchdog does
 * after noticing it counts in it. A gap the watchdog did not see reach the
 * line, such as one just past it, is written complete when its ending
 * heartbeat arrives, with the call path asked before the line, if any.
 * Completion
 * also adds the main thread's garbage
 * collections that heartbeat says ran since the one before, and the
 * process's page faults, resident memory, file system reads and voluntary
 * context switches across the stall. Each line notes the newest
 * time the computer slept, seen as its wall clock running on past the
 * monotonic one, which stops in sleep, and the newest reading of the whole
 * computer's memory pressure and swap, read every few seconds and again
 * as each stall begins. A stall that goes on for seconds with no JavaScript
 * frame read is a wait or a call outside JavaScript, so on macOS a thread of
 * its own then samples the main thread's native stack (./nativeSample.ts), and
 * the watchdog puts it on the stall's own line whichever of the two ends
 * first. As a stall begins it also has a thread of its own read how long the
 * main thread is ready to run with no processor (./readyTime.ts), which the
 * completion takes from the memory they share. None of these, nor writing the
 * record (./recordWriter.ts) or reading the system (./systemReader.ts), is
 * the watchdog's work: whatever holds the
 * main thread, such as a stuck disk, can hold those too, and a held watchdog
 * asks for nothing. A watchdog look that came the line or more past its due
 * time means the whole process or computer paused, such as for sleep, and the
 * main thread's silence until then is no freeze. Node ends the threads it
 * started along with it, so whoever ends it first closes the ready thread's
 * gate (./koffiGate.ts): the recorder before `terminate()`, which runs none of
 * this code, and its own "exit" listener when it fails.
 */
export const WATCHDOG_SOURCE = String.raw`
const { parentPort, Worker, workerData } = require("node:worker_threads");
const inspector = require("node:inspector");
const os = require("node:os");
const { randomUUID } = require("node:crypto");
const { askEarlyMs, lateMs, systemMs, nativeAfterMs, readyEveryMs, samplerSource, writerSource, readerSource,
  readySource, armed } = workerData;
${READY_OF_SOURCE}
${KOFFI_GATE_SOURCE}

// Milliseconds on the process's monotonic clock, which every thread reads
// alike and which stops while the computer sleeps. The main thread stamps
// each heartbeat on it as a bigint of nanoseconds.
const msOf = (ns) => Number(ns / 1000n) / 1000;
const monoNow = () => msOf(process.hrtime.bigint());

function sayArmed(state) {
  Atomics.store(armed, 0, state);
  Atomics.notify(armed, 0);
}

let enabled = false;
const session = new inspector.Session();
try {
  session.connectToMainThread();
  enabled = true;
  sayArmed(1);
} catch {
  sayArmed(2);
}

// The call path, innermost first, read on the main thread where it is
// running when V8 next lets the inspector in. Node's getCallSites asks V8
// for the stack's frames alone: it reads no scope, formats no error and
// leaves the app's own stack settings untouched, so it names a stall held
// inside the app's own error formatting too. It reads the innermost 200
// frames, the most it gives, and leaves out this script's own. It stamps the
// read on the monotonic clock the heartbeats carry, so the watchdog tells a
// path read inside the stall from one read after the heartbeat that ended it,
// in whichever order the answer and that heartbeat reach it.
function readCallPath() {
  const sites = process.getBuiltinModule("node:util").getCallSites(200);
  const own = sites.find((site) => site.functionName === "readCallPath")?.scriptId;
  const frames = [];
  for (const site of sites) {
    if (site.scriptId === own) continue;
    frames.push({
      name: site.functionName || "(anonymous)",
      file: String(site.scriptName || "").split("/").pop() || "(unknown)",
      line: site.lineNumber,
      column: site.columnNumber ?? site.column,
    });
  }
  return { frames, at: process.hrtime.bigint().toString() };
}
const READ_CALL_PATH = "(" + readCallPath.toString() + ")()\n//# sourceURL=infinitary-freeze-capture";

let record = null;
// The threads that write the records (./recordWriter.ts) and read the system
// (./systemReader.ts), started with the record. Whatever can hold a thread,
// such as a file call, starting a program or building a large file's text, is
// theirs and never this one's: a stall that comes and goes while this thread
// is held gets no call path.
let writer = null;
let reader = null;
// The thread that reads whether a stalled main thread is ready to run
// (./readyTime.ts), and the memory it answers in.
let readySampler = null;
const readySlots = new BigInt64Array(new SharedArrayBuffer(8 * 3));
const readySupported = process.platform === "darwin" || process.platform === "linux";
// Whether a heartbeat was handled. The main thread posts one only when it
// ends a silence near the line, carries a changed window state, or is the
// first; it keeps the newest one's stamp, speed probe and fastest probe in
// the memory the two threads share (BEAT_SLOT).
let beatHeard = false;
let fastestProbe = null;
let windowState = null;
// The minute pass's step running and the steps whose work is unsettled, as
// the main thread last said (./passSteps.ts).
let stepMark = null;
let tickAt = monoNow();
let tickWall = Date.now();
// The newest time the computer slept: the wall clock ran on while the
// monotonic one, which stops while the computer sleeps, did not.
let lastSleep = null;
let stall = null;
let capturing = null;
// The silence whose call path was asked for before it reached the line, by the
// heartbeat it follows. It is a stall only once it reaches the line.
let early = null;
// The native samples asked for and the lines of the stalls long enough for
// one, by the heartbeat the stall followed. A sample and its stall's end reach
// this thread in either order, so each waits here for the other.
const SAMPLES_KEPT = 20;
const samples = new Map();
// The whole computer's memory state, newest first read (./systemMemory.ts).
let systemMemory = null;
// The core process's scheduling priority, nice and (on macOS) QoS band.
let processScheduling = null;
// When the watchdog last ran, a look or a message, and when its next look was
// due.
let lookAt = monoNow();
let dueAt = lookAt;
// When the watchdog last found it had itself gone the line without running:
// the main thread's silence before then is the whole process pausing.
let pausedAt = 0;

const cpuOf = (usage) => usage.user + usage.system;

// Where the main thread keeps its newest heartbeat's readings in the memory
// the threads share (./freezeRecorder.ts). The last slot is the watchdog's to
// write: the newest heartbeat whose silence has a call path read, which needs
// no native sample.
const BEAT_SLOT = { at: 0, probeNs: 1, fastestNs: 2, pathRead: 3 };
const beatSlot = (slot) => Atomics.load(record.beatClock, slot);

// The newest heartbeat's stamp, read from the memory the main thread writes
// it to, so a heartbeat it posted no message for counts.
const heard = () => beatSlot(BEAT_SLOT.at);

// The wall time of a stamp, for labels only.
const wallAt = (stamp) => new Date(Date.now() - (monoNow() - stamp)).toISOString();

// A watchdog that went the line without running was paused with the whole
// process or computer, such as for sleep, so the main thread's silence until
// now is no freeze. A stall already noticed goes on.
// Only time past its due look counts: it sleeps up to the line on purpose
// between looks, and a look a millisecond late would otherwise read as a
// pause and restart the silence it measures.
function look(now) {
  const away = now - Math.max(lookAt, dueAt);
  lookAt = now;
  if (record !== null && !stall && away >= record.thresholdMs) {
    pausedAt = now;
    forgetEarly();
  }
}

// The steps a step mark says were running or unsettled, if any.
function stepOf(mark) {
  if (!mark || (!mark.running && !mark.unsettled.length)) return undefined;
  const step = {};
  if (mark.running) step.running = mark.running;
  if (mark.triggers && mark.triggers.length) step.triggers = [...mark.triggers];
  if (mark.unsettled.length) step.unsettled = [...mark.unsettled];
  return step;
}

// The readings of the heartbeat before this one, as the main thread took them.
function readingsBefore(target, before) {
  target.cpuBefore = before.cpu;
  target.probeBefore = Math.round(before.probeNs);
  if (typeof before.taskWrites === "number") target.taskWritesBefore = before.taskWrites;
  target.memoryBefore = before.memory;
}

function readLoadAvg() {
  if (process.platform !== "darwin" && process.platform !== "linux") return undefined;
  const avg = os.loadavg();
  if (!Array.isArray(avg) || avg.length !== 3) return undefined;
  return [
    Math.round(avg[0] * 100) / 100,
    Math.round(avg[1] * 100) / 100,
    Math.round(avg[2] * 100) / 100,
  ];
}

// What the main thread's heartbeats said about the windows and its speed
// just before a stall, and the speed in the heartbeat that ended it.
function noteContext(line, target) {
  noteSample(line, samples.get(target.beat));
  if (target.window) line.window = target.window;
  if (target.step) line.step = { ...target.step };
  if (target.ran && target.ran.length) {
    if (!line.step) line.step = {};
    line.step.ran = target.ran;
  }
  if (lastSleep) line.sleep = { ...lastSleep };
  if (systemMemory) line.system = { ...systemMemory };
  const scheduling = {};
  if (target.loadAvg) scheduling.loadAvg = target.loadAvg;
  if (processScheduling) {
    if (processScheduling.priority !== undefined) scheduling.priority = processScheduling.priority;
    if (processScheduling.nice !== undefined) scheduling.nice = processScheduling.nice;
    if (processScheduling.qos !== undefined) scheduling.qos = processScheduling.qos;
  }
  if (target.cpuShare !== undefined) scheduling.cpuShare = target.cpuShare;
  if (Object.keys(scheduling).length > 0) line.scheduling = scheduling;
  if (target.taskWrites !== undefined) line.taskWrites = target.taskWrites;
  if (target.gc) line.gc = { ...target.gc };
  if (target.ready) line.ready = target.ready;
  if (target.memoryBefore && target.memoryAfter) {
    line.paging = {
      majorFaults: Math.max(0, target.memoryAfter.major - target.memoryBefore.major),
      minorFaults: Math.max(0, target.memoryAfter.minor - target.memoryBefore.minor),
      rssBeforeBytes: target.memoryBefore.rss,
      rssAfterBytes: target.memoryAfter.rss,
    };
    line.waits = {
      fileReads: Math.max(0, target.memoryAfter.fsRead - target.memoryBefore.fsRead),
      voluntarySwitches: Math.max(0, target.memoryAfter.voluntary - target.memoryBefore.voluntary),
    };
  }
  if (target.probeBefore !== undefined && fastestProbe !== null) {
    line.speed = { beforeNs: target.probeBefore, fastestNs: fastestProbe };
    if (target.probeAfter !== undefined) line.speed.afterNs = target.probeAfter;
  }
}

// The steps that ran in a stall, added up by name, most time first.
const tenths = (ms) => Math.round(ms * 10) / 10;
function ranOf(runs) {
  const byName = new Map();
  for (const run of runs) {
    const sum = byName.get(run.name) || { name: run.name, runs: 0, ms: 0, cpuMs: 0, triggers: [] };
    sum.runs += 1;
    sum.ms += run.selfMs;
    sum.cpuMs += run.cpuSelfMs;
    if (run.triggers) {
      for (const trigger of run.triggers) {
        if (!sum.triggers.includes(trigger)) sum.triggers.push(trigger);
      }
    }
    byName.set(run.name, sum);
  }
  return [...byName.values()]
    .map((sum) => {
      const entry = { name: sum.name, runs: sum.runs, ms: tenths(sum.ms), cpuMs: tenths(sum.cpuMs) };
      if (sum.triggers.length) entry.triggers = sum.triggers;
      return entry;
    })
    .sort((a, b) => b.ms - a.ms);
}

// Hands the record's thread a stall's newest line, and what to tell the main
// thread once it is written, if anything.
function persist(line, say) {
  writer.postMessage({ line, say });
}

function write(done) {
  if (done.written) return;
  done.written = true;
  clearTimeout(done.timer);
  if (capturing === done) capturing = null;
  const wallMsExact = Math.max(0, done.endedAt - done.startedAt);
  const cpuMsExact = Math.max(0, (cpuOf(done.cpuAfter) - cpuOf(done.cpuBefore)) / 1000);
  const wallMs = Math.round(wallMsExact);
  const cpuMs = Math.round(cpuMsExact);
  done.cpuShare = wallMsExact > 0 ? Math.round((Math.min(cpuMsExact, wallMsExact) / wallMsExact) * 1000) / 1000 : 0;
  const late = done.readAt !== undefined && done.readAt >= done.endedAt;
  const uncertain = cpuMs * 2 < wallMs ? "waited" : late ? "late" : undefined;
  const line = { incidentId: done.incidentId, status: "completed", at: done.at,
    completedAt: done.completedAt, wallMs, cpuMs, frames: done.frames || [] };
  if (record.build) line.build = record.build;
  if (done.captureRequestedAt !== undefined) line.captureRequestedAt = new Date(done.captureRequestedAt).toISOString();
  if (done.capturedAt !== undefined) line.capturedAt = new Date(done.capturedAt).toISOString();
  if (uncertain) line.uncertain = uncertain;
  noteContext(line, done);
  if (done.endedAt - msOf(done.beat) >= nativeAfterMs) sampleOf(done.beat).line = line;
  persist(line, line);
}

function persistStarted(target) {
  const line = { incidentId: target.incidentId, status: "started", at: target.at };
  if (record.build) line.build = record.build;
  if (target.captureRequestedAt !== undefined) line.captureRequestedAt = new Date(target.captureRequestedAt).toISOString();
  if (target.capturedAt !== undefined) line.capturedAt = new Date(target.capturedAt).toISOString();
  noteContext(line, target);
  persist(line);
}

// Asks for the call path and leaves the start's line to the caller, after the
// request: a stall just past the line can end within milliseconds.
function capture(target) {
  if (capturing || !enabled) return;
  capturing = target;
  target.captureRequestedAt = Date.now();
  session.post("Runtime.evaluate", { expression: READ_CALL_PATH, returnByValue: true, silent: true }, (error, answer) => {
    // An answer after the line was written without names is not this one's.
    if (capturing !== target) return;
    capturing = null;
    const read = !error && answer && !answer.exceptionDetails && answer.result ? answer.result.value : undefined;
    if (!read || !Array.isArray(read.frames) || typeof read.at !== "string") {
      if (target.endedAt !== undefined) write(target);
      return;
    }
    target.capturedAt = Date.now();
    target.frames = read.frames;
    target.readAt = msOf(BigInt(read.at));
    if (read.frames.length) Atomics.store(record.beatClock, BEAT_SLOT.pathRead, target.beat);
    if (target.endedAt !== undefined) write(target);
    else if (target === stall) persistStarted(target);
  });
}

// The stall of the silence after a heartbeat, with what was asked early for it.
function stallAfter(beat) {
  if (!early || early.beat !== beat) return { beat };
  const asked = early;
  early = null;
  return asked;
}

// The silence asked about ended before the line, so an answer still on its way
// names nothing and holds up no other question.
function forgetEarly() {
  if (early && capturing === early) capturing = null;
  early = null;
}

// How long a silence lasts before it is asked about.
const askMs = () => Math.max(1, record.thresholdMs - askEarlyMs);

// Asks a few milliseconds before the line, so a stall that ends just past it
// was asked while it stood, even where this thread looks late.
function askEarly(beat) {
  if (!early || early.beat !== beat) {
    forgetEarly();
    early = { beat };
  }
  if (early.captureRequestedAt === undefined) capture(early);
}

function sampleOf(beat) {
  let sample = samples.get(beat);
  if (!sample) {
    sample = {};
    samples.set(beat, sample);
    if (samples.size > SAMPLES_KEPT) samples.delete(samples.keys().next().value);
  }
  return sample;
}

function noteSample(line, sample) {
  if (!sample || sample.requestedAt === undefined) return;
  line.nativeRequestedAt = new Date(sample.requestedAt).toISOString();
  if (sample.native) line.native = sample.native;
}

// Takes what the sampler's thread says of the silence after a heartbeat. The
// sample joins the line the stall has by then: its start, which a process that
// dies stuck leaves behind and an ended stall keeps while it waits for its call
// path, or its completion, which the tally already counted and hears again as
// sampled. A stall this thread has not noticed yet takes it as it is written.
function hearSampler({ beat, requestedAt, native }) {
  const sample = sampleOf(beat);
  sample.requestedAt = requestedAt;
  if (native) sample.native = native;
  const open = [stall, capturing].find((target) => target && target.beat === beat);
  if (open) {
    persistStarted(open);
    return;
  }
  if (!sample.line) return;
  noteSample(sample.line, sample);
  persist(sample.line, native ? { sampled: sample.line } : undefined);
}

// Starts a thread whose facts the record can go without: one that cannot start
// or fails leaves them absent, and the watch goes on.
function startHelper(source, workerData, hear) {
  try {
    const helper = new Worker(source, { eval: true, workerData });
    helper.on("message", hear);
    helper.on("error", () => {});
    helper.unref();
    return helper;
  } catch {
    return null;
  }
}

function hearReader({ systemReading, scheduling }) {
  if (scheduling) processScheduling = scheduling;
  if (!systemReading) return;
  systemMemory = systemReading;
  // The main thread hears each for its memory record.
  parentPort.postMessage({ systemReading });
}

// Takes the record and starts the threads beside this one. A record that
// cannot be written ends the watch: the writer's failure is left unhandled, so
// it ends this thread and the recorder with it.
function takeRecord(given) {
  record = given;
  writer = new Worker(writerSource, { eval: true, workerData: record });
  writer.on("message", (message) => parentPort.postMessage(message));
  const env = record.childEnv || {};
  if (process.platform === "darwin") {
    startHelper(samplerSource, { beatClock: record.beatClock, slots: BEAT_SLOT, afterMs: nativeAfterMs, env },
      hearSampler);
  }
  if (process.platform === "darwin" || process.platform === "linux") {
    reader = startHelper(readerSource, { everyMs: systemMs, env }, hearReader);
  }
  if (readySupported) {
    readySampler = startHelper(readySource, { beatClock: record.beatClock, atSlot: BEAT_SLOT.at, slots: readySlots,
      everyMs: readyEveryMs, koffiPath: record.koffiPath, koffiGate: record.koffiGate }, () => {});
    if (!readySampler) Atomics.store(readySlots, READY_SLOT.failed, 1n);
  }
}

// Ends a stall at the heartbeat that ended it, whose stamp is at.
function end(done, at, message, probe) {
  done.endedAt = at;
  // Read now: the next stall's readings take this one's place.
  done.ready = readyOf(readySlots, done.beat, readySupported);
  done.cpuAfter = message.cpu;
  // The collections the main thread ran since its heartbeat before the stall.
  if (message.gc) done.gc = message.gc;
  done.ran = ranOf(Array.isArray(message.ran) ? message.ran : []);
  done.memoryAfter = message.memory;
  if (typeof message.taskWrites === "number" && done.taskWritesBefore !== undefined) {
    done.taskWrites = Math.max(0, message.taskWrites - done.taskWritesBefore);
  }
  if (probe !== null) done.probeAfter = probe;
  done.completedAt = new Date().toISOString();
  if (done.frames || capturing !== done) write(done);
  else done.timer = setTimeout(() => write(done), lateMs);
}

// Runs when this thread fails, before Node ends the threads it started.
process.on("exit", () => {
  if (record) closeKoffi(record.koffiGate);
});

parentPort.on("message", (message) => {
  const now = monoNow();
  look(now);
  if (message.record) {
    takeRecord(message.record);
    // The watch starts with the record, never at arming: a watchdog armed in
    // a program whose recorder never takes it would otherwise wake that
    // program every line's length for as long as it runs. A sleep before the record
    // is no stall's, so the first look measures from here.
    tickAt = monoNow();
    tickWall = Date.now();
    dueAt = tickAt + askMs();
    setTimeout(watch, askMs());
    return;
  }
  // A step mark or a finished pass is not a heartbeat.
  if (message.steps) {
    stepMark = message.steps;
    return;
  }
  if (message.pass) {
    writer.postMessage({ pass: message.pass });
    return;
  }
  const at = msOf(message.at);
  const probe = typeof message.probeNs === "number" ? Math.round(message.probeNs) : null;
  if (typeof message.fastestNs === "number") fastestProbe = Math.round(message.fastestNs);
  const before = message.before && typeof message.before.at === "bigint" ? message.before : null;
  if (stall && at > stall.startedAt) {
    const done = stall;
    stall = null;
    if (before) readingsBefore(done, before);
    end(done, at, message, probe);
  } else if (record && before && at - Math.max(msOf(before.at), pausedAt) >= record.thresholdMs) {
    // A gap the watchdog did not see reach the line, such as by looking just
    // before it: complete at once, with what stood as it began. It
    // may already have noticed the next stall by then, which goes on: a
    // heartbeat from before a stall never ends it.
    const startedAt = Math.max(msOf(before.at), pausedAt);
    const done = Object.assign(stallAfter(before.at), { incidentId: randomUUID(), at: wallAt(startedAt), startedAt });
    if (windowState) done.window = windowState;
    readingsBefore(done, before);
    const loadAvg = readLoadAvg();
    if (loadAvg) done.loadAvg = loadAvg;
    const step = stepOf(before.step);
    if (step) done.step = step;
    end(done, at, message, probe);
  }
  if (message.window) windowState = message.window;
  beatHeard = true;
});

// Looks the moment the main thread's silence is due its early question and
// again as it would reach the line, so a main thread at rest costs a look about
// every 40 ms rather than one every few milliseconds. It never sleeps longer
// than a silence takes to be due, a stall going on or not, so the silence right
// after a stall is asked about in time too.
function watch() {
  const now = monoNow();
  const wall = Date.now();
  const asleepMs = wall - tickWall - (now - tickAt);
  if (record !== null && asleepMs >= record.thresholdMs) {
    lastSleep = { wokeAt: new Date(wall).toISOString(), sleptMs: Math.round(asleepMs) };
  }
  tickAt = now;
  tickWall = wall;
  look(now);
  let next = askMs();
  if (!stall && beatHeard) {
    const beat = heard();
    const since = Math.max(msOf(beat), pausedAt);
    const silentMs = now - since;
    if (silentMs >= record.thresholdMs) begin(since, beat);
    else if (silentMs >= askMs()) {
      askEarly(beat);
      next = Math.ceil(record.thresholdMs - silentMs);
    } else next = Math.ceil(askMs() - silentMs);
  }
  dueAt = now + next;
  setTimeout(watch, next);
}

function begin(since, beat) {
  stall = Object.assign(stallAfter(beat), { incidentId: randomUUID(), at: wallAt(since), startedAt: since });
  forgetEarly();
  if (windowState) stall.window = windowState;
  // The start notes the newest heartbeat's speed from the shared memory; the
  // heartbeat that ends the stall carries every reading of the one before it,
  // which the completion takes instead.
  stall.probeBefore = Number(beatSlot(BEAT_SLOT.probeNs));
  const fastest = Number(beatSlot(BEAT_SLOT.fastestNs));
  if (fastest > 0) fastestProbe = fastest;
  const loadAvg = readLoadAvg();
  if (loadAvg) stall.loadAvg = loadAvg;
  const step = stepOf(stepMark);
  if (step) stall.step = step;
  // The start's line never waits for the answer: native waits may never
  // answer the request, and the whole process may end before another heartbeat.
  if (stall.captureRequestedAt === undefined) capture(stall);
  if (readySampler) readySampler.postMessage(beat);
  persistStarted(stall);
  if (reader) reader.postMessage("read");
}
`;

/** The watchdog the main entry armed, until a recorder takes it. */
let armed: Worker | undefined;

/**
 * Starts the watchdog. `wait` waits until it has connected to the main
 * thread; otherwise it connects while the main thread goes on.
 */
function startWatchdog(wait: boolean): Worker | undefined {
  const state = new Int32Array(new SharedArrayBuffer(4));
  let worker: Worker;
  try {
    worker = new Worker(WATCHDOG_SOURCE, {
      eval: true,
      workerData: {
        askEarlyMs: ASK_EARLY_MS,
        lateMs: LATE_NAMES_MS,
        systemMs: SYSTEM_READING_MS,
        nativeAfterMs: NATIVE_SAMPLE_AFTER_MS,
        readyEveryMs: READY_SAMPLE_MS,
        samplerSource: NATIVE_SAMPLER_SOURCE,
        writerSource: RECORD_WRITER_SOURCE,
        readerSource: SYSTEM_READER_SOURCE,
        readySource: READY_SAMPLER_SOURCE,
        armed: state,
      },
    });
  } catch {
    return undefined;
  }
  worker.unref();
  // A watchdog that fails before a recorder takes it is not handed over.
  worker.on("error", () => {
    if (armed === worker) armed = undefined;
  });
  if (wait) Atomics.wait(state, 0, 0, ARMING_WAIT_MS);
  return worker;
}

/**
 * Arms the watchdog for the recorder this process will start, before the
 * app's own code loads (src/main/index.ts), so the recorder that takes it
 * names a stall from its first moment. Reading a call path reads no
 * script, so the code loaded after arming costs it nothing. It watches
 * nothing, and wakes for nothing, until the recorder starts. Only a program
 * that starts a core arms one: a run at its entry, and a window as it starts
 * its own core (src/main/freezeArming.ts).
 */
export function armWatchdog(): void {
  armed ??= startWatchdog(true);
}

/**
 * The watchdog for a recorder that starts now: the one armed before the
 * app's code loaded, handed over once, or, where nothing armed one, such as
 * a core run in plain Node, one started here that connects while the
 * recorder already watches.
 */
export function takeWatchdog(): Worker | undefined {
  const worker = armed ?? startWatchdog(false);
  armed = undefined;
  return worker;
}
