import { homedir } from "node:os";
import * as m from "@shared/i18n/messages.generated";
import { KeptRecord, keptText } from "../keptRecord";

/**
 * Why a try at a direct Mac copy's update did not go through, read from the
 * error's own typed facts and never from its prose (docs/mac-installation.md,
 * "When an update does not go through"):
 * - `unreachable`: the network failed before any of the download arrived;
 * - `stopped`: the network failed after some of it arrived;
 * - `refused`: the release server answered an HTTP error, `status`;
 * - `checksum`: the download did not match its published checksum;
 * - `not-staged`: the downloaded archive could not be prepared to replace
 *   this copy (`MacUpdateNotStaged`);
 * - `no-answer`: the native updater never said whether it could
 *   (`MacUpdateNoAnswer`);
 * - `other`: none of these, so the words stay the general ones and only the
 *   record says what happened.
 */
export type MacUpdateFailureKind =
  | "unreachable"
  | "stopped"
  | "refused"
  | "checksum"
  | "not-staged"
  | "no-answer"
  | "other";

export type MacUpdateFailure = {
  kind: MacUpdateFailureKind;
  /** The error's own code: `net::ERR_CONNECTION_RESET`, `ECONNRESET`, `HTTP_ERROR_503`, `ERR_CHECKSUM_MISMATCH`. */
  code?: string;
  /** The HTTP status the release server answered. */
  status?: number;
};

/**
 * Squirrel, the native updater the driver hands a downloaded archive to,
 * could not stage it: the driver wraps its error in this, keeping its words,
 * since Squirrel's errors carry no code of their own.
 */
export class MacUpdateNotStaged extends Error {}

/**
 * Squirrel gave no answer while staging an archive. Another try in the same
 * run most likely gets none either, so the way on is opening the app again.
 */
export class MacUpdateNoAnswer extends Error {}

/** A Chromium network error as Electron's net module words it, such as `net::ERR_CONNECTION_RESET`. */
const NET_ERROR = /^net::(ERR_[A-Z0-9_]+)/;
/** Node's own codes for a network that failed. */
const NETWORK_CODES = new Set([
  "ECONNABORTED",
  "ECONNREFUSED",
  "ECONNRESET",
  "EAI_AGAIN",
  "EHOSTDOWN",
  "EHOSTUNREACH",
  "ENETDOWN",
  "ENETUNREACH",
  "ENOTFOUND",
  "EPIPE",
  "ETIMEDOUT",
]);
/** A code the updater library or Node names an error with, such as `HTTP_ERROR_503`. */
const ERROR_CODE = /^[A-Z][A-Z0-9_]{1,63}$/;

/** What a failed try's error says of itself; `received` is whether any of the download arrived. */
export function macUpdateFailure(error: unknown, received: boolean): MacUpdateFailure {
  if (!(error instanceof Error)) return { kind: "other" };
  const net = NET_ERROR.exec(error.message)?.[1];
  const own = (error as { code?: unknown }).code;
  const code = net
    ? `net::${net}`
    : typeof own === "string" && ERROR_CODE.test(own)
      ? own
      : undefined;
  const coded = code ? { code } : {};
  if (error instanceof MacUpdateNotStaged) return { kind: "not-staged", ...coded };
  if (error instanceof MacUpdateNoAnswer) return { kind: "no-answer", ...coded };
  if (code === "ERR_CHECKSUM_MISMATCH") return { kind: "checksum", ...coded };
  const status = (error as { statusCode?: unknown }).statusCode;
  if (typeof status === "number" && Number.isInteger(status) && status >= 400 && status <= 599)
    return { kind: "refused", status, ...coded };
  if (net || (code && NETWORK_CODES.has(code)))
    return { kind: received ? "stopped" : "unreachable", ...coded };
  return { kind: "other", ...coded };
}

/**
 * The words a failed try says, on this copy's Version row and, through the
 * report a followed version sends, on its home's row and card: the same
 * words an AppImage's own download says for the same failure, and
 * `otherwise` for one whose error says nothing typed.
 */
export function macUpdateFailureWords(failure: MacUpdateFailure, otherwise: string): string {
  switch (failure.kind) {
    case "unreachable":
      return m.updateDownloadUnreachable();
    case "stopped":
      return m.updateDownloadStopped();
    case "refused":
      return m.updateDownloadRefused({ status: String(failure.status) });
    case "checksum":
      return m.updateDownloadChecksum();
    case "not-staged":
      return m.updateMacNotStaged();
    case "no-answer":
      return m.updateMacNoAnswer();
    case "other":
      return otherwise;
  }
}

/** The newest lines the record keeps. */
export const UPDATE_FAILURE_RECORD_MAX = 200;
/** The most characters of an error's own words one line keeps. */
export const UPDATE_FAILURE_CHARS = 1000;

/**
 * One failed try in the local record (`logs/update-failures.jsonl` in the
 * app's data folder; docs/mac-installation.md, "When an update does not go
 * through"), never sent anywhere. What a line holds is closed: when, both
 * versions, which update, where it failed, the typed facts above and the
 * error's own words, cleaned (`cleanUpdateError`).
 */
export type UpdateFailureLine = {
  at: string;
  /** This copy's own version. */
  from: string;
  /** The version the try was for. */
  version: string;
  /** `own`: this copy's own update; `followed`: the version of the computer it controls (docs/view.md, "Following the home's version"). */
  update: "own" | "followed";
  /** Reading that version's own manifest, downloading it, or preparing it to replace this copy. */
  step: "read" | "download" | "install";
  kind: MacUpdateFailureKind;
  code?: string;
  status?: number;
  error: string;
};

/** A loopback address with whatever follows it, such as the updater's own server for Squirrel, whose path is its key. */
const LOOPBACK_URL =
  /\b[a-z][a-z0-9+.-]*:\/\/(?:[^\s/@]*@)?(?:127(?:\.\d{1,3}){3}|localhost|\[::1\])(?::\d+)?[^\s"'<>]*/gi;
/** The sign-in an address may carry before its host. */
const ADDRESS_SIGN_IN = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi;
/** An address's query, where a download's signed address keeps its signature. */
const ADDRESS_QUERY = /\b(https?:\/\/[^\s?#"'<>]+)\?[^\s"'<>]*/gi;

/**
 * An error's own words made fit to keep: the updater's loopback server's
 * address, any address's sign-in and query, and this person's home folder
 * left out, then redacted, one line and capped as every kept record's words
 * are (`keptText`).
 */
export function cleanUpdateError(text: string, home = homedir()): string {
  let out = text
    // i18n-exempt: a placeholder in a local log line, in English like the error it stands in
    .replace(LOOPBACK_URL, "[loopback address]")
    .replace(ADDRESS_SIGN_IN, "$1")
    .replace(ADDRESS_QUERY, "$1?[query]");
  if (home.length > 1) out = out.split(home).join("~");
  return keptText(out, UPDATE_FAILURE_CHARS);
}

/** The record file's one writer in this process (`KeptRecord`). */
export class UpdateFailureRecord extends KeptRecord<UpdateFailureLine> {
  constructor(path: string, max = UPDATE_FAILURE_RECORD_MAX) {
    super(path, max);
  }
}

const writers = new Map<string, UpdateFailureRecord>();

/** The one writer for `path` in this process, so two checkers on one data folder never interleave. */
export function updateFailureRecordAt(path: string): UpdateFailureRecord {
  let writer = writers.get(path);
  if (!writer) {
    writer = new UpdateFailureRecord(path);
    writers.set(path, writer);
  }
  return writer;
}
