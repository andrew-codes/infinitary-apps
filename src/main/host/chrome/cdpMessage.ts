/**
 * One message of Chrome's, put back together from the pieces its pipe hands
 * over, with the bodies a page sends left out as they arrive
 * (docs/task-browser.md, "Installed browser engines"). Chrome puts a request's
 * whole body, twice over, in every event that tells of the request, and a
 * WebSocket message's in its own. No command keeps them out of every event, and
 * nothing here reads them: decoding one held the main thread the longer the
 * larger it was, and one past the longest text Node can hold could not be read.
 * So a body is passed over byte by byte, and neither kept nor decoded.
 */

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const COMMA = 0x2c;
const COLON = 0x3a;
const OPEN_OBJECT = 0x7b;
const CLOSE_OBJECT = 0x7d;
const OPEN_ARRAY = 0x5b;
const CLOSE_ARRAY = 0x5d;

/** Where an event's bodies are: a field of `params.request` or `params.response`. */
const BODIES: Readonly<Record<string, readonly string[]>> = {
  request: ["postData", "postDataEntries"],
  response: ["payloadData"],
};
/** How deep those fields are: the message, its `params`, then the request or response. */
const BODY_DEPTH = 3;
/** What stands in a body's place, so the message stays JSON. */
const LEFT_OUT = Buffer.from("null");
/** Longer than any field name read here; the rest of a longer text is no name. */
const NAME_MOST = 32;
/**
 * Bytes of a text read one by one before the next quote is searched for
 * natively. The search is over twenty times faster along a long run and up to
 * twenty times slower between close quotes, so this holds for a body of either kind.
 */
const SEARCH_AFTER = 64;

export class CdpMessage {
  private kept: Buffer[] = [];
  private depth = 0;
  /** The field being read at each depth, from 1; none inside an array. */
  private readonly fields: string[] = [];
  private inText = false;
  private escaped = false;
  /** The last text read, up to `NAME_MOST`: before a colon, a field's name. */
  private name = "";
  private leavingOut = false;
  /** A command's answer, which holds no body, is kept as it comes. */
  private answer = false;

  /** The message's next piece, which may start and end anywhere, inside a character too. */
  add(piece: Buffer): void {
    if (this.answer) {
      this.kept.push(piece);
      return;
    }
    let from = 0;
    let at = 0;
    while (at < piece.length) {
      if (this.inText) {
        const end = this.textEnd(piece, at);
        if (this.depth <= BODY_DEPTH && this.name.length < NAME_MOST) {
          this.name += piece.toString("latin1", at, Math.min(end, at + NAME_MOST));
        }
        if (end < piece.length) this.inText = false;
        at = end + 1;
        continue;
      }
      const byte = piece[at];
      if (byte === QUOTE) {
        this.inText = true;
        this.name = "";
      } else if (byte === COLON) {
        this.fields[this.depth] = this.name;
        if (this.depth === 1 && this.name === "id") {
          this.answer = true;
          break;
        }
        if (this.atBody()) {
          this.kept.push(piece.subarray(from, at + 1), LEFT_OUT);
          this.leavingOut = true;
        }
      } else if (byte === OPEN_OBJECT || byte === OPEN_ARRAY) {
        this.depth += 1;
        this.fields[this.depth] = "";
      } else if (byte === COMMA || byte === CLOSE_OBJECT || byte === CLOSE_ARRAY) {
        if (this.leavingOut && this.depth === BODY_DEPTH) {
          this.leavingOut = false;
          from = at;
        }
        if (byte !== COMMA) this.depth -= 1;
      }
      at += 1;
    }
    if (!this.leavingOut) this.kept.push(piece.subarray(from));
  }

  /** The whole message, its bodies `null`; the next piece starts another. */
  take(): Buffer {
    const whole = Buffer.concat(this.kept);
    this.kept = [];
    this.depth = 0;
    this.inText = false;
    this.escaped = false;
    this.leavingOut = false;
    this.answer = false;
    return whole;
  }

  private atBody(): boolean {
    return (
      this.depth === BODY_DEPTH &&
      this.fields[1] === "params" &&
      (BODIES[this.fields[2] ?? ""]?.includes(this.name) ?? false)
    );
  }

  /** Where the text being read closes in this piece, or the piece's end when it goes on. */
  private textEnd(piece: Buffer, start: number): number {
    let escaped = this.escaped;
    let plain = 0;
    let at = start;
    for (; at < piece.length; at += 1) {
      const byte = piece[at];
      if (escaped) {
        escaped = false;
        plain = 0;
      } else if (byte === BACKSLASH) {
        escaped = true;
        plain = 0;
      } else if (byte === QUOTE) {
        break;
      } else {
        plain += 1;
        if (plain < SEARCH_AFTER) continue;
        const quote = piece.indexOf(QUOTE, at + 1);
        const next = quote === -1 ? piece.length : quote;
        // The byte the search started from is plain, so this count ends there.
        let slashes = 0;
        while (piece[next - 1 - slashes] === BACKSLASH) slashes += 1;
        escaped = slashes % 2 === 1;
        plain = 0;
        at = next - 1;
      }
    }
    this.escaped = escaped;
    return at;
  }
}
