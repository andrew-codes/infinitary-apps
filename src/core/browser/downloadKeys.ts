import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, open, readFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { KEY_HIDDEN } from "../keyFormats";
import { HELD_DOWNLOADS_DIR } from "../paths";
import { sha256OfFile } from "../tasks/handoverFiles";
import { hidePageKeys, namesKey } from "./keyShapes";
import { hideCodes, labelWords, namesCodes, onlyCodes } from "./recoveryCodes";

/**
 * The keys in a file a signed-in task browser downloads, which its crewmate
 * never reads (docs/task-browser.md, "A key in a download"). The rule of
 * what is a key is the page's own (`hidePageKeys`); this adds how a file
 * labels one: a setting's name, a table's heading, a key block's frame.
 *
 * Only text is read. A PDF, an archive, a picture or an office document
 * holds its words in a form this does not open, so it is a floor, as the
 * page's shapes are.
 */

/** Where a task's browser saves its downloads, in the task's evidence folder. */
export const DOWNLOADS_DIR = "downloads";

/** Files that are nothing but keys, in forms that are not text. */
const KEY_STORES = new Set([".p12", ".pfx", ".jks", ".keystore", ".bks", ".kdbx"]);

/** What a label names: a key, or codes, whose short runs are hidden too. */
const NONE = 0;
const KEY = 1;
const CODES = 2;
type Label = typeof NONE | typeof KEY | typeof CODES;

function strongest(...labels: Label[]): Label {
  return labels.reduce((most, label) => (label > most ? label : most), NONE);
}

/** The label in some words; `client_secret`, `API-KEY` and `secretAccessKey` name a key as their words do. */
function labelIn(text: string): Label {
  if (namesCodes(text)) return CODES;
  return namesKey(labelWords(text)) ? KEY : NONE;
}

/**
 * A setting's name and where its value starts, as `API_KEY=...` or
 * `"api_key": "..."` write one; nothing for other text, an address's
 * `https://` or the `=` that ends a base64 line. A search and slices, never
 * one pattern over the cell: a site chooses the text, and a pattern that
 * backtracks over a long run of spaces would hold the app.
 */
