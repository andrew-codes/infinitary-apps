import type { CommandNotice } from "@shared/commandNotice";
import type { RunMarker } from "./runCommand";

/** A door already open says nothing about how long this window has been trying to connect. */
export function startReading(
  run: RunMarker,
  now: number,
  wait: number,
  unanswered: number,
  restarts: number,
): CommandNotice["start"] {
  const progress = run.progress;
  if (!progress) return undefined;
  const elapsed = Math.max(0, now - Date.parse(run.startedAt));
  const sinceMark = Math.max(0, now - Date.parse(progress.since));
  // A window reopened days later has not spent days waiting for its first reply.
  const stepMs =
    progress.step === "connected" ? Math.min(sinceMark, Math.max(0, unanswered)) : sinceMark;
  const phase =
    progress.step === "connected"
      ? stepMs >= wait
        ? "unreachable"
        : "connecting"
      : stepMs >= wait
        ? "stalled"
        : elapsed >= 180_000
          ? "long"
          : "moving";
  return {
    step: progress.step,
    elapsed: Math.floor((progress.step === "connected" ? Math.max(0, unanswered) : elapsed) / 1000),
    onStep: Math.floor(stepMs / 1000),
    phase,
    restarts,
  };
}
