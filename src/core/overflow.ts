import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  fileSizeWords,
  PASTED_TEXT_NAME,
  safeDisplayName,
  stripControlChars,
} from "@shared/attachments";
import { cutText, cutTextEnd } from "@shared/textCut";
import { removePastRefusals } from "./removePastRefusals";

/**
 * The shared message-length ceiling (captain decision, 2026-09-04, following
 * the 400-char crewmate-report truncation that hid outcomes from Firstmate):
 * every excerpt a crewmate report, supervision wake, or job output feeds
 * into an agent's context caps here. Text within the limit rides whole.
 * Text past it is never just cut - the full text is spilled to a file under
 * the overflow dir and the excerpt carries a pointer, so nothing an agent
 * needs to act correctly is silently dropped.
 */
export const MESSAGE_EXCERPT_LIMIT = 10_000;

const FALLBACK_DIR_NAME = "infinitary-overflow";

let overflowDir: string | undefined;

/**
 * Wires the app-scoped spill directory (services.ts, at boot). Callers
 * before boot - tests, scripts - fall back to the OS temp dir, so
 * capWithOverflow never throws for lack of configuration.
 */
export function initOverflowDir(dir: string): void {
  overflowDir = dir;
}

function dirFor(): string {
  return overflowDir ?? join(tmpdir(), FALLBACK_DIR_NAME);
}

/**
 * Cap `text` at `limit` characters (default MESSAGE_EXCERPT_LIMIT). Text at
 * or under the limit rides unchanged unless `force` requests a file anyway. Anything longer is spilled whole to
 * `<tag>-<id>.txt` under the overflow dir, and the returned excerpt carries
 * a pointer to that file instead of just dropping the remainder.
 *
 * `keep: "head"` (default) keeps the start, as a bare `.slice(0, limit)`
 * did. `keep: "tail"` keeps the end instead - for streamed output such as a
 * job's stdout/stderr, where the final lines (a test summary, an exit
 * message) matter more than the first.
 */
export function capWithOverflow(
  text: string,
  tag: string,
  opts: {
    limit?: number;
    keep?: "head" | "tail";
    force?: boolean;
    onFile?: (path: string) => void;
    /** Name the file by its text, so capping the same text again writes that one file again. */
    byContent?: boolean;
    /** Return the text as long as the capped one would be, writing no file. */
    measure?: boolean;
  } = {},
): string {
  const { limit = MESSAGE_EXCERPT_LIMIT, keep = "head" } = opts;
  if (text.length <= limit && !opts.force) return text;
  const dir = dirFor();
  const id = opts.byContent
    ? createHash("sha256").update(text).digest("hex").slice(0, 32)
    : opts.measure
      ? "00000000"
      : randomUUID().slice(0, 8);
  const file = join(dir, `${tag}-${id}.txt`);
  if (!opts.measure) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, text, { encoding: "utf8", mode: 0o600 });
    opts.onFile?.(file);
  }
  const omitted = Math.max(0, text.length - limit);
  return keep === "tail"
    ? `[truncated ${omitted} earlier characters; full text: ${file}]\n${cutTextEnd(text, limit).trimStart()}`
    : `${cutText(text, limit).trimEnd()}\n[truncated ${omitted} more characters; full text: ${file}]`;
}

/**
 * A stable overflow path for a caller that spills incrementally (a job's
 * live stdout/stderr) instead of once at the end. `id` should be unique per
 * source (a job id) so repeated calls target the same file. `dir` stands in
 * for the app's own folder, for a text kept with its task.
 */
export function overflowFilePath(tag: string, id: string, dir = dirFor()): string {
  return join(dir, `${tag}-${id}.txt`);
}

export function appendOverflow(file: string, chunk: string): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  appendFileSync(file, chunk, { encoding: "utf8", mode: 0o600 });
}

/** What a text the captain pasted or dropped is named by, whose message names it by its sha256 too. */
export const PASTED_TEXT_TAG = "pasted-text";

/** What a long command output's file is named by, before its job's id. */
export const JOB_OUTPUT_TAG = "job-output";

/**
 * Removes the command output that earlier versions wrote to the system's
 * temporary folder on a computer that runs work. No file there says whose
 * task it was, so a purge cannot pick them out, and nothing writes there
 * now (docs/task-retention.md, "Long texts in the overflow folder").
 */
export async function removeEarlierCommandOutput(): Promise<void> {
  const dir = join(tmpdir(), FALLBACK_DIR_NAME);
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  for (const name of names)
    if (name.startsWith(`${JOB_OUTPUT_TAG}-`)) await rm(join(dir, name), { force: true });
}

/**
 * The Settings purge's removal of every file here: each holds words of a
 * task, a message or a command's output, and the purge takes every record
 * that names one (docs/task-retention.md, "Long texts in the overflow
 * folder"). Only the files listed as it starts go, so one written for a
 * message sent while they go stays. Each is tried; the answer is the refusals.
 */
export async function removeOverflowFiles(): Promise<unknown[]> {
  const dir = dirFor();
  const refusals: unknown[] = [];
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") refusals.push(error);
  }
  for (const name of names) refusals.push(...(await removePastRefusals(join(dir, name))));
  return refusals;
}

/**
 * Materialize pasted and dropped text files only at send, including short
 * many-line pastes. A file that came with a name says it ahead of its
 * preview (the name is text, never markup); the preview is its first 2,000
 * characters and the pointer is the managed full copy.
 */
