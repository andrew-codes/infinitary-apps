/**
 * How the freeze recorder reads the whole computer's memory state
 * (./systemMemory.ts) and the core process's scheduling priority, as source a
 * thread the watchdog starts runs (./watchdog.ts). It loads nothing, as the
 * watchdog does.
 *
 * On macOS each reading starts a short `sysctl` and `ps`, and starting a
 * program holds the thread that starts it until the system has loaded it,
 * which can take seconds when the disk or the processor is short. So neither
 * is the watchdog's work, nor the record writer's (INF-17299).
 *
 * It reads as it starts, every `everyMs` and at each message, one reading of
 * each kind at a time, and answers `{ systemReading }` and `{ scheduling }`.
 */
// i18n-exempt: code the reader's thread runs
export const SYSTEM_READER_SOURCE = String.raw`
const { parentPort, workerData } = require("node:worker_threads");
const fs = require("node:fs");
const { execFile } = require("node:child_process");
const { everyMs, env } = workerData;

const SIZE_UNIT = { K: 1024, M: 1024 * 1024, G: 1024 * 1024 * 1024 };
const PRESSURE_LEVEL = { 1: "normal", 2: "warn", 4: "critical" };

function readMacMemory() {
  return new Promise((resolve) => {
    execFile("/usr/sbin/sysctl", ["kern.memorystatus_vm_pressure_level", "kern.memorystatus_level",
      "vm.swapusage", "vm.compressor_bytes_used"], { env, timeout: 2000 }, (_error, stdout) => {
      // sysctl exits non-zero when one name is unknown, and still prints the others.
      const values = {};
      for (const text of String(stdout || "").split("\n")) {
        const at = text.indexOf(":");
        if (at > 0) values[text.slice(0, at).trim()] = text.slice(at + 1).trim();
      }
      const reading = {};
      const pressure = PRESSURE_LEVEL[values["kern.memorystatus_vm_pressure_level"]];
      if (pressure) reading.pressure = pressure;
      const available = Number.parseInt(values["kern.memorystatus_level"], 10);
      if (Number.isFinite(available) && available >= 0) reading.availablePercent = available;
      const swap = /total = ([\d.]+)([KMG])\s+used = ([\d.]+)([KMG])/.exec(values["vm.swapusage"] || "");
      if (swap) {
        reading.swapUsedBytes = Math.round(Number(swap[3]) * SIZE_UNIT[swap[4]]);
        reading.swapTotalBytes = Math.round(Number(swap[1]) * SIZE_UNIT[swap[2]]);
      }
      const compressed = Number.parseInt(values["vm.compressor_bytes_used"], 10);
      if (Number.isFinite(compressed) && compressed >= 0) reading.compressedBytes = compressed;
      resolve(reading);
    });
  });
}

async function readLinuxMemory() {
  const reading = {};
  try {
    const info = await fs.promises.readFile("/proc/meminfo", "utf8");
    const bytes = (name) => {
      const found = new RegExp("^" + name + ":\\s+(\\d+) kB", "m").exec(info);
      return found ? Number(found[1]) * 1024 : undefined;
    };
    const total = bytes("MemTotal");
    const available = bytes("MemAvailable");
    if (total && available !== undefined) reading.availablePercent = Math.round((available / total) * 100);
    const swapTotal = bytes("SwapTotal");
    const swapFree = bytes("SwapFree");
    if (swapTotal !== undefined && swapFree !== undefined) {
      reading.swapUsedBytes = Math.max(0, swapTotal - swapFree);
      reading.swapTotalBytes = swapTotal;
    }
  } catch {}
  try {
    const pressure = await fs.promises.readFile("/proc/pressure/memory", "utf8");
    const some = /^some avg10=([\d.]+)/m.exec(pressure);
    const full = /^full avg10=([\d.]+)/m.exec(pressure);
    if (some && full) reading.pressureStall = { someAvg10: Number(some[1]), fullAvg10: Number(full[1]) };
  } catch {}
  return reading;
}

// Mach base priority thresholds from XNU (osfmk/kern/sched_prim.h).
function macQosOfPriority(priority) {
  if (priority >= 47) return "user-interactive";
  if (priority >= 37) return "user-initiated";
  if (priority >= 31) return "default";
  if (priority >= 20) return "utility";
  if (priority >= 4) return "background";
  return "maintenance";
}

function readMacScheduling() {
  return new Promise((resolve) => {
    execFile("/bin/ps", ["-o", "pri=,nice=", "-p", String(process.pid)], { env, timeout: 2000 }, (_error, stdout) => {
      const parts = String(stdout || "").trim().split(/\s+/);
      const reading = {};
      const priority = Number.parseInt(parts[0], 10);
      if (Number.isFinite(priority)) {
        reading.priority = priority;
        reading.qos = macQosOfPriority(priority);
      }
      const nice = Number.parseInt(parts[1], 10);
      if (Number.isFinite(nice)) reading.nice = nice;
      resolve(reading);
    });
  });
}

async function readLinuxScheduling() {
  const reading = {};
  try {
    const stat = await fs.promises.readFile("/proc/self/stat", "utf8");
    const close = stat.lastIndexOf(")");
    if (close >= 0) {
      // After ") ", field 3 is state (index 0); priority is field 18 (index 15), nice is field 19 (index 16).
      const fields = stat.slice(close + 2).trim().split(/\s+/);
      const priority = Number.parseInt(fields[15], 10);
      if (Number.isFinite(priority)) reading.priority = priority;
      const nice = Number.parseInt(fields[16], 10);
      if (Number.isFinite(nice)) reading.nice = nice;
    }
  } catch {}
  return reading;
}

// One reading of a kind at a time; a field the system did not answer is absent.
let memoryReading = false;
function readMemory() {
  if (memoryReading) return;
  memoryReading = true;
  const read = process.platform === "darwin" ? readMacMemory() : readLinuxMemory();
  const readAt = new Date().toISOString();
  read.then((reading) => {
    memoryReading = false;
    if (Object.keys(reading).length > 0) parentPort.postMessage({ systemReading: { readAt, ...reading } });
  }, () => { memoryReading = false; });
}

let schedulingReading = false;
function readScheduling() {
  if (schedulingReading) return;
  schedulingReading = true;
  const read = process.platform === "darwin" ? readMacScheduling() : readLinuxScheduling();
  read.then((scheduling) => {
    schedulingReading = false;
    if (Object.keys(scheduling).length > 0) parentPort.postMessage({ scheduling });
  }, () => { schedulingReading = false; });
}

function read() {
  readMemory();
  readScheduling();
}
read();
setInterval(read, everyMs);
parentPort.on("message", read);
`;
