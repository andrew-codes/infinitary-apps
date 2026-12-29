import { createHash } from "node:crypto";
import type { Parts } from "../turnParts";
import { boardText } from "./boardText";
import { contractChange } from "./contractChanges";

/**
 * Held answers (`held-answers.md`; docs/connection.md, "A read the view already holds"):
 * a view's link keeps each read's newest answer and names its digest when it asks
 * that read again, and the home answers `held` with no value when the answer it
 * would send that view has the same digest, so an unchanged read crosses in a few
 * bytes over a slow link.
 */
export const HELD_ANSWERS = contractChange("held-answers");

/**
 * The digest of an answer's value as it rides in a result frame: the unpadded
 * base64url SHA-256 of `JSON.stringify(value)`. Both sides digest that same
 * text, which a JSON parse and write gives back unchanged, so the view's digest
 * of what it heard is the home's of what it sent.
 */
export function answerDigest(valueText: string): string {
  return createHash("sha256").update(valueText).digest("base64url");
}

/** `unconfirmed`: the change is made, but the disk did not confirm its save (`SaveUnconfirmed`). */
export type Outcome =
  | { ok: true; value: unknown; unconfirmed?: boolean }
  | { ok: false; error: string };

/** How many of a list's items are written between two rests. */
const JSON_BATCH = 50;

const plain = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  Object.getPrototypeOf(value) === Object.prototype &&
  !("toJSON" in value);

/**
 * `JSON.stringify(value)` in pieces, resting between them: a piece per field
 * of the answer, and per batch of a field that is a long list. Joined, they
 * are that text exactly, which both sides digest; none is what JSON writes
 * nothing for. A field's name and an object it holds are never parted, so a
 * mark `carriesTerminalStep` looks for lies whole in one piece.
 */