function settingOf(cell: string): { name: string; from: number } | undefined {
  const at = cell.search(/[:=]/);
  if (at < 0) return undefined;
  const name = cell.slice(0, at).replace(/[{}[\]"'\s.-]/g, "");
  if (!/^[A-Za-z_]\w*$/.test(name)) return undefined;
  const value = cell.slice(at + 1);
  if (value.startsWith("//") || /^=?$/.test(value.trim())) return undefined;
  return { name, from: at + 1 };
}

/** In a pair, `"key": "api_token"` or `name: API_TOKEN` says what the `value` after it is. */
const PAIR_NAME = /^(?:key|name)$/i;
const PAIR_VALUE = /^val(?:ue)?$/i;

function hideLabelled(text: string, label: Label): string {
  // Codes first: the words a hidden key reads as are none.
  return hidePageKeys(label === CODES ? hideCodes(text) : text, label !== NONE);
}

/**
 * Long runs a file publishes on purpose, which altering would only break:
 * data written into an address, a package's integrity hash, a public SSH
 * key, and a certificate or public key's block.
 */
const PUBLIC_RUN =
  /data:[\w/+.;=-]+;base64,[A-Za-z0-9+/=]+|\bsha(?:256|384|512)-[A-Za-z0-9+/=]+|\bssh-(?:rsa|ed25519) [A-Za-z0-9+/=]+|-----BEGIN (?![A-Z0-9 ]*PRIVATE)[A-Z0-9 ]+-----(?:(?!-----).)*-----END [A-Z0-9 ]+-----/g;

/** Stands for a public run while its line is judged: a private-use character no key is written in. */
const PLACE = "\uE000";

/** A key block's frame, commented or not; OpenVPN writes its own in small letters, and none of its keys is public. */
const BLOCK_BEGINS = /^-----BEGIN ([A-Za-z0-9 -]+)-----$/;
const BLOCK_ENDS = /-----END [A-Za-z0-9 -]+-----/;
const PRIVATE_BLOCK = /PRIVATE|OPENVPN/i;
const BLOCK_HEADER = /^\s*[A-Za-z][A-Za-z-]*: /;

/** The kind of block a line's end opens. Only the last frame is tried: a line may hold thousands. */
function blockBegun(text: string): "private" | "public" | undefined {
  const frame = BLOCK_BEGINS.exec(
    text.slice(Math.max(0, text.lastIndexOf("-----BEGIN "))).trimEnd(),
  );
  if (!frame) return undefined;
  return PRIVATE_BLOCK.test(frame[1] ?? "") ? "private" : "public";
}

/** Whether a line is a public block's own: one base64 run or nothing, commented or not. The marks go first, since a run may hold them too. */
function publicLine(text: string): boolean {
  return /^[A-Za-z0-9+/=]*$/.test(text.replace(/^[\s#>|*+/;-]*/, "").trimEnd());
}

/** How a line's part ends: with its line, at a place between words, or inside a run too long to be a key. */
export type PartEnd = "line" | "between" | "in-run";

/** One text file's lines, in order, each read with its keys hidden. `name` is the file's own, its first label. */
export class FileKeys {
  private header: string[] | undefined;
  /** What the last two lines that hold words name: how far a label standing alone reaches. */
  private recent: Label[];
  /** Whether codes were named: from there on, a line of nothing but codes is hidden. */
  private codes: boolean;
  private block: "private" | "public" | undefined;
  /** A labelled list still open, over cells and lines: `"tokens": [`. */
  private list: { label: Label; depth: number } | undefined;
  /** What a pair's name says, until its value: other fields may stand between them. */
  private pair: Label = NONE;
  /** Inside a line read in parts: what its last part leaves to the next. */
  private part: { quoted: boolean; cell: Label; before: Label; named: Label } | undefined;
  private run: "hidden" | "public" | undefined;

  constructor(name = "") {
    const label = labelIn(name);
    this.recent = [label];
    this.codes = label === CODES;
  }

  line(text: string, end: PartEnd = "line"): string {
    if (this.block) {
      const inside = this.inBlock(text);
      if (inside !== undefined) return inside;
    }
    if (!this.part) this.block ??= blockBegun(text);

    // The rest of a run cut in two reads as its first part did.
    const over = this.run ? (/^[A-Za-z0-9+/=_%.~-]*/.exec(text)?.[0].length ?? 0) : 0;
    const led = this.run === "public" ? text.slice(0, over) : "";
    if (over < text.length || end !== "in-run") this.run = undefined;
    else return led;

    const runs: string[] = [];
    const masked = text.slice(over).replace(PUBLIC_RUN, (run) => {
      runs.push(run);
      return PLACE;
    });
    const read = this.words(masked, end);
    if (end === "in-run") {
      if (masked.endsWith(PLACE)) this.run = "public";
      else if (read.endsWith(KEY_HIDDEN)) this.run = "hidden";
    }
    return led + (runs.length === 0 ? read : read.replaceAll(PLACE, () => runs.shift() ?? PLACE));
  }

  /** A line of a key block, or nothing for one to read as any other line. */
  private inBlock(text: string): string | undefined {
    const ends = BLOCK_ENDS.exec(text);
    const hidden = (key: string): string =>
      /[A-Za-z0-9]/.test(key) ? key.replace(/\S(?:.*\S)?/, KEY_HIDDEN) : key;
    if (this.block === "private") {
      if (!ends) return hidden(text);
      this.block = undefined;
      return hidden(text.slice(0, ends.index)) + text.slice(ends.index);
    }
    if (ends || publicLine(text)) {
      if (ends) this.block = undefined;
      return ends && !publicLine(text.slice(0, ends.index)) ? undefined : text;
    }
    // A block that never closes must not leave the rest of the file unread.
    if (!BLOCK_HEADER.test(text)) this.block = undefined;
    return undefined;
  }

  private words(text: string, end: PartEnd): string {
    const continued = this.part !== undefined;
    const whole = !continued && end === "line";
    if (whole && !text.trim()) return text;
    const parts = this.cellsOf(text, whole);
    const cells = parts.filter((_, at) => at % 2 === 0);
    if (whole && this.codes && onlyCodes(text)) {
      this.header ??= cells;
      return hideCodes(text);
    }
    const alone = whole && cells.filter((cell) => cell.trim()).length <= 1;
    const heads = cells.length > 1 && this.header?.length === cells.length ? this.header : [];
    const lines = strongest(...this.recent);
    let before = this.part?.before ?? NONE;
    let named = this.part?.named ?? NONE;
    let open = this.part?.cell ?? NONE;
    let kept = false;
    const read = cells.map((cell, at) => {
      const goesOn = at === 0 && continued;
      if (!cell.trim()) {
        if (!goesOn) open = NONE;
        return cell;
      }
      const setting = goesOn ? undefined : settingOf(cell);
      const own = strongest(labelIn(cell), goesOn ? open : NONE);
      const listed = this.list?.label ?? NONE;
      let near: Label = NONE;
      if (!setting) near = strongest(listed, alone ? lines : before);
      else if (PAIR_VALUE.test(setting.name)) {
        near = strongest(listed, this.pair, alone ? lines : before);
        this.pair = NONE;
      } else if (listed === CODES) near = CODES;
      const label = strongest(own, near, labelIn(heads[at] ?? ""));
      this.follow(cell, label);
      const shown = setting
        ? hidePageKeys(cell.slice(0, setting.from)) + hideLabelled(cell.slice(setting.from), label)
        : hideLabelled(cell, label);
      // A list under one label stays under it for as long as its lines are keys.
      kept = alone && !setting && own === NONE && shown !== cell;
      const says =
        setting && PAIR_NAME.test(setting.name) ? labelIn(cell.slice(setting.from)) : own;
      if (setting && PAIR_NAME.test(setting.name)) this.pair = says;
      // `KEYS=a,b,c`: the label goes on past each cell that was nothing but a key.
      const wholly = !setting && /^[\s"'[\](){}]*$/.test(shown.replaceAll(KEY_HIDDEN, ""));
      before = says === NONE && wholly ? near : says;
      named = strongest(named, says);
      open = label;
      return shown;
    });
    if (named === CODES) this.codes = true;
    if (end === "line") {
      this.header ??= whole ? cells : [];
      if (!kept) this.recent = [...this.recent.slice(-1), named];
      this.part = undefined;
    } else this.part = { quoted: this.part?.quoted ?? false, cell: open, before, named };
    return parts.map((part, at) => (at % 2 === 0 ? (read[at / 2] ?? "") : part)).join("");
  }

  /** Follows a labelled list from the `[` that opens it to the one that closes it. */
  private follow(cell: string, label: Label): void {
    const depth = cell.split("[").length - cell.split("]").length;
    if (this.list) {
      this.list.depth += depth;
      if (this.list.depth <= 0) this.list = undefined;
    } else if (label !== NONE && depth > 0 && /[:=]\s*\[/.test(cell)) this.list = { label, depth };
  }

  /** A line's cells and the separators between them, in turn. A separator inside quotes is the cell's own. */
  private cellsOf(text: string, whole: boolean): string[] {
    const parts: string[] = [];
    let quoted = this.part?.quoted ?? false;
    // On a whole line a quote with no partner, as in 5", is only a mark.
    const quotes = !whole || (text.replace(/\\./g, "").split('"').length - 1) % 2 === 0;
    let from = 0;
    for (let at = 0; at < text.length; at += 1) {
      const char = text[at];
      if (char === "\\") at += 1;
      else if (char === '"' && quotes) quoted = !quoted;
      else if (!quoted && (char === "," || char === ";" || char === "\t")) {
        parts.push(text.slice(from, at), char);
        from = at + 1;
      }
    }
    parts.push(text.slice(from));
    if (this.part) this.part.quoted = quoted;
    else if (!whole) this.part = { quoted, cell: NONE, before: NONE, named: NONE };
    return parts;
  }
}

type Encoding = "utf8" | "utf16le" | "utf16be";

/** A file's text encoding, or nothing when its first bytes say it is not text. */
async function encodingOf(path: string): Promise<Encoding | undefined> {
  const handle = await open(path, "r");
  try {
    const head = Buffer.alloc(5);
    await handle.read(head, 0, head.length, 0);
    if (head.toString("latin1") === "%PDF-") return undefined;
    if (head[0] === 0xff && head[1] === 0xfe) return "utf16le";
    return head[0] === 0xfe && head[1] === 0xff ? "utf16be" : "utf8";
  } finally {
    await handle.close();
  }
}

/** Node decodes no big-endian UTF-16, so each pair of bytes is turned round first. */
async function* textOf(path: string, encoding: Encoding): AsyncGenerator<string> {
  if (encoding !== "utf16be") {
    yield* createReadStream(path, encoding) as AsyncIterable<string>;
    return;
  }
  let odd = Buffer.alloc(0);
  for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>) {
    const bytes = Buffer.concat([odd, chunk]);
    const even = bytes.length - (bytes.length % 2);
    odd = bytes.subarray(even);
    yield bytes.subarray(0, even).swap16().toString("utf16le");
  }
}

/** A line longer than this is read in parts: a site chooses the file, and one line of any length must not hold the app. */
const LINE_PART = 65_536;

/**
 * Where to cut a line's first part, and how it ends there: before the last
 * character that no key, address or escape runs through, so neither a key
 * nor data in an address is cut in two. With none in the whole part, one
 * run fills it, longer than any key.
 */
function cutOf(text: string): [at: number, end: PartEnd] {
  for (let at = LINE_PART; at > 0; at -= 1) {
    if (!/[\s"'<>,{}()&|]/.test(text[at] ?? "") || text[at - 1] === "\\") continue;
    if (text[at] === "," && text.slice(Math.max(0, at - 7), at) === ";base64") continue;
    return [at, "between"];
  }
  return [LINE_PART, "in-run"];
}

/** A line, or a part of a long one, with how it ends and the line ending it had. Undefined when a NUL near the file's start says it is not text. */
async function* linesOf(
  path: string,
  encoding: Encoding,
): AsyncGenerator<{ text: string; end: PartEnd; ending: string } | undefined> {
  let rest = "";
  let first = true;
  for await (const chunk of textOf(path, encoding)) {
    // Only there: one further on must not hand over a key already found.
    if (first && chunk.includes("\0")) {
      yield undefined;
      return;
    }
    first = false;
    const lines = (rest + chunk).split("\n");
    for (const [index, line] of lines.entries()) {
      rest = line;
      while (rest.length > LINE_PART) {
        const [at, end] = cutOf(rest);
        yield { text: rest.slice(0, at), end, ending: "" };
        rest = rest.slice(at);
      }
      if (index === lines.length - 1) break;
      const ending = rest.endsWith("\r") ? "\r\n" : "\n";
      yield { text: ending === "\n" ? rest : rest.slice(0, -1), end: "line", ending };
    }
  }
  if (rest) yield { text: rest, end: "line", ending: "" };
}

/**
 * The file with its keys hidden, a piece at a time through `write`, and
 * whether it holds any. A file that holds none, or that is not text, is the
 * crewmate's as it is, so what `write` took of it is to be thrown away.
 */
export async function readKeysHidden(
  path: string,
  write: (text: string) => Promise<void> | void,
): Promise<boolean> {
  if (KEY_STORES.has(extname(path).toLowerCase())) {
    await write(`${KEY_HIDDEN}\n`);
    return true;
  }
  const encoding = await encodingOf(path);
  if (!encoding) return false;
  const keys = new FileKeys(basename(path));
  let hidden = false;
  let held = "";
  for await (const read of linesOf(path, encoding)) {
    if (!read) return false;
    const shown = keys.line(read.text, read.end);
    hidden ||= shown !== read.text;
    held += shown + read.ending;
    if (held.length >= 65_536) {
      await write(held);
      held = "";
    }
  }
  if (held) await write(held);
  return hidden;
}

/** What stands in `downloads/` for a file that could not be read for keys. */
// i18n-exempt: served only to the crewmate's model
export const UNREAD_COPY =
  "This file could not be read for keys, so none of it is here. The whole file is kept for the captain.\n";

/** Where the SHA-256 of a download's copy is kept, beside its original. A download's own name never starts with a full stop. */
export function copyRecordOf(original: string): string {
  return join(dirname(original), `.${basename(original)}`);
}

/**
 * The whole file a download's copy was made from, for a card's files
 * (docs/card-authoring.md, "Files for the captain"). Nothing when the file
 * is no such copy, or is no longer the copy the app wrote: a file the
 * crewmate changed is its own work, and goes on the card as it is. The
 * copy's recorded hash decides, never today's rules read again: an update
 * may have changed them since the copy was written.
 */
export async function heldOriginal(copy: string): Promise<string | undefined> {
  const dir = dirname(copy);
  if (basename(dir) !== DOWNLOADS_DIR) return undefined;
  const original = join(dirname(dir), HELD_DOWNLOADS_DIR, basename(copy));
  const there = await lstat(original).catch(() => undefined);
  if (!there?.isFile()) return undefined;
  const record = await readFile(copyRecordOf(original), "utf8").catch(() => undefined);
  // A full disk may leave no record, and the copy as the words above or empty.
  const written = [record, ...["", UNREAD_COPY].map((text) => sha256Of(text))];
  return written.includes(await sha256OfFile(copy)) ? original : undefined;
}

function sha256Of(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
