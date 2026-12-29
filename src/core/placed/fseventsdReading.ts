import { readFile } from "node:fs/promises";
import { type FseventsdReading, fseventsdReadingSchema } from "@shared/resources";
import { hostEnv } from "../hostEnv";
import { hostPlatform } from "../platform";
import { programOutput } from "../programThread";

export const FSEVENTSD_PATH =
  "/System/Library/Frameworks/CoreServices.framework/Versions/A/Frameworks/FSEvents.framework/Versions/A/Support/fseventsd";
const SAMPLE_PERIOD_MS = 60_000;
const units: Partial<Record<string, number>> = {
  B: 1,
  K: 1024,
  M: 1024 ** 2,
  G: 1024 ** 3,
  T: 1024 ** 4,
} as const;

/** A size as top prints it, such as `4214M`, in bytes. */
export function topBytes(value: string | undefined, unit: string | undefined): number | undefined {
  const result = Math.round(Number(value) * (units[unit ?? ""] ?? Number.NaN));
  return Number.isSafeInteger(result) ? result : undefined;
}

export function fseventsdFromTop(
  output: string,
  pid: number,
): Omit<FseventsdReading, "pid" | "started"> | undefined {
  const rows = [
    ...output.matchAll(
      /^\s*(\d+)\s+fseventsd\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)([BKMGT])[+-]?\s+(\d+(?:\.\d+)?)([BKMGT])[+-]?[\t ]*$/gm,
    ),
  ];
  // top's first interval always reports zero for process CPU.
  const last = rows.length === 2 ? rows[1] : undefined;
  if (!last || rows.some((row) => Number(row[1]) !== pid)) return undefined;
  const footprintBytes = topBytes(last[3], last[4]);
  const compressedBytes = topBytes(last[5], last[6]);
  const cpuPercent = Number(last[2]);
  if (footprintBytes === undefined || compressedBytes === undefined || !Number.isFinite(cpuPercent))
    return undefined;
  return { footprintBytes, compressedBytes, cpuPercent };
}

function readMacTool(file: string, args: string[]): Promise<string> {
  const env = hostEnv({ LC_ALL: "C", TZ: "UTC" });
  return programOutput({ file, args, env, maxBuffer: 32_768 }, 3_500);
}

async function startedAt(pid: number): Promise<number | undefined> {
  const result = await readMacTool("/bin/ps", [
    "-ww",
    "-p",
    String(pid),
    "-o",
    "lstart=,ppid=,uid=,comm=",
  ]);
  const fields = /^(.*?)\s+1\s+0\s+(\S+)$/.exec(result.trim());
  if (fields?.[2] !== FSEVENTSD_PATH) return undefined;
  const ms = Date.parse(`${fields[1]} UTC`);
  return Number.isSafeInteger(ms) && ms > 0 ? ms : undefined;
}

export async function readFseventsd(): Promise<FseventsdReading | undefined> {
  if (hostPlatform() !== "darwin") return undefined;
  try {
    const output = await readMacTool("/usr/bin/pgrep", ["-x", "fseventsd"]);
    if (!/^\d+\s*$/.test(output)) return undefined;
    const pid = Number(output.trim());
    if (!Number.isSafeInteger(pid) || pid <= 1) return undefined;
    const started = await startedAt(pid);
    if (started === undefined) return undefined;
    const reading = fseventsdFromTop(
      await readMacTool("/usr/bin/top", [
        "-l",
        "2",
        "-s",
        "1",
        "-pid",
        String(pid),
        "-stats",
        "pid,command,cpu,mem,cmprs",
      ]),
      pid,
    );
    // A restarted daemon cannot inherit the memory and CPU of the old copy.
    if (reading && started === (await startedAt(pid))) return { pid, started, ...reading };
  } catch {
    // A busy system or a process exiting makes this observation unknown.
  }
  return undefined;
}

let knownDaemon: FseventsdReading | undefined;
let generation = 0;

export function fseventsdGeneration(): number {
  return generation;
}

function noteReading(reading: FseventsdReading | undefined): FseventsdReading | undefined {
  if (reading) {
    if (knownDaemon && (knownDaemon.pid !== reading.pid || knownDaemon.started !== reading.started))
      generation++;
    knownDaemon = reading;
  }
  return reading;
}

export function fseventsdFixture(file: string): () => Promise<FseventsdReading | undefined> {
  return async () => {
    try {
      const result = fseventsdReadingSchema.safeParse(JSON.parse(await readFile(file, "utf8")));
      return result.success ? noteReading(result.data) : undefined;
    } catch {
      return undefined;
    }
  };
}

export function fseventsdSampler(
  read = readFseventsd,
): () => Promise<FseventsdReading | undefined> {
  let due = 0;
  let sample: Promise<FseventsdReading | undefined> | undefined;
  return () => {
    const now = performance.now();
    if (sample === undefined || now >= due) {
      due = now + SAMPLE_PERIOD_MS;
      sample = read().then(noteReading);
    }
    return sample;
  };
}
