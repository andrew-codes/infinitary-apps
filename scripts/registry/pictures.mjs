/**
 * The pictures the registry's review can look at (docs/public-ci.md, "The registry"), with no
 * dependencies, since the jobs that read them install none.
 */

/**
 * A picture past either is shrunk before the model sees it, so the review would read less than the
 * listing holds. The long side is Claude Code's limit, read from the request it sends, and lower than
 * the API's 2576; the patches are the API's (platform.claude.com/docs, Vision).
 */
export const PICTURES_MEASURED_WITH = "2.1.353";
export const PICTURE_EDGE_CAP = 2000;
export const PICTURE_PATCH_CAP = 4784;
export const PICTURE_PATCH = 28;
/**
 * Claude Code PICTURES_MEASURED_WITH re-encodes a larger picture, losing detail: measured in the request it sends, where
 * 500,000 bytes of each type passed unchanged and 519,536 did not.
 */
export const PICTURE_BYTES_CAP = 500_000;
/** Past 20 pictures in one request the API holds each to stricter dimensions (the same page). */
export const PICTURES_CAP = 20;

const TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

/** The picture type a file's name claims, or null for a file the review reads as text. */
export const pictureType = (path) => TYPES[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? null;

const starts = (bytes, text, at = 0) => bytes.toString("latin1", at, at + text.length) === text;

function png(bytes) {
  if (!starts(bytes, "\x89PNG\r\n\x1a\n") || !starts(bytes, "IHDR", 12)) return null;
  const size = { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  for (let at = 8; at < bytes.length; at += 12 + bytes.readUInt32BE(at)) {
    if (starts(bytes, "acTL", at + 4)) return { moving: true };
    if (starts(bytes, "IEND", at + 4)) return at + 12 === bytes.length ? size : null;
  }
  return null;
}

/** A whole still PNG's size, or null. */
export const pngSize = (bytes) => {
  const size = png(bytes);
  return size?.width ? size : null;
};

function jpeg(bytes) {
  if (bytes.readUInt16BE(0) !== 0xffd8) return null;
  let size = null;
  let at = 2;
  while (bytes.readUInt8(at) === 0xff) {
    const marker = bytes.readUInt8(at + 1);
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xd9) return at + 2 === bytes.length ? size : null;
    const length = bytes.readUInt16BE(at + 2);
    if (length < 2) return null;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      size = { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    at += 2 + length;
    if (marker !== 0xda) continue;
    // A scan's data runs to the next marker; inside it 0xff is followed by 0 or a restart mark.
    while (at + 1 < bytes.length) {
      const next = bytes[at + 1];
      if (bytes[at] === 0xff && next !== 0 && !(next >= 0xd0 && next <= 0xd7)) break;
      at += 1;
    }
  }
  return null;
}

function gif(bytes) {
  if (!starts(bytes, "GIF87a") && !starts(bytes, "GIF89a")) return null;
  const size = { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
  const table = (flags) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  const pastBlocks = (from) => {
    let at = from;
    while (bytes.readUInt8(at) !== 0) at += 1 + bytes[at];
    return at + 1;
  };
  let frames = 0;
  let at = 13 + table(bytes.readUInt8(10));
  for (;;) {
    const block = bytes.readUInt8(at);
    if (block === 0x3b) return frames === 1 && at + 1 === bytes.length ? size : null;
    if (block === 0x21) at = pastBlocks(at + 2);
    else if (block === 0x2c) {
      if (++frames > 1) return { moving: true };
      // A frame reaching past the screen would draw more than the screen's size says.
      if (bytes.readUInt16LE(at + 1) + bytes.readUInt16LE(at + 5) > size.width) return null;
      if (bytes.readUInt16LE(at + 3) + bytes.readUInt16LE(at + 7) > size.height) return null;
      at = pastBlocks(at + 11 + table(bytes.readUInt8(at + 9)));
    } else return null;
  }
}

function webp(bytes) {
  if (!starts(bytes, "RIFF") || !starts(bytes, "WEBP", 8) || bytes.readUInt32LE(4) + 8 !== bytes.length) return null;
  let canvas = null;
  let image = null;
  let at = 12;
  while (at < bytes.length) {
    const kind = bytes.toString("latin1", at, at + 4);
    const length = bytes.readUInt32LE(at + 4);
    const data = at + 8;
    if (data + length > bytes.length) return null;
    if (kind === "ANIM" || kind === "ANMF") return { moving: true };
    if (kind === "VP8X") {
      if (bytes.readUInt8(data) & 0x02) return { moving: true };
      canvas = { width: 1 + bytes.readUIntLE(data + 4, 3), height: 1 + bytes.readUIntLE(data + 7, 3) };
    } else if (kind === "VP8 " || kind === "VP8L") {
      if (image) return null;
      if (kind === "VP8 ") {
        if (bytes.readUIntBE(data + 3, 3) !== 0x9d012a) return null;
        image = { width: bytes.readUInt16LE(data + 6) & 0x3fff, height: bytes.readUInt16LE(data + 8) & 0x3fff };
      } else {
        if (bytes.readUInt8(data) !== 0x2f) return null;
        const bits = bytes.readUInt32LE(data + 1);
        image = { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
      }
    }
    at = data + length + (length % 2);
  }
  if (!image) return null;
  return { width: Math.max(image.width, canvas?.width ?? 0), height: Math.max(image.height, canvas?.height ?? 0) };
}

const READERS = { "image/png": png, "image/jpeg": jpeg, "image/gif": gif, "image/webp": webp };

/**
 * Why the review cannot look at this whole picture of `type`, or null: the rest of a sentence that
 * begins with the file's name.
 */
export function pictureRefusal(type, bytes) {
  const name = type.slice("image/".length).toUpperCase();
  let size;
  try {
    size = READERS[type](bytes);
  } catch (error) {
    // A file cut short is read past its end.
    if (!(error instanceof RangeError)) throw error;
    size = null;
  }
  if (size?.moving) return "moves. The review looks at still pictures only.";
  if (!size?.width || !size.height) return `is not a whole ${name} picture.`;
  const { width, height } = size;
  const patches = Math.ceil(width / PICTURE_PATCH) * Math.ceil(height / PICTURE_PATCH);
  if (Math.max(width, height) > PICTURE_EDGE_CAP || patches > PICTURE_PATCH_CAP)
    return `is ${width} by ${height} pixels, more than the review sees unshrunk. Keep the long side within ${PICTURE_EDGE_CAP} and the whole near 3.7 million pixels.`;
  if (bytes.length > PICTURE_BYTES_CAP) return "is over 500 KB, the most one picture may hold.";
  return null;
}
