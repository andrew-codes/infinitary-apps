import { RESOURCE_READ_TIMEOUT_MS } from "@shared/resourceReadTimeout";
import { hostEnv } from "../hostEnv";
import { hostPlatform } from "../platform";
import { programOutput } from "../programThread";
import { topBytes } from "./fseventsdReading";

/** How many programs one reading names. */
const LARGEST_PROGRAMS = 10;

/**
 * One program by the name macOS lists, cut at 16 characters, never its
 * command line or path. `footprintBytes` counts compressed and swapped
 * memory, which resident size leaves out, to the three or four digits top prints.
 */
export type ProgramMemory = { name: string; footprintBytes: number; task?: string };

/** The rows of `top -l 1 -stats pid,mem,command`, largest first as top sorted them. */
export function programsFromTop(output: string): (ProgramMemory & { pid: number })[] {
  return [...output.matchAll(/^\s*(\d+)\s+(\d+(?:\.\d+)?)([BKMGT])[+-]?\s+(\S.*?)\s*$/gm)].flatMap(
    ([, pid, size, unit, name]) => {
      const footprintBytes = topBytes(size, unit);
      return name && footprintBytes !== undefined
        ? [{ pid: Number(pid), name, footprintBytes }]
        : [];
    },
  );
}

/**
 * The programs holding the most memory on this Mac, each with the task
 * `owners` gives its process number; null elsewhere or when they did not
 * read. top alone reads the footprint of programs other users run. It is
 * asked as memory runs out, when a program may take seconds to start, so
 * owners that are late or fail leave the tasks out and keep the sizes.
 */
export async function readLargestPrograms(
  owners: () => Promise<ReadonlyMap<number, string>>,
): Promise<ProgramMemory[] | null> {
  if (hostPlatform() !== "darwin") return null;
  let late: NodeJS.Timeout | undefined;
  const none: ReadonlyMap<number, string> = new Map();
  const tasks = Promise.race([
    owners().catch(() => none),
    new Promise<typeof none>((resolve) => {
      late = setTimeout(() => resolve(none), RESOURCE_READ_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(late));
  try {
    const listed = await programOutput(
      {
        file: "/usr/bin/top",
        args: ["-l", "1", "-o", "mem", "-n", String(LARGEST_PROGRAMS), "-stats", "pid,mem,command"],
        env: hostEnv({ LC_ALL: "C" }),
        maxBuffer: 1024 * 1024,
      },
      RESOURCE_READ_TIMEOUT_MS,
    );
    const programs = programsFromTop(listed);
    if (programs.length === 0) return null;
    const byPid = await tasks;
    return programs.map(({ pid, ...program }) => {
      const task = byPid.get(pid);
      return task ? { ...program, task } : program;
    });
  } catch {
    return null;
  }
}
