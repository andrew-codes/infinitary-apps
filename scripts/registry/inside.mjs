/**
 * What a listed item holds, worked out from its files alone (docs/public-ci.md, "The registry"):
 * nothing here reads the listing's words, so an author cannot claim what the files do not hold.
 */

import { createHash } from "node:crypto";
import { posix } from "node:path";
import { inflateSync } from "node:zlib";
import { PICTURE_EDGE_CAP, pictureRefusal, pngSize } from "./pictures.mjs";

/** A panel's pictures of itself, at the top of its folder, one for each theme. */
export const PREVIEWS = Object.freeze(["preview-dark.png", "preview-light.png"]);
/** Twice the 320 points a panel is drawn at, so it stays sharp on a dense screen. */
export const PREVIEW_WIDTH = 640;
export const PREVIEW_BYTES_CAP = 300_000;

/**
 * The PNG chunks that say how to draw a picture, and the most bytes the format gives each. Any other,
 * or a longer one, may hold what nobody sees by looking at it: a comment, a place, a program's own
 * data. A color profile (iCCP) is one of those: it carries text, such as a screen's name.
 */
const DRAWING_CHUNKS = new Map(Object.entries({ IHDR: 13, PLTE: 768, IDAT: Infinity, IEND: 0, tRNS: 256, cHRM: 32, gAMA: 4, sBIT: 4, sRGB: 1, cICP: 4, bKGD: 6, pHYs: 9 }));
/** The most a preview's pixels unpack to: 8 bytes each at the tallest the review sees, and room for each row's own byte. */
const UNPACKED_CAP = (PREVIEW_WIDTH + 1) * 8 * PICTURE_EDGE_CAP;

/** Of a whole PNG: the first chunk that is not about drawing, or null. */
function hiddenChunk(bytes) {
  for (let at = 8; at < bytes.length; at += 12 + bytes.readUInt32BE(at)) {
    const kind = bytes.toString("latin1", at + 4, at + 8);
    if (!(bytes.readUInt32BE(at) <= DRAWING_CHUNKS.get(kind))) return kind;
  }
  return null;
}

/** Whether a whole PNG's pixels unpack, with nothing after them. */
function unpacks(bytes) {
  const parts = [];
  for (let at = 8; at < bytes.length; at += 12 + bytes.readUInt32BE(at))
    if (bytes.toString("latin1", at + 4, at + 8) === "IDAT") parts.push(bytes.subarray(at + 8, at + 8 + bytes.readUInt32BE(at)));
  const packed = Buffer.concat(parts);
  try {
    return inflateSync(packed, { info: true, maxOutputLength: UNPACKED_CAP }).engine.bytesWritten === packed.length;
  } catch {
    return false;
  }
}

/** Why a panel's preview cannot be shown, or null: the rest of a sentence that begins with its name. */
export function previewRefusal(bytes) {
  const why = pictureRefusal("image/png", bytes);
  if (why) return why;
  const { width } = pngSize(bytes);
  if (width !== PREVIEW_WIDTH) return `is ${width} pixels wide. A panel's preview is ${PREVIEW_WIDTH}.`;
  if (bytes.length > PREVIEW_BYTES_CAP)
    return `is ${bytes.length.toLocaleString("en-US")} bytes. A panel's preview is at most ${PREVIEW_BYTES_CAP.toLocaleString("en-US")}.`;
  const hidden = hiddenChunk(bytes);
  if (hidden)
    return `holds a color profile or other details nobody sees by looking at it (its ${hidden.replace(/[^A-Za-z]/g, "?")} part). Save it again in sRGB colors, without them.`;
  if (!unpacks(bytes)) return "is not a whole PNG picture.";
  return null;
}

const previewsIn = (files) => PREVIEWS.flatMap((name) => files.filter(({ path }) => path === name));

/** Why a panel's previews stop its listing; empty when they do not, or when it has none. */
export const previewRefusals = (files) =>
  previewsIn(files).flatMap(({ path, bytes }) => {
    const why = previewRefusal(bytes);
    return why ? [`\`${path}\` ${why}`] : [];
  });

/** A folder a manifest names, as the paths of the files in it begin. */
const under = (folder) => `${posix.normalize(folder).replace(/\/$/, "")}/`;

/** A runbook's skills, HTML parts and panels, as adding the same files serves them (docs/runbooks.md). */
function runbookCounts(files) {
  const manifest = JSON.parse(files.find(({ path }) => path === "runbook.json").bytes.toString("utf8"));
  const paths = files.map(({ path }) => path);
  const skills = new Set();
  if (manifest.skills) {
    const root = under(manifest.skills);
    for (const path of paths) {
      const [name, file, ...deeper] = path.startsWith(root) ? path.slice(root.length).split("/") : [];
      if (file === "SKILL.md" && deeper.length === 0 && !name.startsWith(".")) skills.add(`${root}${name}/`);
    }
  }
  const folders = [...skills, ...(manifest.parts ? [under(manifest.parts)] : [])];
  const isPart = (path) => path.toLowerCase().endsWith(".html") && folders.some((folder) => path.startsWith(folder));
  return {
    skills: skills.size,
    cardParts: paths.filter(isPart).length,
    panels: new Set((manifest.panels ?? []).map(under)).size,
  };
}

/** One item's entry in details.json. A preview that could not be shown is left out. */
export function itemFacts({ id, kind, commit, files }) {
  if (kind === "runbook") return { id, commit, ...runbookCounts(files) };
  const pictures = previewsIn(files)
    .filter(({ bytes }) => previewRefusal(bytes) === null)
    .map(({ path, bytes }) => ({
      path,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      bytes: bytes.length,
      ...pngSize(bytes),
    }));
  return { id, commit, skills: 0, cardParts: 0, panels: 1, pictures };
}
