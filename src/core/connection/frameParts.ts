import { CONNECTION_MAX_FRAME_BYTES } from "@shared/connection";
import { speaksSince } from "@shared/contractFeatures";
import { contractChange, listsChange } from "./contractChanges";

/** The older named addition, included by every view on major 15 or later. */
export const FRAME_PARTS = "frame-parts";
export function readsFrameParts(version: string, changes?: readonly string[]): boolean {
  return speaksSince(version, "15.0.0") || (changes?.includes(FRAME_PARTS) ?? false);
}

/** `call-between-parts.md`. */
const CALL_BETWEEN_PARTS = contractChange("call-between-parts");
export function readsCallBetweenParts(version: string, changes?: readonly string[]): boolean {
  return readsFrameParts(version, changes) && listsChange(changes, CALL_BETWEEN_PARTS);
}

/**
 * The line feed that starts a call's frame, so a device tells it from a part
 * while a frame's parts are arriving. No part starts with one: JSON as the
 * home writes it holds none, and the outbox never cuts a part before one. A
 * JSON reader skips it, so the frame is read as it stands.
 */
export const BETWEEN_PARTS = Buffer.from("\n", "utf8");

/** The message that opens a frame sent in parts: the frame's length in UTF-8 bytes. */
export function partsHeader(bytes: number): Buffer {
  return Buffer.from(JSON.stringify({ t: "parts", bytes }), "utf8");
}

/** No header is longer than this, so a longer message is never read as one. */
const HEADER_BYTES = 64;

function headerBytes(message: Buffer): number | undefined {
  if (message.length > HEADER_BYTES) return undefined;
  try {
    const said = JSON.parse(message.toString("utf8")) as { t?: unknown; bytes?: unknown };
    if (said?.t !== "parts") return undefined;
    const { bytes } = said;
    if (typeof bytes !== "number" || !Number.isInteger(bytes) || bytes < 1)
      throw new Error("A frame's parts named no length.");
    if (bytes > CONNECTION_MAX_FRAME_BYTES)
      throw new Error(`A frame of ${bytes} bytes is longer than any frame the connection takes.`);
    return bytes;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

/**
 * What one connection reads from the home, joined back into frames: a whole
 * frame comes back as it came, and the parts after a `parts` header come
 * back once, joined, when the last has arrived. Only a whole frame marked
 * `BETWEEN_PARTS` comes between a frame's parts, and it comes back at once,
 * so one reader per connection is enough.
 */
export class FramePartsReader {
  private owed = 0;
  private have = 0;
  private parts: Buffer[] = [];
  joined = 0;

  /**
   * One text message as it arrived: the frame it is or completes, one that
   * came between another's parts included, or undefined while a frame's
   * parts are still arriving. Throws on a header that names no length or too
   * long a one, and on parts that run past the length their header named.
   */
  read(raw: Buffer | string): string | undefined {
    const message = typeof raw === "string" ? Buffer.from(raw, "utf8") : raw;
    if (this.owed === 0) {
      const bytes = headerBytes(message);
      if (bytes === undefined) return message.toString("utf8");
      this.owed = bytes;
      return undefined;
    }
    if (message[0] === BETWEEN_PARTS[0]) return message.toString("utf8");
    this.parts.push(message);
    this.have += message.length;
    if (this.have < this.owed) return undefined;
    const over = this.have > this.owed;
    const frame = Buffer.concat(this.parts).toString("utf8");
    this.owed = 0;
    this.have = 0;
    this.parts = [];
    if (over) throw new Error("A frame's parts ran past the length their header named.");
    this.joined++;
    return frame;
  }
}
