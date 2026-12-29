import { execFileSync } from "node:child_process";

export type ProcessRow = { pid: number; ppid: number; pgid: number; command: string };

/** Every process `ps` lists now, each with its parent, its process group and its whole command (`-ww`), never one cut to a terminal's width. */
export function processTable(): ProcessRow[] {
  // A busy computer's list outgrows execFileSync's 1 MiB default, which throws ENOBUFS: a Mac mini
  // running about 2,650 processes printed 1.4 MB (INF-16547).
  const listing = execFileSync("ps", ["-A", "-ww", "-o", "pid=,ppid=,pgid=,command="], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return listing
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => ({
      pid: Number(match[1]),
      ppid: Number(match[2]),
      pgid: Number(match[3]),
      command: match[4] ?? "",
    }));
}
