import { previewRefusals } from "../../../scripts/registry/inside.mjs";
import { readFiles } from "../../../scripts/registry/rules.mjs";
import { guardMatches, type HeldIdentifier } from "../feedback/guard";
import {
  checkListing,
  type ListingRefusal,
  type ListingSource,
  treeFiles,
} from "../plugins/listingCheck";
import { holdsHiddenDetails } from "./pictureDetails";

/**
 * What stops a share before its card (docs/listing-share.md, "What stops a
 * share"): everything the registry refuses, judged by the registry's own
 * code, and the personal details no registry can know, which the app holds.
 * A key is never let through; a word of the person's own is, once named as
 * meant to be public, and the card then says so.
 */

export type SharedTree = { path: string; bytes: Buffer }[];

export type ShareVerdict =
  | {
      pass: true;
      kind: "panel" | "runbook";
      id: string;
      version: string;
      files: SharedTree;
      meantPublic: string[];
    }
  | { pass: false; refusals: ListingRefusal[] };

export type ShareCheckOptions = {
  builtinRunbooksDir: string;
  /** Everything the app holds about the person that a public file should not name. */
  held: () => Promise<HeldIdentifier[]>;
  /** The account it goes under, whose login is public with it. */
  login?: string | undefined;
  /** Words the crewmate names as meant to be public, whole. */
  meantPublic: readonly string[];
  /** The listing's own words, which are public too. */
  words?: string;
};

/** Pictures the card can draw whole; it could only name any other. */
const DRAWN = /\.(?:png|jpe?g|webp)$/i;
const PICTURE = /\.(?:png|jpe?g|webp|gif|avif|bmp)$/i;

export async function checkShare(
  source: ListingSource,
  /** The same files as plain bytes, read once by the caller. */
  dir: string,
  options: ShareCheckOptions,
): Promise<ShareVerdict> {
  const verdict = await checkListing(source, options.builtinRunbooksDir);
  const files = await treeFiles(dir);
  const refusals: ListingRefusal[] = verdict.pass ? [] : [...verdict.refusals];
  const pictures = files.filter((file) => PICTURE.test(file.path));
  for (const { path, bytes } of pictures) {
    if (!DRAWN.test(path))
      refusals.push({
        // i18n-exempt: served to the crewmate as what stops the share
        why: "is a picture the share card cannot show.",
        file: path,
        // i18n-exempt: served to the crewmate as what stops the share
        fix: "Save it as a still PNG, JPEG or WebP.",
      });
    else if (holdsHiddenDetails(bytes))
      refusals.push({
        // i18n-exempt: served to the crewmate as what stops the share
        why: "carries hidden details beside the picture, such as where or when it was made.",
        file: path,
        // i18n-exempt: served to the crewmate as what stops the share
        fix: "Save the picture again without them.",
      });
  }
  const readable = readFiles(files);
  if ("why" in readable) refusals.push({ why: readable.why });
  if (verdict.pass && verdict.kind === "panel")
    refusals.push(...previewRefusals(files).map((why) => ({ why })));
  const found = await personalDetails(files, options);
  refusals.push(...found.refusals);
  if (!verdict.pass || refusals.length > 0) return { pass: false, refusals };
  const { kind, id, version } = verdict;
  return { pass: true, kind, id, version, files, meantPublic: found.meantPublic };
}

async function personalDetails(
  files: SharedTree,
  options: ShareCheckOptions,
): Promise<{ refusals: ListingRefusal[]; meantPublic: string[] }> {
  const login = options.login?.toLowerCase();
  const held = (await options.held()).filter(({ value }) => value.toLowerCase() !== login);
  const allowed = new Set(options.meantPublic.map((word) => word.trim().toLowerCase()));
  const refusals: ListingRefusal[] = [];
  const named = new Set<string>();
  const read = (words: string, file?: string, name = false) => {
    for (const { kind, text } of guardMatches(words, held)) {
      if (kind === "key") {
        // The registry's own check already names a key inside a file, by its line and never its words.
        // i18n-exempt: served to the crewmate as what stops the share
        if (file === undefined) refusals.push({ why: "the listing's words hold a secret key." });
        // i18n-exempt: served to the crewmate as what stops the share
        else if (name) refusals.push({ why: "a file's name holds a secret key." });
        continue;
      }
      if (allowed.has(text.toLowerCase())) {
        named.add(text);
        continue;
      }
      refusals.push({
        // i18n-exempt: served to the crewmate as what stops the share
        why: `names ${JSON.stringify(text)}, the person's ${kind}.`,
        ...(file === undefined ? {} : { file }),
        // i18n-exempt: served to the crewmate as what stops the share
        fix:
          file === undefined
            ? "Reword it, or give the item or its repository another name; when they mean it to be public, name it with --public."
            : "Reword it, or, when they mean it to be public, name it with --public.",
      });
    }
  };
  for (const { path, bytes } of files) {
    read(path, path, true);
    if (!PICTURE.test(path)) read(bytes.toString("utf8"), path);
  }
  if (options.words) read(options.words);
  return { refusals, meantPublic: [...named] };
}

/** The refusals as the crewmate reads them, one line each. */
export function refusalLines(refusals: readonly ListingRefusal[]): string[] {
  return refusals.map(({ why, file, fix }) =>
    [file && file !== "." ? `${file}: ` : "", why, fix ? ` ${fix}` : ""].join(""),
  );
}
