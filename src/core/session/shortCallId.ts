import { createHash } from "node:crypto";

/**
 * A tool call's id where only its identity matters: the organization's audit
 * stream, whose schema caps it at 256 characters, and the lines and live rows
 * a window reads. A gateway may sign hundreds of kilobytes into an id
 * (`CUSTOM_CALL_ID_MAX`), which would travel with every line of a
 * conversation. A longer id becomes its first 128 characters, a colon and the
 * SHA-256 of the whole id, so two records of one call still share one id. A
 * server is always sent its own id whole.
 */
export function shortCallId(callId: string): string {
  if (callId.length <= 256) return callId;
  return `${callId.slice(0, 128)}:${createHash("sha256").update(callId).digest("hex")}`;
}
