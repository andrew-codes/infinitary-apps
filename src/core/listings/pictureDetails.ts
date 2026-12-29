/**
 * Details a picture's file carries beside what it draws: where and when a
 * photo was taken, the program and account that made it, a comment. Nobody
 * sees them by looking, so a shared picture may hold none
 * (docs/listing-share.md, "What stops a share"). Reads only each format's own
 * list of parts; whether the picture is whole is the registry's check.
 */

const latin = (bytes: Buffer, at: number, length: number) =>
  bytes.toString("latin1", at, at + length);

const PNG_DETAILS = new Set(["eXIf", "tEXt", "iTXt", "zTXt", "tIME"]);
const WEBP_DETAILS = new Set(["EXIF", "XMP "]);

function png(bytes: Buffer): boolean {
  for (let at = 8; at + 8 <= bytes.length; at += 12 + bytes.readUInt32BE(at)) {
    const kind = latin(bytes, at + 4, 4);
    if (PNG_DETAILS.has(kind)) return true;
    if (kind === "IEND") return false;
  }
  return false;
}

function jpeg(bytes: Buffer): boolean {
  for (let at = 2; at + 4 <= bytes.length && bytes[at] === 0xff; ) {
    const marker = bytes[at + 1] as number;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // APP1 (Exif, XMP), APP13 (IPTC) and a comment; APP0 and APP2 say only how to draw it.
    if (marker === 0xe1 || marker === 0xed || marker === 0xfe) return true;
    if (marker === 0xda || marker === 0xd9) return false;
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return false;
}

function webp(bytes: Buffer): boolean {
  for (let at = 12; at + 8 <= bytes.length; ) {
    if (WEBP_DETAILS.has(latin(bytes, at, 4))) return true;
    const length = bytes.readUInt32LE(at + 4);
    at += 8 + length + (length % 2);
  }
  return false;
}

export function holdsHiddenDetails(bytes: Buffer): boolean {
  if (latin(bytes, 1, 3) === "PNG") return png(bytes);
  if (bytes.length > 2 && bytes.readUInt16BE(0) === 0xffd8) return jpeg(bytes);
  if (latin(bytes, 0, 4) === "RIFF" && latin(bytes, 8, 4) === "WEBP") return webp(bytes);
  return false;
}
