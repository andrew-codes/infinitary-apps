import type { LoadStopCause } from "@shared/load";

// i18n-exempt: served to crewmates in a refused claim and written to the journal, never shown in the window
export const STOP_WORDS: Record<LoadStopCause, string> = {
  "disk-full": "the disk has no space left",
  "not-writable": "the app cannot write its load folder",
  unreadable: "the saved holds file cannot be read",
  other: "saving them failed",
};

/**
 * A save of the holds that did not land. Only this stops the line; any other
 * error in a pass is logged and the next pass goes on (#1536).
 */
export class LoadStoreFailure extends Error {
  constructor(
    readonly stopCause: LoadStopCause,
    options: { cause: unknown },
  ) {
    super(refusalOf(stopCause), options);
  }
}

export function refusalOf(cause: LoadStopCause): string {
  return `The computer's load holds could not be kept: ${STOP_WORDS[cause]}; nothing started.`;
}

export function stopCauseOf(error: unknown): LoadStopCause {
  switch ((error as NodeJS.ErrnoException | undefined)?.code) {
    case "ENOSPC":
    case "EDQUOT":
      return "disk-full";
    case "EACCES":
    case "EPERM":
    case "EROFS":
      return "not-writable";
    default:
      return "other";
  }
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
