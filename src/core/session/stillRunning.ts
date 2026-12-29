import type { ToolOutput } from "./tools";

/**
 * How long the first mate's turn waits on one app command. Past it the
 * command goes on by itself and its answer arrives as a message
 * (`../orchestrator/commandWaits.ts`).
 */
export const COMMAND_WAIT_MS = 2 * 60_000;

/** The record an answer carries when its command has not answered yet. */
export const STILL_RUNNING_DETAILS = { stillRunning: true } as const;

export function isStillRunning(output: ToolOutput): boolean {
  return output.details?.stillRunning === true;
}