export type MessageFile =
  | {
      kind: "text" | "file";
      name: string;
      path: string;
      bytes: number;
      sha256: string;
      /**
       * It came with no name, pasted into the message box, so `name` is the
       * app's; absent from a file saved before, which a view shows by its name.
       */
      pasted?: true;
    }
  | {
      kind: "reference";
      name: string;
      path: string;
      bytes: number;
      sha256: string;
      /** Display name of the computer where the file stays (e.g. "home" or a paired computer's name). */
      computer: string;
      /** Machine id (`local` or paired device id) of the computer where the file stays. */
      computerId?: string;
    };

/**
 * The line under a cut file's pointer in the first mate's copy only: the
 * first mate has no file reads (docs/architecture.md), and a crewmate it
 * starts from the message gets the whole file through the hand-over.
 * This line is the rule's one home in what the first mate is served; the
 * vocative keeps it harmless when it rides on into a crewmate's brief.
 * Served to a model, so English.
 */
export const CUT_FILE_FIRSTMATE_HINT =
  "[First mate: only the part above reached you. If the ask needs the rest, start a crewmate from this message; it gets the whole file. Do not ask for the text again.]";

/**
 * The line under attached non-text or >5 MB files in the first mate's copy
 * only: the first mate cannot open files, and a crewmate started or steered
 * from the message gets the kept copy through the verified hand-over.
 * Served to a model, so English.
 */
// i18n-exempt: served to a model, never shown to a person
export const ATTACHED_FILE_FIRSTMATE_HINT =
  "[First mate: you cannot open attached files. If the ask needs this file, start or steer a crewmate from this message; it gets the copy. Do not ask for the file again.]";

/**
 * The line under referenced >25 MB files in the first mate's copy only:
 * nothing was copied at send, and a crewmate started or steered from the
 * message gets instructions in its brief to copy the file from its computer.
 * Served to a model, so English.
 */
// i18n-exempt: served to a model, never shown to a person
export const REFERENCED_FILE_FIRSTMATE_HINT =
  "[First mate: you cannot open attached files. If the ask needs a file that stays on its computer, start or steer a crewmate from this message; its brief tells it how to copy the file. Do not ask for the file again.]";

/** A first mate's copy of cut or attached files as a crewmate reads it: without the hint lines. */
export function withoutFirstmateHint(files: string): string {
  return files
    .replaceAll(`\n${CUT_FILE_FIRSTMATE_HINT}`, "")
    .replaceAll(`\n${ATTACHED_FILE_FIRSTMATE_HINT}`, "")
    .replaceAll(`\n${REFERENCED_FILE_FIRSTMATE_HINT}`, "");
}

/**
 * Format kept non-text / >5 MB files and >25 MB referenced files into the message's words:
 * - kept files: `[attached file: name, size]` (never the original's local path)
 * - referenced files: `[attached file: name, size, stays on <computer>: <path>]`
 * The first mate's copy adds the matching served hint line(s).
 */
export function withKeptFiles(
  text: string,
  files: readonly MessageFile[],
  reader: "firstmate" | "crewmate" = "crewmate",
): string {
  const kept = files.filter((file) => file.kind === "file");
  const referenced = files.filter(
    (file): file is Extract<MessageFile, { kind: "reference" }> => file.kind === "reference",
  );
  if (kept.length === 0 && referenced.length === 0) return text;
  // i18n-exempt: served to a model, never shown to a person
  const lines = [
    ...kept.map((file) => `[attached file: ${file.name}, ${fileSizeWords(file.bytes)}]`),
    ...referenced.map(
      (file) =>
        `[attached file: ${file.name}, ${fileSizeWords(file.bytes)}, stays on ${file.computer}: ${stripControlChars(file.path)}]`,
    ),
  ];
  const hints: string[] = [];
  if (reader === "firstmate") {
    if (kept.length > 0) hints.push(ATTACHED_FILE_FIRSTMATE_HINT);
    if (referenced.length > 0) hints.push(REFERENCED_FILE_FIRSTMATE_HINT);
  }
  const block = [...lines, ...hints].join("\n");
  return [text, block].filter(Boolean).join("\n\n");
}

export function withPastedFiles(
  text: string,
  files: readonly { text: string; name?: string }[] = [],
  kept?: MessageFile[],
  reader: "firstmate" | "crewmate" = "crewmate",
): string {
  const preview = 2000;
  return [
    text,
    ...files.map((file) => {
      const name = file.name ? safeDisplayName(file.name) : "";
      const capped = capWithOverflow(file.text, PASTED_TEXT_TAG, {
        limit: preview,
        force: true,
        onFile: (path) =>
          kept?.push({
            kind: "text",
            name: name || PASTED_TEXT_NAME,
            path,
            bytes: Buffer.byteLength(file.text),
            sha256: createHash("sha256").update(file.text).digest("hex"),
            ...(name ? {} : { pasted: true as const }),
          }),
      });
      // A short many-line paste is written to a file too, with nothing cut.
      const spilled =
        reader === "firstmate" && file.text.length > preview
          ? `${capped}\n${CUT_FILE_FIRSTMATE_HINT}`
          : capped;
      return name ? `[attached file: ${name}]\n${spilled}` : spilled;
    }),
  ]
    .filter(Boolean)
    .join("\n\n");
}
