import { execFile } from "node:child_process";
import { escapeHtml } from "@shared/cardBodyMarkup";
import { formatDateTime } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { hostEnv } from "./hostEnv";
import { OOMD_KILL_MESSAGE } from "./placed/crewMemory";
import { hostPlatform } from "./platform";
import type { NotedRun } from "./runNote";

/**
 * Whether Linux stopped a past run of the app for memory (#759). Nothing in
 * the stopped process can say so: systemd-oomd kills it outright, and at a
 * memory limit systemd ends the app's group with the same signal as any other
 * stop. The person's own journal keeps both, so the next start and
 * `infinitary status` ask it.
 *
 * The journal names the units it stopped, so the noted run's units find its
 * lines. Its process number would not: systemd-oomd often stops the unit that
 * launched the app, which holds the window's helpers and ends the app with them.
 */
export type MemoryStop = {
  /** `pressure`: systemd-oomd stopped the app. `limit`: the kernel's own killer ended a program in the app's group, and systemd the rest. */
  by: "pressure" | "limit";
  at: number;
};

/** systemd's message id for "Failed with result", whose `UNIT_RESULT` names the result. */
const UNIT_FAILED_MESSAGE = "d9b373ed55a64feb8242e02dbe79a49c";

/** systemd's message id for "A process of this unit has been killed by the OOM killer". */
const KERNEL_KILL_MESSAGE = "fe6faa94e7774663a0da52717891d8ef";

/** What `journalctl --output=json` lines say stopped `run`, or undefined when memory did not. */
export function memoryStopIn(journal: string, run: NotedRun): MemoryStop | undefined {
  let found: MemoryStop | undefined;
  const killedAt = new Map<string, number>();
  for (const line of journal.split("\n")) {
    if (!line.trim()) continue;
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line) as Record<string, unknown>;
    } catch {
      // A line cut off at the buffer's end says nothing.
      continue;
    }
    // journald can write a line over half a second after systemd sent it, while the app notes its
    // own quit within 10 ms, so only the sent time says which came first.
    const sent = entry._SOURCE_REALTIME_TIMESTAMP ?? entry.__REALTIME_TIMESTAMP;
    const at = Math.floor(Number(sent) / 1000);
    const unit = entry.USER_UNIT;
    if (typeof unit !== "string" || !run.units.includes(unit)) continue;
    // A terminal tab that started the app can be stopped long after the app quit.
    const during = at >= run.startedAt && at <= (run.endedAt ?? Infinity);
    // systemd also gives a scope systemd-oomd stopped the result oom-kill, a line later.
    if (during && entry.MESSAGE_ID === OOMD_KILL_MESSAGE) return { by: "pressure", at };
    if (during && entry.MESSAGE_ID === KERNEL_KILL_MESSAGE && !killedAt.has(unit))
      killedAt.set(unit, at);
    if (entry.MESSAGE_ID === UNIT_FAILED_MESSAGE && entry.UNIT_RESULT === "oom-kill") {
      // After the kernel's kill systemd asks the rest of the group to stop, so the app can quit in
      // order before the group fails: the kill's own time says whether it came during the run.
      const stoppedAt = killedAt.get(unit) ?? (during ? at : undefined);
      if (stoppedAt !== undefined) found ??= { by: "limit", at: stoppedAt };
    }
  }
  return found;
}

/** Asks the person's journal why `run` ended; undefined off Linux and where the journal cannot be read. */
export function readMemoryStop(run: NotedRun): Promise<MemoryStop | undefined> {
  if (hostPlatform() !== "linux" || run.units.length === 0) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    execFile(
      "journalctl",
      [
        "--user",
        "--quiet",
        "--output=json",
        `--since=@${Math.floor(run.startedAt / 1000)}`,
        `MESSAGE_ID=${OOMD_KILL_MESSAGE}`,
        `MESSAGE_ID=${KERNEL_KILL_MESSAGE}`,
        `MESSAGE_ID=${UNIT_FAILED_MESSAGE}`,
      ],
      { env: hostEnv(), timeout: 10_000, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
      (_error, stdout) => resolve(memoryStopIn(stdout ?? "", run)),
    );
  });
}

/** Which part of Linux stopped the app, where and when, as the note and `infinitary status` say it. */
export function memoryStopWords(by: MemoryStop["by"], computer: string, time: string): string {
  return by === "pressure"
    ? m.cardMemoryStopPressure({ computer, time })
    : m.cardMemoryStopLimit({ computer, time });
}

/**
 * Puts up one note when memory is why the run before this one ended. Its id is
 * that run's, so the same stop never goes up twice.
 */
export async function tellMemoryStop(deps: {
  previous: Promise<NotedRun | undefined>;
  computer: () => string;
  addNote: (id: string, title: string, body: string) => void;
  read?: (run: NotedRun) => Promise<MemoryStop | undefined>;
}): Promise<void> {
  const previous = await deps.previous;
  if (!previous) return;
  const stop = await (deps.read ?? readMemoryStop)(previous);
  if (!stop) return;
  const why = memoryStopWords(
    stop.by,
    deps.computer(),
    formatDateTime(stop.at, { dateStyle: "medium", timeStyle: "short" }),
  );
  deps.addNote(
    `card-memory-stop-${previous.startedAt}`,
    m.cardMemoryStopTitle(),
    `<p>${escapeHtml(why)}</p><p>${escapeHtml(m.cardMemoryStopNext())}</p>`,
  );
}
