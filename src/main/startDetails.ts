import { lstat, open } from "node:fs/promises";
import { join } from "node:path";
import { RUN_AGENT_LOG } from "@core/helper/runAgent";
import type { CommandNotice } from "@shared/commandNotice";
import { STAR_PROJECT } from "@shared/releaseTracking";

/** No log, computer name, or free text from the run note crosses the public handoff. */
export function startDetails(
  start:
    | NonNullable<CommandNotice["start"]>
    | {
        phase: "not-answering";
        step: NonNullable<CommandNotice["start"]>["step"] | undefined;
        restarts: number;
        elapsed: number;
      },
  version: string,
  system: string,
  chip: string,
) {
  // i18n-exempt: the report distinguishes window silence from a timed startup step
  const timing =
    start.phase === "not-answering"
      ? `${start.elapsed} s without a reply`
      : `${start.elapsed} s · ${start.onStep} s on step`;
  // i18n-exempt: diagnostic record for a support report, not window copy
  const facts = `Infinitary ${version}\n${system} (${chip})\n${start.phase}${start.step ? `: ${start.step}` : ""}\n${timing}\nRestarts: ${start.restarts}`;
  const params = new URLSearchParams({
    template: "bug.yml",
    // i18n-exempt: the public issue title uses the same English step identifier as the log
    title: `Infinitary startup: ${start.step ?? start.phase}`,
    "what-happened": facts,
    version,
    system: `${system} (${chip})`,
  });
  return { facts, url: `https://github.com/${STAR_PROJECT}/issues/new?${params}` };
}

/** A run can log for months. Bound the clipboard read even for a single unterminated line. */
export async function runLogTail(dir: string): Promise<string> {
  const path = join(dir, RUN_AGENT_LOG);
  try {
    if (!(await lstat(path)).isFile()) return "";
    const file = await open(path, "r");
    try {
      const { size } = await file.stat();
      const buffer = Buffer.alloc(Math.min(size, 256 * 1024));
      const { bytesRead } = await file.read(buffer, 0, buffer.length, size - buffer.length);
      const text = buffer.toString("utf8", 0, bytesRead).replace(/\r?\n$/, "");
      const lines = text.split(/\r?\n/);
      if (size > buffer.length && lines.length <= 50) lines[0] = `…${lines[0]}`;
      return lines.slice(-50).join("\n");
    } finally {
      await file.close();
    }
  } catch {
    return "";
  }
}