export function* jsonPieces(value: unknown): Parts<string[]> {
  if (!plain(value)) {
    const text = JSON.stringify(value) as string | undefined;
    return text === undefined ? [] : [text];
  }
  const pieces: string[] = [];
  let lead = "{";
  for (const [field, held] of Object.entries(value)) {
    const name = `${lead}${JSON.stringify(field)}:`;
    if (Array.isArray(held) && held.length > JSON_BATCH) {
      for (let at = 0; at < held.length; at += JSON_BATCH) {
        const items = JSON.stringify(held.slice(at, at + JSON_BATCH)).slice(1, -1);
        pieces.push(`${at === 0 ? `${name}[` : ","}${items}`);
        yield;
      }
      pieces.push("]");
    } else {
      const text = JSON.stringify(held) as string | undefined;
      if (text === undefined) continue;
      pieces.push(name + text);
      yield;
    }
    lead = ",";
  }
  pieces.push(lead === "{" ? "{}" : "}");
  return pieces;
}

/**
 * What a read of `channel` answered, as `jsonPieces` gives it. The board is
 * one piece: it is written from the row texts kept between its reads
 * (`boardText`), and pushes fold onto it, so it never rests.
 */
export function* answerPieces(channel: string, value: unknown): Parts<string[]> {
  if (channel !== "inf:tasks:board") return yield* jsonPieces(value);
  const text = boardText(value);
  return text === undefined ? [] : [text];
}

/**
 * The result frame's text the home sends for request `id` that answered with
 * the value written in `pieces` (`answerPieces`), and the length in bytes of
 * the whole answer, which the home's reload weights read whatever crosses. It
 * is the bare `held` frame only when the request named `held`, the answer has
 * a value, and that value's digest is `held`; otherwise it is the whole answer.
 */
export function* resultParts(
  id: string | number,
  pieces: readonly string[],
  held: string | undefined,
  unconfirmed = false,
): Parts<{ text: string; wholeBytes: number }> {
  const said = unconfirmed ? { unconfirmed } : {};
  if (pieces.length === 0) return bareFrame({ t: "result", id, ok: true, ...said });
  // The whole frame is built around the value's text, so an answer is written once.
  const head = `${JSON.stringify({ t: "result", id, ok: true, ...said }).slice(0, -1)},"value":`;
  let wholeBytes = Buffer.byteLength(head) + 1;
  // `answerDigest`, a piece at a time.
  const digest = held === undefined ? undefined : createHash("sha256");
  for (const piece of pieces) {
    wholeBytes += Buffer.byteLength(piece);
    digest?.update(piece);
    yield;
  }
  if (digest && digest.digest("base64url") === held)
    return { text: JSON.stringify({ t: "result", id, ok: true, held: true }), wholeBytes };
  return { text: `${head}${pieces.join("")}}`, wholeBytes };
}

/** The frame that says why request `id` was refused. */
export function refusalText(id: string | number, error: string) {
  return bareFrame({ t: "result", id, ok: false, error });
}

function bareFrame(frame: object): { text: string; wholeBytes: number } {
  const text = JSON.stringify(frame);
  return { text, wholeBytes: Buffer.byteLength(text) };
}

/**
 * An answer shorter than this is never kept: its digest and the held frame
 * together would cross in about as many bytes as the answer itself.
 */
export const HELD_MIN_BYTES = 256;

/** What a link keeps at most: 128 answers and 8 MiB of their text, the newest used kept. */
export const HELD_LIMITS = { count: 128, bytes: 8 * 1024 * 1024 } as const;

/**
 * Reads whose answers are never kept: the board carries the moment it was
 * read (`at`), so its next answer never has the digest of the last. Keeping it
 * had the view write and digest a long record's whole board at each read, and
 * the home digest it again, on the one main thread they share (INF-17207).
 * A hidden secret's value lives in the window only until Esc
 * (docs/private-details.md, "Hidden secrets").
 */
const NEVER_HELD: ReadonlySet<string> = new Set(["inf:tasks:board", "inf:tasks:secret"]);

type Kept = { digest: string; text: string; bytes: number };

/**
 * One read as the link asks it: the digest to name, if it holds an answer,
 * and what to hand back once the home answers.
 */
export type HeldRead = {
  digest: string | undefined;
  /** The value to resolve the read with: the held one on `held`, else the answer, kept. */
  answered(frame: { held?: true; value?: unknown }): unknown;
};

/**
 * The newest answer to each read a link asked, by channel and arguments, with
 * its digest: at most `limits.count` answers and `limits.bytes` of their text,
 * the least recently asked dropped first. A held answer is handed back parsed
 * from its kept text, so each read gets a value of its own, as a whole answer does.
 */
export class HeldAnswers {
  private readonly kept = new Map<string, Kept>();
  private bytes = 0;

  constructor(private readonly limits: { count: number; bytes: number } = HELD_LIMITS) {}

  /** The text of each answer it keeps now. */
  texts(): string[] {
    return [...this.kept.values()].map((entry) => entry.text);
  }

  read(channel: string, args: unknown): HeldRead {
    if (NEVER_HELD.has(channel)) return { digest: undefined, answered: (frame) => frame.value };
    const key = `${channel}\n${JSON.stringify(args) ?? ""}`;
    const held = this.kept.get(key);
    if (held) {
      this.kept.delete(key);
      this.kept.set(key, held);
    }
    return {
      digest: held?.digest,
      answered: (frame) => {
        // The entry named, even if a later answer replaced or dropped it before this one came.
        if (frame.held && held) return JSON.parse(held.text);
        this.keep(key, frame.value);
        return frame.value;
      },
    };
  }

  private keep(key: string, value: unknown): void {
    const text = JSON.stringify(value) as string | undefined;
    this.drop(key);
    if (text === undefined) return;
    const bytes = Buffer.byteLength(text);
    if (bytes < HELD_MIN_BYTES || bytes > this.limits.bytes) return;
    this.kept.set(key, { digest: answerDigest(text), text, bytes });
    this.bytes += bytes;
    for (const [oldest, entry] of this.kept) {
      if (this.kept.size <= this.limits.count && this.bytes <= this.limits.bytes) break;
      this.kept.delete(oldest);
      this.bytes -= entry.bytes;
    }
  }

  private drop(key: string): void {
    const held = this.kept.get(key);
    if (!held) return;
    this.kept.delete(key);
    this.bytes -= held.bytes;
  }
}
