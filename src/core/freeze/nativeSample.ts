/**
 * How the freeze recorder reads the main thread's native stack
 * (docs/freeze-recorder.md, "The native sample"), as source a thread the
 * watchdog starts runs (./watchdog.ts). It loads nothing, as the watchdog does.
 *
 * macOS's own `/usr/bin/sample` reads it: Apple signs that program with the
 * right to read another process's stacks, so it samples this one signed and
 * hardened, with no entitlement of ours. It is a program of its own, so it
 * needs nothing from the thread that is stuck.
 */

/**
 * `readNativeStack(report)`: the main thread's most sampled native call path
 * in a `sample` report, innermost first, or null when it holds none. The
 * report's call graph indents each callee under its caller, with how many of
 * the samples each was seen in, and lists the process's first thread, the
 * main one, first. The path ends where fewer than half the samples agree: a
 * wait holds every sample to its innermost function, while busy work scatters
 * into functions seen once.
 */
// i18n-exempt: code the sampler's thread runs
export const READ_NATIVE_STACK = String.raw`
function readNativeStack(report) {
  const text = report.split("\n");
  const from = text.indexOf("Call graph:") + 1;
  if (from === 0) return null;
  const calls = [];
  for (const line of text.slice(from)) {
    const found = /^([ +!:|]*)(\d+) (.+)$/.exec(line);
    if (!found || (calls.length && found[1].length <= calls[0].depth)) break;
    calls.push({ depth: found[1].length, samples: Number(found[2]), words: found[3] });
  }
  const frames = [];
  let at = 0;
  while (at + 1 < calls.length) {
    const depth = calls[at + 1].depth;
    let most = at + 1;
    for (let next = at + 1; next < calls.length && calls[next].depth > calls[at].depth; next++) {
      if (calls[next].depth === depth && calls[next].samples > calls[most].samples) most = next;
    }
    if (depth <= calls[at].depth || calls[most].samples * 2 < calls[0].samples) break;
    at = most;
    const { samples, words } = calls[at];
    // A named function's offset is from its own start, an unnamed one's from its library's.
    const named = /^(.*?)  \(in (.*?)\)(?:  load address 0x[0-9a-f]+)?(?: \+ (0x[0-9a-f]+|\d+))?/.exec(words);
    const frame = { name: named ? named[1] : words.trim(), library: named ? named[2] : "", samples };
    if (named && named[3]) frame.offset = Number(named[3]);
    frames.push(frame);
  }
  if (!frames.length) return null;
  return { samples: calls[0].samples, frames: frames.reverse().slice(0, 200) };
}
`;

/**
 * `sampleMainThread(stillStalled, done)`: samples this process for a
 * second, a stack every 10 ms, and answers `done` with the main thread's path,
 * or null when it could not be read or the stall ended first. A stack taken
 * after the stall names what ran next, and the report's own time is stamped
 * hundreds of milliseconds before its first stack, so the stall is checked
 * when `sample` says its last stack is taken. Finding the stacks' names comes
 * after that and can take many seconds on a busy computer, so a sampler whose
 * stall has ended is stopped before it, and `done` waits a minute at most. The
 * report comes through a pipe: with no `-file`, `sample` would leave a copy in
 * /tmp.
 */
// i18n-exempt: code the sampler's thread runs
const SAMPLE_MAIN_THREAD = `
function sampleMainThread(stillStalled, done) {
  let said = "";
  let inside = null;
  const child = execFile("/usr/bin/sample", [String(process.pid), "1", "10", "-file", "/dev/stdout"],
    { env, timeout: 60_000, killSignal: "SIGKILL", maxBuffer: 64 * 1024 * 1024 },
    (_error, report) => done(inside ? readNativeStack(String(report || "")) : null));
  child.stderr.on("data", (words) => {
    said += words;
    if (inside !== null || !said.includes("Sampling completed")) return;
    inside = stillStalled();
    if (!inside) child.kill("SIGKILL");
  });
}
`;

/**
 * The sampler's thread. It reads the main thread's newest heartbeat from the
 * memory the threads share and does nothing but wait and sample: work here
 * that can wait on a disk, or on the watchdog, would lose the very stalls that
 * hold those too. It samples each silence once, one at a time, so a run of long
 * stalls on a struggling computer never piles samplers on it, and tells the
 * watchdog when it asks and again with what it read.
 */
// i18n-exempt: code the sampler's thread runs
export const NATIVE_SAMPLER_SOURCE = `
const { parentPort, workerData } = require("node:worker_threads");
const { execFile } = require("node:child_process");
const { beatClock, slots, afterMs, env } = workerData;
${READ_NATIVE_STACK}${SAMPLE_MAIN_THREAD}
let sampled = 0n;

function watch() {
  const beat = Atomics.load(beatClock, slots.at);
  const silentMs = Number(process.hrtime.bigint() - beat) / 1e6;
  if (beat === 0n || beat === sampled || beat === Atomics.load(beatClock, slots.pathRead)) {
    setTimeout(watch, afterMs);
    return;
  }
  if (silentMs < afterMs) {
    setTimeout(watch, Math.ceil(afterMs - silentMs));
    return;
  }
  sampled = beat;
  const requestedAt = Date.now();
  parentPort.postMessage({ beat, requestedAt });
  sampleMainThread(() => Atomics.load(beatClock, slots.at) === beat, (native) => {
    if (native) parentPort.postMessage({ beat, requestedAt, native });
    watch();
  });
}
watch();
`;
