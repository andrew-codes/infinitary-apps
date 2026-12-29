import { RECORD_FILE_SOURCE } from "./recordFile";

/**
 * How the freeze recorder keeps its record of stalls and its record of minute
 * passes (docs/freeze-recorder.md), as source a thread the watchdog starts
 * runs (./watchdog.ts). It loads nothing, as the watchdog does.
 *
 * It is the only thread that reads or writes either, because a disk can hold a
 * write for seconds: on the watchdog's own thread, that left the stalls that
 * came meanwhile with no call path (INF-17299).
 *
 * It first marks the unfinished stalls of earlier runs interrupted and hands
 * each over, then says `{ recovered: true }`. After that it hears
 * `{ line, say }`, a stall's newest line and what to tell the main thread of
 * it, if anything, and `{ pass }`, a finished minute pass. It says a line's
 * words only once the line is written, so nothing counts a completed stall
 * that the next start still finds unfinished.
 */
// i18n-exempt: code the record's thread runs
export const RECORD_WRITER_SOURCE = String.raw`
const { parentPort, receiveMessageOnPort, workerData } = require("node:worker_threads");
const fs = require("node:fs");
const { path, maxLines, passPath, passMaxLines, build } = workerData;
${RECORD_FILE_SOURCE}

let lines = [];
// Each kept line's incident identity, or null for a legacy line, so a rewrite
// finds an incident's line without parsing every kept one.
let ids = [];

function keep(line) {
  const index = line.incidentId ? ids.lastIndexOf(line.incidentId) : -1;
  if (index < 0) {
    lines.push(JSON.stringify(line));
    ids.push(line.incidentId || null);
  } else lines[index] = JSON.stringify(line);
  if (lines.length > maxLines) {
    lines = lines.slice(-maxLines);
    ids = ids.slice(-maxLines);
  }
}

// A crash keeps either an incident's start or its final facts, never half a
// JSON line.
function save() {
  try {
    replaceRecord(path, lines);
  } catch {}
}

function recover() {
  try {
    lines = fs.readFileSync(path, "utf8").split("\n").filter(Boolean);
  } catch {}
  const kept = lines.map((text) => {
    try { return JSON.parse(text); } catch { return null; }
  });
  ids = kept.map((line) => (line && typeof line.incidentId === "string" ? line.incidentId : null));
  // A previous process never reported recovery. The observation is now,
  // not an invented stall end, duration, CPU reading or call path.
  const interrupted = kept
    .filter((line) => line && line.status === "started" && typeof line.incidentId === "string")
    .map((line) => ({ ...line, status: "interrupted", interruptedAt: new Date().toISOString() }));
  if (interrupted.length) {
    interrupted.forEach(keep);
    save();
  }
  for (const line of interrupted) parentPort.postMessage(line);
  parentPort.postMessage({ recovered: true });
}

// The pass record is written without holding this thread, in turn, so a
// stall's line never waits for the disk to take a pass or a trim.
let appendPass = null;
let passWriting = Promise.resolve();
function writePass(pass) {
  const line = { at: pass.at, steps: pass.steps };
  if (pass.tallied && pass.tallied.length) line.tallied = pass.tallied;
  if (build) line.build = build;
  appendPass ??= appendingTo(passPath, passMaxLines);
  passWriting = passWriting.then(() => appendPass(JSON.stringify(line)));
}

recover();
parentPort.on("message", (first) => {
  // Lines that came while a write was held share the next one, so a slow disk
  // is asked for one rewrite of the record, not one for each.
  let changed = false;
  const says = [];
  for (let next = first; next; next = receiveMessageOnPort(parentPort)?.message) {
    if (next.pass) {
      if (passPath) writePass(next.pass);
      continue;
    }
    keep(next.line);
    changed = true;
    if (next.say) says.push(next.say);
  }
  if (changed) save();
  for (const say of says) parentPort.postMessage(say);
});
`;
