import { createHash, randomBytes } from "node:crypto";
import {
  type Dirent,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { basename, extname, isAbsolute, join, relative, resolve } from "node:path";
import { Script } from "node:vm";
import {
  CARD_BINARY_TYPE,
  CARD_DATA_TYPE,
  CARD_MEDIA_TYPES,
  CARD_SOUND_TYPES,
  CARD_TYPEFACE_TYPES,
  type CardDemoKind,
  type CardLibraryKind,
  type CardPictureExtension,
  type CardSoundKind,
  type CardTypefaceExtension,
  cardDataFileName,
  cardDataUrl,
  cardLibraryFileName,
  cardLibraryUrl,
  cardMediaFileName,
  cardMediaUrl,
  cardPictureFileName,
  cardPictureUrl,
  cardTypefaceFileName,
  cardTypefaceUrl,
  isPictureTaskId,
  MAX_CARD_LIBRARY_BYTES,
  MAX_CARD_PICTURE_BYTES,
} from "@shared/cardPictures";
import type { CardDemo, CardPicture } from "@shared/cards";
import { hasHook, hasHookClass, hookAttributes, hookValue } from "@shared/codeNames";
import { scriptKind } from "@shared/plugins/frameBodyGuard";
import { guardScript } from "@shared/plugins/frameWebRtc";
import { Parser } from "htmlparser2";
import { isProtectedFile, type ProtectedPlaces } from "../files/fileReach";
import { readFont } from "../fontFormat";
import { isGif, MAX_GIF_DEMO_BYTES, readDemoGif } from "../gifFormat";
import { type PictureFormat, type PictureSize, readPicture } from "../pictureFormat";
import { readSoundClip } from "../soundFormat";
import { readDemoVideo } from "../videoFormat";
import { fontFaceUrls } from "./fontFaces";

/**
 * Pictures by reference (card pictures, phase 2 of the locked plan; captain's
 * rounds 1-4 on `fm3000-card-images-proposal-s1`). A picture is markup: an
 * `<img src="<working-copy path>" alt="<what it proves>">` wherever it belongs
 * in the body, and several inside `<figure class="inf-pictures">` are one
 * group. The host walks the body with the parser the card lint uses, verifies
 * every picture that names a working-copy path, copies the verified bytes
 * under the task, and rewrites ONLY that tag's `src` (to the frame scheme's
 * `images` host), `width` and `height` (from the file's own header) - every
 * other byte of the body stays verbatim. One failure refuses the card.
 *
 * A picture named by a URL - a `data:` picture the body carries itself, or
 * any other scheme - is not a working-copy path and is left exactly as
 * written: the body renders verbatim and the frame is the boundary (captain
 * decision 2026-09-15, direction C), which loads `data:` and the host's own
 * copies and nothing else.
 *
 * A demo recording (docs/card-authoring.md "Demo recordings") is markup too:
 * `<figure data-inf-demo="<path to an MP4 or a GIF>">` holding exactly one `<img>`, its
 * poster - a frame of the recording - and usually a `<figcaption>`. The host
 * verifies the recording and its poster as one attachment: the poster as any
 * picture, the recording's boxes (`readDemoVideo`), the poster's shape
 * against the recording's, and frames decoded from its start, middle and end
 * by the host's isolated probe (`MediaProbe`). A recording that is a GIF -
 * the single-play fallback when no MP4 could be made - is read instead by
 * `readDemoGif`, whose walk decodes every frame and refuses a loop
 * instruction, and goes through no probe. It copies the recording beside
 * the pictures and rewrites only that figure's `data-inf-demo` (to the frame
 * scheme's `media` host), `data-inf-demo-duration` (from the file) and
 * `data-inf-demo-sound` (`true` when the MP4 keeps a sound track; an
 * author's own mark on a silent one becomes `false`). A recording is never named by a
 * URL: one that is refuses the card.
 *
 * A sound clip (docs/card-authoring.md "Sound clips") is markup too:
 * `<figure data-inf-sound="<path to an M4A, MP3 or WAV>">`, usually with a
 * `<figcaption>`. The host reads the clip by its own bytes (`readSoundClip`)
 * and decodes it at its start, middle and end in the same isolated probe,
 * with its sound off, copies it beside the demo recordings and rewrites only
 * that figure's `data-inf-sound` (to the frame scheme's `media` host) and
 * `data-inf-sound-duration` (from the file). The body never loads it: the
 * card's own chrome plays it on the captain's press. A clip has no length
 * limit, only a size limit, and is never named by a URL.
 *
 * A project's font (docs/card-authoring.md "Fonts by reference") is markup
 * too: a `url()` naming a font file inside an `@font-face` rule of a
 * `<style>` element (`./fontFaces`). The host checks the file's own
 * structure (`readFont`), loads all of a card's fonts in its own font
 * engine (`TypefaceProbe`), copies each beside the pictures under a name its
 * own bytes give it, and rewrites only that `url()` (to the frame scheme's
 * `typefaces` host). A font named by a URL is left as written, as a
 * picture is: the frame loads none.
 *
 * A card's data file (docs/card-authoring.md "Data by reference") is markup
 * too: a `<script type="application/json" src="<path>">` names a JSON file,
 * such as the map part's data. The host checks it is UTF-8 JSON within
 * `MAX_DATA_FILE_BYTES`, copies it beside the pictures under a name its own
 * bytes give it, and rewrites only that `src` (to `cardDataUrl`). No host of
 * the frame scheme serves it and a frame loads nothing by it: the body's own
 * script asks the bridge for the text (`inf.data`). One named by a URL is
 * left as written.
 *
 * A card's own code library and binary files (docs/card-authoring.md "Code
 * and binary files by reference") are markup too: a classic `<script
 * src="<path>">` names a JavaScript file, and a `<script
 * type="application/octet-stream" src="<path>">` a binary file such as an
 * engine or a model. The host checks each is within
 * `MAX_CARD_LIBRARY_BYTES`, and that a library is UTF-8 text that compiles
 * as a classic script, which it never runs; copies each beside the pictures
 * under a name its own bytes give it; and rewrites only that `src`. The page
 * runs a library's kept text by its own hash, and reads a binary file's
 * bytes through the bridge (`inf.bytes`). One named by a URL is left as
 * written, and loads nothing.
 */

export const MAX_PICTURE_BYTES = 8 * 1024 * 1024;
/** The largest demo recording a card may play; a GIF's own cap is `MAX_GIF_DEMO_BYTES`. */
export const MAX_DEMO_BYTES = 16 * 1024 * 1024;

/** The attribute that makes a figure a demo, naming its recording. */
export const DEMO_ATTRIBUTE = "data-inf-demo";
/** The attribute the host writes on a demo figure: how long its recording plays, in milliseconds. */
export const DEMO_DURATION_ATTRIBUTE = "data-inf-demo-duration";
/** The attribute the host writes on a demo figure: whether its recording keeps a sound track. */
export const DEMO_SOUND_ATTRIBUTE = "data-inf-demo-sound";

/** The largest sound clip a card may carry; it counts toward the card's total with its pictures. */
export const MAX_SOUND_CLIP_BYTES = 16 * 1024 * 1024;

/** The attribute that makes a figure a sound clip, naming its file. */
export const SOUND_ATTRIBUTE = "data-inf-sound";
/** The attribute the host writes on a sound figure: how long its clip plays, in milliseconds. */
export const SOUND_DURATION_ATTRIBUTE = "data-inf-sound-duration";

/**
 * How long the host's probe may take over one recording before the card is
 * refused: a recording that cannot show three frames in this long is not
 * one the captain can play.
 */
export const MEDIA_PROBE_DEADLINE_MS = 5_000;
/** A refusal's words for a recording the probe could not play; a scripted stand-in recognizes them. */
export const DEMO_UNPLAYED_WORDS = "did not play back";

/** What the probe decoded: the size Chromium shows (0 × 0 for a sound clip) and how long it plays. */
export type MediaProbeResult =
  | {
      ok: true;
      width: number;
      height: number;
      durationMs: number;
      /** The recording's middle frame as a JPEG `data:` URL, when a poster was asked for. */
      poster?: string;
      /** The start, middle and end pictures as base64 JPEG, when `stills` asked for them. */
      stills?: string[];
    }
  | { ok: false; reason: string };

/**
 * The host's isolated decoder (`src/main/mediaProbe.ts`): it plays the
 * bytes in a window of its own, with no network, sign-in or app bridge, and
 * reports whether frames at the start, middle and end decoded. The core
 * stays free of Electron, so the host hands this in.
 */
export type MediaProbe = (recording: {
  bytes: Buffer;
  contentType: (typeof CARD_MEDIA_TYPES)["mp4" | CardSoundKind];
  /** Also answer a frame, for a recording that came with no poster of its own. */
  poster?: true;
  /** Also answer the pictures it decoded, which a crewmate's new clip shows (docs/video-generation.md). */
  stills?: true;
}) => Promise<MediaProbeResult>;

/** The largest project font a card may name; it counts toward the card's total with its pictures. */
export const MAX_TYPEFACE_BYTES = 8 * 1024 * 1024;

/** A refusal's words for a font the host's font engine could not load; a scripted stand-in recognizes them. */
export const TYPEFACE_UNREAD_WORDS = "could not be read by the font engine";

export type TypefaceProbeResult = { ok: true } | { ok: false; reason: string };

/**
 * The host's isolated font loader (`src/main/mediaProbe.ts`): it loads a
 * card's fonts as web fonts, all in one window of its own, with no network,
 * sign-in or app bridge, through the same sanitizer a card's frame uses,
 * within `MEDIA_PROBE_DEADLINE_MS`, and answers one result per font in the
 * order given. The core stays free of Electron, so the host hands this in.
 */
export type TypefaceProbe = (
  typefaces: readonly {
    bytes: Buffer;
    contentType: (typeof CARD_TYPEFACE_TYPES)[CardTypefaceExtension];
  }[],
) => Promise<TypefaceProbeResult[]>;

/** The largest data file a card may name; it counts toward the card's total with its pictures. */
export const MAX_DATA_FILE_BYTES = 8 * 1024 * 1024;

/** The class that makes a figure one group of pictures (the frame stylesheet lays it out). */
export const PICTURE_GROUP_CLASS = "inf-pictures";

/** Where a crewmate's pictures come from and where the host keeps its copies. */
export type CardPictureRoot = {
  /** The working copy a picture's path is relative to. */
  worktree: string;
  /**
   * `crewmates/<taskId>/cards`: the host's copies, which outlive the evidence
   * folder they came from (only the Settings purge removes them).
   */
  dir: string;
  taskId: string;
  /**
   * `crewmates/<taskId>/evidence`: the task's evidence folder on this machine,
   * outside every project. A picture may also be named by an absolute path
   * inside it, so evidence never has to live in (or be committed from) the
   * working copy.
   */
  evidenceDir?: string;
  /** Closed places on this computer (`protectedPlaces`): no library or binary file is copied from one. */
  protectedPlaces?: ProtectedPlaces;
  /** The host's decoder for demo recordings; absent, a card that names one is refused. */
  probe?: MediaProbe;
  /** The host's font loader for project fonts; absent, a card that names one is refused. */
  typefaceProbe?: TypefaceProbe;
};

/**
 * The root a crewmate's cards name pictures from: its own working copy and
 * its evidence folder, and its task's folder for the copies. Absent when the
 * spec has no folder.
 */
export function cardPictureRoot(spec: {
  taskId?: string;
  cwd?: string;
  picturesDir?: string;
  evidenceDir?: string;
  protectedPlaces?: ProtectedPlaces;
  mediaProbe?: MediaProbe;
  typefaceProbe?: TypefaceProbe;
}): CardPictureRoot | undefined {
  return spec.picturesDir && spec.cwd && spec.taskId
    ? {
        worktree: spec.cwd,
        dir: spec.picturesDir,
        taskId: spec.taskId,
        ...(spec.evidenceDir ? { evidenceDir: spec.evidenceDir } : {}),
        ...(spec.protectedPlaces ? { protectedPlaces: spec.protectedPlaces } : {}),
        ...(spec.mediaProbe ? { probe: spec.mediaProbe } : {}),
        ...(spec.typefaceProbe ? { typefaceProbe: spec.typefaceProbe } : {}),
      }
    : undefined;
}

/**
 * Where the first mate's cards name files from (docs/live-prototype-security.md,
 * "Who may declare"): the evidence folder of each task the card names in
 * `task_id` or `related`, by absolute path alone, since the first mate has no
 * working copy. A file's copy is kept and minted under the task whose folder
 * holds it, as that task's crewmate's would be.
 */
export type FirstmateCardFolders = {
  /** Each task the card names, in the order it names them. */
  tasks: FirstmateCardTask[];
  /**
   * Closed places on this computer (`protectedPlaces`): a card file that
   * reaches one, a hard link in a named evidence folder included, is refused
   * as a crewmate's is.
   */
  protectedPlaces?: ProtectedPlaces;
  probe?: MediaProbe;
  typefaceProbe?: TypefaceProbe;
};

export type FirstmateCardTask = {
  taskId: string;
  /** The name the card gave it, for the refusal's words. */
  ref: string;
  /**
   * `crewmates/<taskId>/evidence` on the computer that keeps the task's
   * files, when known: here, or on `elsewhere`, where no file is read.
   */
  evidenceDir?: string;
  /** `crewmates/<taskId>/cards` here, where the copies go. */
  dir: string;
  /** The computer its files are kept on, when that is not this one. */
  elsewhere?: string;
};

export type VerifiedCardBody = { body: string; pictures: CardPicture[] };

type Sized = PictureSize;
type Format = PictureFormat & { extension: CardPictureExtension };

/** One `<img>` the walk found, with the byte range of its start tag. */
type FoundImage = {
  start: number;
  end: number;
  attribs: [string, string][];
  /** The group's key: its figure's offset, or the picture's own when it stands alone. */
  groupKey: string;
};

/** One `figure[data-inf-demo]` the walk found: its start tag's range and the pictures inside it. */
type FoundDemo = {
  start: number;
  end: number;
  attribs: [string, string][];
  /** Indexes into the walk's pictures of every `<img>` inside the figure. */
  images: number[];
};

type FoundTag = { start: number; end: number; attribs: [string, string][] };

function isSound(attribs: Record<string, string>): boolean {
  return Object.hasOwn(attribs, SOUND_ATTRIBUTE);
}

function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function attribute(tag: FoundTag, name: string): string | undefined {
  return tag.attribs.find(([key]) => key === name)?.[1];
}

type Found = {
  images: FoundImage[];
  demos: FoundDemo[];
  /** Elements other than a figure that carry `data-inf-demo`, by tag name. */
  misplaced: string[];
  /** Whether a demo figure sits inside another. */
  nested: boolean;
  /** Each `figure[data-inf-sound]`'s start tag. */
  sounds: FoundTag[];
  /** Elements other than a figure that carry `data-inf-sound`, by tag name. */
  misplacedSounds: string[];
  /** Whether a sound figure sits inside a demo or another sound figure, or is a demo itself. */
  soundInside: boolean;
  /** Each `<style>` element's sheet: the byte range of its text in the body. */
  styles: { start: number; end: number }[];
  /** Each `<script type="application/json">` that names its data by `src`. */
  data: FoundTag[];
  /** Each `<script src>` a browser would run, a library when it names a path. */
  code: FoundTag[];
  /** Each `<script type="application/octet-stream">` that names a binary file by `src`. */
  binary: FoundTag[];
};

function isDataScript(attribs: Record<string, string>): boolean {
  return (attribs.type ?? "").trim().toLowerCase() === CARD_DATA_TYPE;
}

function isBinaryScript(attribs: Record<string, string>): boolean {
  return (attribs.type ?? "").trim().toLowerCase() === CARD_BINARY_TYPE;
}

/** Every `<img>` in the body, in order, each tagged with its group, and every demo figure. */
function findImages(body: string): Found {
  const found: Found = {
    images: [],
    demos: [],
    misplaced: [],
    nested: false,
    sounds: [],
    misplacedSounds: [],
    soundInside: false,
    styles: [],
    data: [],
    code: [],
    binary: [],
  };
  // Open figures, innermost last: whether each is a group, where it starts, its demo, and whether it is a sound clip.
  const figures: { group: boolean; start: number; demo?: FoundDemo; sound?: boolean }[] = [];
  // The sheet of the style element open now; its text arrives raw, maybe in pieces.
  let sheet: { start: number; end: number } | undefined;
  const parser = new Parser(
    {
      ontext() {
        if (!sheet) return;
        if (sheet.end === sheet.start) sheet.start = parser.startIndex;
        sheet.end = parser.endIndex + 1;
      },
      onopentag(name, attribs) {
        if (name === "style") {
          sheet = { start: parser.endIndex + 1, end: parser.endIndex + 1 };
          return;
        }
        if (name === "script") {
          if (attribs.src === undefined) return;
          const into = isDataScript(attribs)
            ? found.data
            : isBinaryScript(attribs)
              ? found.binary
              : scriptKind(attribs)
                ? found.code
                : undefined;
          into?.push({
            start: parser.startIndex,
            end: parser.endIndex + 1,
            attribs: Object.entries(attribs),
          });
          return;
        }
        const isDemo = hasHook(attribs, "demo");
        if (isDemo && name !== "figure") found.misplaced.push(name);
        const sound = isSound(attribs);
        if (sound && name !== "figure") found.misplacedSounds.push(name);
        if (name === "figure") {
          if (sound) {
            if (isDemo || figures.some((figure) => figure.demo || figure.sound))
              found.soundInside = true;
            found.sounds.push({
              start: parser.startIndex,
              end: parser.endIndex + 1,
              attribs: Object.entries(attribs),
            });
          }
          let demo: FoundDemo | undefined;
          if (isDemo) {
            if (figures.some((figure) => figure.demo)) found.nested = true;
            demo = {
              start: parser.startIndex,
              end: parser.endIndex + 1,
              attribs: Object.entries(attribs),
              images: [],
            };
            found.demos.push(demo);
          }
          figures.push({
            group: hasHookClass(attribs.class, "pictures"),
            start: parser.startIndex,
            ...(demo ? { demo } : {}),
            ...(sound ? { sound } : {}),
          });
          return;
        }
        if (name !== "img") return;
        const figure = figures.at(-1);
        for (const open of figures) open.demo?.images.push(found.images.length);
        found.images.push({
          start: parser.startIndex,
          end: parser.endIndex + 1,
          // htmlparser2 keeps attributes in source order.
          attribs: Object.entries(attribs),
          groupKey: figure?.group ? `figure:${figure.start}` : `img:${parser.startIndex}`,
        });
      },
      onclosetag(name) {
        if (name === "figure") figures.pop();
        if (name === "style" && sheet) {
          if (sheet.end > sheet.start) found.styles.push(sheet);
          sheet = undefined;
        }
      },
    },
    { decodeEntities: true },
  );
  parser.write(body);
  parser.end();
  return found;
}

/**
 * Whether a `src` is a URL rather than a path: a scheme (`data:`, `https:`) or protocol-relative.
 * A scheme is two characters or more: one letter and a colon is a Windows drive (`C:\...`),
 * which the path rules must judge, or the picture is left as written and the frame shows nothing.
 */
function isUrl(src: string): boolean {
  return /^[a-z][a-z0-9+.-]+:/i.test(src) || src.startsWith("//");
}

type Verified = { file: string; bytes: Buffer; format: Format; size: Sized };

type PictureHomes = { worktree: string; evidence?: string };

/** The task a file's copy is kept and minted under: its id and its `cards` folder. */
type CopyOwner = { taskId: string; dir: string };

/**
 * Where one card may name its files from: `contain` answers the real file a
 * path names or refuses it, and `ownerOf` the task that file's copy goes
 * under. A crewmate's card has one owner, its own task; a first mate's has
 * the task whose evidence folder holds the file.
 */
type Homes = {
  contain(src: string, what: string): Promise<string>;
  ownerOf(file: string): CopyOwner;
};

function crewmateHomes(homes: PictureHomes, owner: CopyOwner): Homes {
  return { contain: (src, what) => containedFile(src, homes, what), ownerOf: () => owner };
}

/** A task the first mate's card names, its evidence folder resolved through every symlink. */
export type ResolvedTask = FirstmateCardTask & { realEvidence?: string };

export async function resolvedTasks(
  folders: Pick<FirstmateCardFolders, "tasks">,
): Promise<ResolvedTask[]> {
  return Promise.all(
    folders.tasks.map(async (task) => {
      if (task.elsewhere !== undefined || !task.evidenceDir) return task;
      // A missing evidence folder just means there is nothing to name from it.
      const real = await realpath(task.evidenceDir).catch(() => undefined);
      return real ? { ...task, realEvidence: real } : task;
    }),
  );
}

/** The words a first mate card's refusal says of a path outside every folder it may name. */
// i18n-exempt: a refusal served only to the model that emits the card
export const OUTSIDE_CARD_FOLDERS = "is outside every folder this card may name";

/** The sentence naming where a first mate card may name files from. */
function acceptedFolders(tasks: readonly ResolvedTask[]): string {
  const here = tasks.filter((task) => task.elsewhere === undefined && task.evidenceDir);
  // i18n-exempt: refusal words served only to the model that emits the card
  return here.length > 0
    ? `A first mate card names a file only by its absolute path in the evidence folder of a task it names in task_id or related: ${here.map((task) => `${task.ref} (${task.evidenceDir})`).join(", ")}.`
    : // i18n-exempt: refusal words served only to the model that emits the card
      "A first mate card names a file only by its absolute path in the evidence folder of a task it names in task_id or related, and this card names none on this computer.";
}

/**
 * The real file a first mate card's path names, held to the evidence folder
 * of a task the card names on this computer, through every symlink, and
 * that task. Any other path is refused in words naming the folders it
 * accepts; a path of a task whose crewmate runs on another computer is
 * refused with the way out, since its files are not here.
 */
export async function firstmateEvidenceFile(
  src: string,
  tasks: readonly ResolvedTask[],
  what: string,
): Promise<{ file: string; owner: ResolvedTask }> {
  const elsewhere = tasks.find(
    (task) =>
      task.elsewhere !== undefined &&
      task.evidenceDir !== undefined &&
      isInside(task.evidenceDir, resolve(src)),
  );
  if (elsewhere)
    throw new Error(
      // i18n-exempt: a refusal served only to the model that emits the card
      `${what}: ${src} is kept on ${elsewhere.elsewhere}, where ${elsewhere.ref}'s crewmate runs; ask that task's crewmate to show it on its own card.`,
    );
  if (!isAbsolute(src))
    // i18n-exempt: a refusal served only to the model that emits the card
    throw new Error(`${what}: ${src} is not an absolute path. ${acceptedFolders(tasks)}`);
  const file = await realpath(src).catch(() => undefined);
  const owner =
    file === undefined
      ? undefined
      : tasks.find((task) => task.realEvidence !== undefined && isInside(task.realEvidence, file));
  if (file !== undefined && owner) return { file, owner };
  const away = tasks.filter((task) => task.elsewhere !== undefined);
  const wayOut = away.length
    ? // i18n-exempt: refusal words served only to the model that emits the card
      ` ${away.map((task) => task.ref).join(", ")} runs on another computer, where its files are kept: ask that task's crewmate to show them on its own card.`
    : "";
  throw new Error(
    // i18n-exempt: a refusal served only to the model that emits the card
    `${what}: ${file === undefined ? `file not found: ${src}` : `${src} ${OUTSIDE_CARD_FOLDERS}`}. ${acceptedFolders(tasks)}${wayOut}`,
  );
}

/** A crewmate's own homes: its working copy and evidence folder, through every symlink. */
async function ownHomes(root: CardPictureRoot): Promise<Homes> {
  const worktree = await realpath(root.worktree);
  // A missing evidence folder just means there is nothing to name from it.
  const evidence = root.evidenceDir
    ? await realpath(root.evidenceDir).catch(() => undefined)
    : undefined;
  return crewmateHomes(
    { worktree, ...(evidence ? { evidence } : {}) },
    { taskId: root.taskId, dir: root.dir },
  );
}

function firstmateHomes(tasks: readonly ResolvedTask[]): Homes {
  const owners = new Map<string, ResolvedTask>();
  return {
    contain: async (src, what) => {
      const { file, owner } = await firstmateEvidenceFile(src, tasks, what);
      owners.set(file, owner);
      return file;
    },
    ownerOf: (file) => {
      const owner = owners.get(file);
      if (!owner) throw new Error(`Card refused: ${file} was never checked.`);
      return { taskId: owner.taskId, dir: owner.dir };
    },
  };
}

/**
 * The real file a path names, held to its home: a relative path inside the
 * working copy, an absolute one inside the evidence folder, through every
 * symlink. `what` names the refusal ("Card picture refused").
 */
export async function containedFile(
  src: string,
  homes: PictureHomes,
  what: string,
): Promise<string> {
  if (isAbsolute(src) && !homes.evidence) {
    throw new Error(`${what}: src must be a path relative to the task's working copy.`);
  }
  let file: string;
  try {
    file = await realpath(resolve(homes.worktree, src));
  } catch {
    throw new Error(`${what}: file not found: ${src}`);
  }
  const allowed = isAbsolute(src)
    ? homes.evidence !== undefined && isInside(homes.evidence, file)
    : isInside(homes.worktree, file);
  if (!allowed) {
    throw new Error(
      isAbsolute(src)
        ? `${what}: an absolute path must stay inside the task's evidence folder.`
        : `${what}: path must stay inside the task's working copy.`,
    );
  }
  return file;
}

async function verifyPicture(src: string, alt: string, homes: Homes): Promise<Verified> {
  if (!alt.trim()) {
    throw new Error(`Card picture refused: ${src} needs alt text saying what it proves.`);
  }
  const file = await homes.contain(src, "Card picture refused");
  const info = await stat(file);
  if (!info.isFile() || info.size > MAX_PICTURE_BYTES) {
    throw new Error(
      `Card picture refused: ${src} must be a regular file no larger than ${MAX_PICTURE_BYTES / 1024 / 1024}MB.`,
    );
  }
  const bytes = await readFile(file);
  const read = readPicture(bytes);
  if (read) return { file, bytes, ...read };
  if (isGif(bytes)) {
    throw new Error(
      `Card picture refused: ${src} is a GIF; a GIF moves, so it is a demo: name it in <figure ${DEMO_ATTRIBUTE}="${src}"> with a still PNG of it as its poster.`,
    );
  }
  throw new Error(`Card picture refused: ${src} is not a structurally valid PNG, JPEG or WebP.`);
}

type DemoRead = {
  kind: CardDemoKind;
  width: number;
  height: number;
  durationMs: number;
  /** Whether it keeps a sound track: only an MP4 can. */
  sound: boolean;
};

type VerifiedDemo = { file: string; bytes: Buffer; read: DemoRead };

/** A probe's decoded size and length agree with what the boxes state, within rounding. */
function probeAgrees(
  video: DemoRead,
  probe: { width: number; height: number; durationMs: number },
) {
  const sized = probe.width === video.width && probe.height === video.height;
  const slack = Math.max(500, video.durationMs * 0.1);
  return sized && Math.abs(probe.durationMs - video.durationMs) <= slack;
}

/**
 * One demo's recording, checked as its own file and against its poster: a
 * contained regular file within its kind's size cap, then either a demo MP4
 * by its boxes with three frames the host's probe decoded, or a single-play
 * GIF demo by its walk, and in both the poster's shape.
 */
async function verifyDemo(
  src: string,
  poster: Sized,
  homes: Homes,
  probe: MediaProbe | undefined,
): Promise<VerifiedDemo> {
  const what = "Card demo refused";
  const file = await homes.contain(src, what);
  const info = await stat(file);
  if (!info.isFile() || info.size > MAX_DEMO_BYTES) {
    throw new Error(
      `${what}: ${src} must be a regular file no larger than ${MAX_DEMO_BYTES / 1024 / 1024}MB; shorten it or lower its quality.`,
    );
  }
  const bytes = await readFile(file);
  const gif = isGif(bytes) || /\.gif$/i.test(src);
  if (gif && bytes.length > MAX_GIF_DEMO_BYTES) {
    throw new Error(
      `${what}: ${src} is a GIF larger than ${MAX_GIF_DEMO_BYTES / 1024 / 1024}MB; shorten it or make it smaller.`,
    );
  }
  let read: DemoRead;
  if (gif) {
    const walked = readDemoGif(bytes);
    if (!walked.ok) throw new Error(`${what}: ${src} ${walked.reason}.`);
    read = { kind: "gif", ...walked.gif, sound: false };
  } else {
    const boxes = readDemoVideo(bytes);
    if (!boxes.ok) throw new Error(`${what}: ${src} ${boxes.reason}.`);
    read = { kind: "mp4", ...boxes.video };
  }
  const shape = read.width / read.height;
  if (Math.abs(poster.width / poster.height - shape) / shape > 0.02) {
    throw new Error(
      `${what}: its poster is ${poster.width} × ${poster.height}, which is not the shape of ${src} (${read.width} × ${read.height}); use a frame of the recording as its poster.`,
    );
  }
  // A GIF's walk decoded every frame; an MP4's boxes say nothing of its pictures.
  if (read.kind === "gif") return { file, bytes, read };
  if (!probe) {
    throw new Error(
      `${what}: this app cannot play a recording here to check it, so show still pictures instead.`,
    );
  }
  let decoded: MediaProbeResult;
  try {
    decoded = await probe({ bytes, contentType: CARD_MEDIA_TYPES.mp4 });
  } catch (error) {
    decoded = { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
  if (!decoded.ok) {
    throw new Error(`${what}: ${src} ${DEMO_UNPLAYED_WORDS}: ${decoded.reason}`);
  }
  if (!probeAgrees(read, decoded)) {
    throw new Error(
      `${what}: ${src} played back at ${decoded.width} × ${decoded.height} for ${(decoded.durationMs / 1000).toFixed(1)} seconds, not the ${read.width} × ${read.height} and ${(read.durationMs / 1000).toFixed(1)} seconds it states; encode it again.`,
    );
  }
  return { file, bytes, read };
}

/** A sound clip, read once: its real file, its bytes, its kind and how long it plays. */
type VerifiedSound = { file: string; bytes: Buffer; kind: CardSoundKind; durationMs: number };

const SOUND_REFUSED = "Card sound refused";

/**
 * One sound clip, checked as its own file: a contained regular file within
 * `MAX_SOUND_CLIP_BYTES`, a clip by its own bytes (`readSoundClip`), and
 * decoded at its start, middle and end by the host's probe with its sound
 * off, whose length agrees with what the bytes state. The bytes read here
 * are the ones counted and copied.
 */
async function verifySound(
  src: string,
  homes: Homes,
  probe: MediaProbe | undefined,
): Promise<VerifiedSound> {
  const file = await homes.contain(src, SOUND_REFUSED);
  const tooLarge = () =>
    new Error(
      `${SOUND_REFUSED}: ${src} must be a regular file no larger than ${MAX_SOUND_CLIP_BYTES / 1024 / 1024}MB; split it, or encode it at a lower bitrate.`,
    );
  const info = await stat(file);
  if (!info.isFile() || info.size > MAX_SOUND_CLIP_BYTES) throw tooLarge();
  const bytes = await readFile(file);
  if (bytes.length > MAX_SOUND_CLIP_BYTES) throw tooLarge();
  const read = readSoundClip(bytes);
  if (!read.ok) throw new Error(`${SOUND_REFUSED}: ${src} ${read.reason}.`);
  const { kind, durationMs } = read.clip;
  if (!probe) {
    throw new Error(
      `${SOUND_REFUSED}: this app cannot play a sound clip here to check it, so describe it in words instead.`,
    );
  }
  let decoded: MediaProbeResult;
  try {
    decoded = await probe({ bytes, contentType: CARD_SOUND_TYPES[kind] });
  } catch (error) {
    decoded = { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
  if (!decoded.ok) {
    throw new Error(`${SOUND_REFUSED}: ${src} ${DEMO_UNPLAYED_WORDS}: ${decoded.reason}`);
  }
  if (Math.abs(decoded.durationMs - durationMs) > Math.max(500, durationMs * 0.1)) {
    throw new Error(
      `${SOUND_REFUSED}: ${src} played back for ${(decoded.durationMs / 1000).toFixed(1)} seconds, not the ${(durationMs / 1000).toFixed(1)} seconds it states; encode it again.`,
    );
  }
  return { file, bytes, kind, durationMs };
}

/**
 * A sound figure's rewrite: the minted clip and its length, so no path in
 * the working copy stays.
 */
function soundRewrite(src: string, durationMs: number): Map<string, string> {
  return new Map([
    [SOUND_ATTRIBUTE, src],
    [SOUND_DURATION_ATTRIBUTE, String(durationMs)],
  ]);
}

/** A project font file, read once: the spelling it was first named by, its real file, its bytes and kind. */
type VerifiedTypeface = { src: string; file: string; bytes: Buffer; kind: CardTypefaceExtension };

const TYPEFACE_REFUSED = "Card font refused";

/**
 * One project font file, checked as its own file: a contained regular file
 * within the size cap and a font by its own structure (`readFont`). The
 * bytes read here are the ones loaded, counted and copied, so a file
 * changed after the check is never what a frame draws.
 */
async function readTypeface(src: string, file: string): Promise<VerifiedTypeface> {
  const tooLarge = () =>
    new Error(
      `${TYPEFACE_REFUSED}: ${src} must be a regular font file no larger than ${MAX_TYPEFACE_BYTES / 1024 / 1024}MB; name a smaller subset of it.`,
    );
  const info = await stat(file);
  if (!info.isFile() || info.size > MAX_TYPEFACE_BYTES) throw tooLarge();
  const bytes = await readFile(file);
  if (bytes.length > MAX_TYPEFACE_BYTES) throw tooLarge();
  const read = readFont(bytes);
  if (!read.ok) throw new Error(`${TYPEFACE_REFUSED}: ${src} ${read.reason}.`);
  return { src, file, bytes, kind: read.kind };
}

/**
 * Every font a card names, loaded together by the host's font engine in one
 * window (`TypefaceProbe`): the first that does not load refuses the card,
 * named by the spelling the body gave it.
 */
async function loadTypefaces(
  typefaces: readonly VerifiedTypeface[],
  probe: TypefaceProbe | undefined,
): Promise<void> {
  if (typefaces.length === 0) return;
  if (!probe) {
    throw new Error(
      `${TYPEFACE_REFUSED}: this app cannot load a font here to check it, so draw the preview in the app's own typefaces.`,
    );
  }
  let loaded: TypefaceProbeResult[];
  try {
    loaded = await probe(
      typefaces.map(({ bytes, kind }) => ({ bytes, contentType: CARD_TYPEFACE_TYPES[kind] })),
    );
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    loaded = typefaces.map(() => ({ ok: false, reason }));
  }
  typefaces.forEach((typeface, index) => {
    const result = loaded[index] ?? { ok: false, reason: "it was not loaded" };
    if (!result.ok) {
      throw new Error(
        `${TYPEFACE_REFUSED}: ${typeface.src} ${TYPEFACE_UNREAD_WORDS}: ${result.reason}. Name an undamaged copy of the font, or another of its files.`,
      );
    }
  });
}

/** A card's data file, read once: the spelling it was first named by, its real file and its bytes. */
type VerifiedData = { src: string; file: string; bytes: Buffer };

const DATA_REFUSED = "Card data refused";

/**
 * One data file, checked as its own file: a contained regular file within
 * `MAX_DATA_FILE_BYTES` holding UTF-8 JSON. The bytes read here are the ones
 * counted and copied, so a file changed after the check is never what a
 * frame reads.
 */
async function readDataFile(src: string, file: string): Promise<VerifiedData> {
  const tooLarge = () =>
    new Error(
      `${DATA_REFUSED}: ${src} must be a regular file no larger than ${MAX_DATA_FILE_BYTES / 1024 / 1024}MB; leave out what the card does not draw.`,
    );
  const info = await stat(file);
  if (!info.isFile() || info.size > MAX_DATA_FILE_BYTES) throw tooLarge();
  const bytes = await readFile(file);
  if (bytes.length > MAX_DATA_FILE_BYTES) throw tooLarge();
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error(`${DATA_REFUSED}: ${src} is not UTF-8 text.`);
  }
  try {
    JSON.parse(text);
  } catch (error) {
    throw new Error(
      `${DATA_REFUSED}: ${src} is not JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return { src, file, bytes };
}

/** A code library or binary file, read once: its real file, the bytes its copy holds and its kind. */
type VerifiedLibrary = { file: string; bytes: Buffer; kind: CardLibraryKind };

// i18n-exempt: refusal words served only to the model that emits the card
const CODE_REFUSED = "Card code refused";
// i18n-exempt: refusal words served only to the model that emits the card
const BINARY_REFUSED = "Card binary file refused";

/** Which refusal words a library's kind takes. */
const LIBRARY_REFUSED: Record<CardLibraryKind, string> = { js: CODE_REFUSED, bin: BINARY_REFUSED };

/** The advice every refusal of a library's form ends with. */
// i18n-exempt: refusal words served only to the model that emits the card
const BUNDLE_ADVICE =
  "bundle it into one classic script file, such as with esbuild --bundle --format=iife, and name that file.";

/**
 * One library or binary file, checked as its own file: a contained regular
 * file outside every closed place, within `MAX_CARD_LIBRARY_BYTES` and not
 * empty. A library's bytes are its text without a byte order mark, which a
 * script set as text would not skip, and it compiles as the page will run
 * it, guard included, so one that never could run is refused here in words
 * instead of failing in front of the reader. The bytes read here are the
 * ones counted and copied.
 */
async function readLibrary(
  src: string,
  file: string,
  kind: CardLibraryKind,
  places: ProtectedPlaces | undefined,
): Promise<VerifiedLibrary> {
  const what = LIBRARY_REFUSED[kind];
  const tooLarge = () =>
    new Error(
      `${what}: ${src} must be a regular file no larger than ${MAX_CARD_LIBRARY_BYTES / 1024 / 1024}MB; ${kind === "js" ? "leave out the parts the card does not use" : "use a smaller build or split it in two"}.`,
    );
  if (places && (await isProtectedFile(file, places)))
    throw new Error(`${what}: ${src} is in a place no card may copy from.`);
  const info = await stat(file);
  if (!info.isFile() || info.size > MAX_CARD_LIBRARY_BYTES) throw tooLarge();
  const bytes = await readFile(file);
  if (bytes.length > MAX_CARD_LIBRARY_BYTES) throw tooLarge();
  if (bytes.length === 0) throw new Error(`${what}: ${src} is empty.`);
  if (kind === "bin") return { file, bytes, kind };
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error(`${what}: ${src} is not UTF-8 text.`);
  }
  try {
    new Script(guardScript("classic", text), { filename: basename(src) });
  } catch (error) {
    throw new Error(
      `${what}: ${src} does not compile as a classic script (${error instanceof Error ? error.message : String(error)}); ${BUNDLE_ADVICE}`,
    );
  }
  return { file, bytes: Buffer.from(text, "utf8"), kind };
}

/**
 * Refuses the ways of writing a library's tag that could not mean what they
 * say: a module, whose imports nothing could load, and `async` or `defer`,
 * since a library always runs in its place, before the scripts after it.
 */
function refuseLoadedOtherwise(tag: FoundTag, src: string): void {
  const attribs = Object.fromEntries(tag.attribs);
  if (scriptKind(attribs) === "module")
    throw new Error(
      `${CODE_REFUSED}: ${src} is named by a module script, and a card's page loads no module; ${BUNDLE_ADVICE}`,
    );
  const late = ["async", "defer"].find((name) => Object.hasOwn(attribs, name));
  if (late)
    throw new Error(
      `${CODE_REFUSED}: leave ${late} off the script that names ${src}; a card's library runs in its place, before the scripts after it.`,
    );
}

/**
 * Keeps `bytes` at `file`, a name drawn from those bytes: a file there that
 * already holds exactly them is left alone, and anything else is replaced
 * whole, through a temporary file renamed over it, so a frame reading the
 * name never meets a copy cut short. The temporary name is no minted name,
 * so no host ever serves it.
 */
export function keepContentFile(file: string, bytes: Buffer): void {
  try {
    if (readFileSync(file).equals(bytes)) return;
  } catch {
    // Nothing kept by that name yet.
  }
  const temporary = `${file}.${randomBytes(8).toString("hex")}.partial`;
  try {
    writeFileSync(temporary, bytes);
    renameSync(temporary, file);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

/**
 * Makes a kept card file again when its own copy is gone (INF-3672). Every
 * card and every story revision keeps its own independently named copy of a
 * picture, so when one name is lost another file of the same task's folder
 * may still hold exactly its bytes - the same extension, size and SHA-256 -
 * and those bytes are kept again under the lost name. A file already at the
 * name is left alone for the caller's own checks. True when a file is there
 * now; false when nothing is and nothing identical is left, so the caller
 * says what to do instead of failing on a missing file.
 */
export function restoreKeptCopy(
  dir: string,
  file: string,
  kept: { taskId: string; sha256: string; bytes?: number },
): boolean {
  if (basename(file) !== file || !file.startsWith(`${kept.taskId}-`)) return false;
  const target = join(dir, file);
  try {
    lstatSync(target);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") return true;
  }
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const entry of entries) {
    if (
      !entry.isFile() ||
      entry.name === file ||
      !entry.name.startsWith(`${kept.taskId}-`) ||
      extname(entry.name) !== extname(file)
    )
      continue;
    let bytes: Buffer;
    try {
      const source = join(dir, entry.name);
      if (kept.bytes !== undefined && statSync(source).size !== kept.bytes) continue;
      bytes = readFileSync(source);
    } catch {
      continue;
    }
    if (createHash("sha256").update(bytes).digest("hex") !== kept.sha256) continue;
    keepContentFile(target, bytes);
    return true;
  }
  return false;
}

/**
 * The name a font's, a data file's or a library's copy is kept under: the task, then 32
 * hex of the bytes' own SHA-256, as `keepPictureFile` names a picture - so
 * the same file keeps one name in every version of a card, and a revision
 * that leaves it alone leaves its markup alone too.
 */
function contentId(taskId: string, bytes: Buffer): string {
  return `${taskId}-${createHash("sha256").update(bytes).digest("hex").slice(0, 32)}`;
}

/**
 * A demo figure's rewrite: the minted recording and its length under this
 * build's names, and under another spelling's too where the author wrote
 * that one (`@shared/codeNames`), so no path in the working copy stays.
 */
function demoRewrite(
  demo: FoundTag,
  src: string,
  durationMs: number,
  sound: boolean,
): Map<string, string> {
  const written = new Set(demo.attribs.map(([key]) => key));
  const rewrite = new Map([
    [DEMO_ATTRIBUTE, src],
    [DEMO_DURATION_ATTRIBUTE, String(durationMs)],
  ]);
  if (sound) rewrite.set(DEMO_SOUND_ATTRIBUTE, "true");
  hookAttributes("demo").forEach((attribute, i) => {
    if (!written.has(attribute)) return;
    rewrite.set(attribute, src);
    rewrite.set(hookAttributes("demo-duration")[i] as string, String(durationMs));
    if (sound) rewrite.set(hookAttributes("demo-sound")[i] as string, "true");
  });
  // Only the host says a recording has sound: an author's own mark, in any spelling, says what the file holds.
  for (const attribute of hookAttributes("demo-sound")) {
    if (written.has(attribute)) rewrite.set(attribute, String(sound));
  }
  return rewrite;
}

/** A start tag with only the named attributes rewritten (or added), every other byte of it kept. */
function rewrittenStartTag(name: string, tag: FoundTag, rewrite: Map<string, string>): string {
  const values = new Map(rewrite);
  const parts = tag.attribs.map(([key, value]) => {
    const next = values.get(key);
    values.delete(key);
    return `${key}="${escapeAttribute(next ?? value)}"`;
  });
  for (const [key, value] of values) parts.push(`${key}="${escapeAttribute(value)}"`);
  return `<${name} ${parts.join(" ")}>`;
}

function rewrittenTag(image: FoundImage, src: string, size: Sized): string {
  return rewrittenStartTag(
    "img",
    image,
    new Map([
      ["src", src],
      ["width", String(size.width)],
      ["height", String(size.height)],
    ]),
  );
}

/**
 * Verify, copy and rewrite every picture, demo recording and project font a
 * card body names. `root` is a crewmate's working copy and evidence folder,
 * or the first mate's `FirstmateCardFolders`; absent where no folder is
 * known, a body may still carry `data:` pictures, and one that names a path
 * is refused.
 *
 * Every file is verified before any is copied, so a refused card leaves
 * nothing behind; each copy is written from the bytes that were verified, so
 * a file swapped after the check is never what the captain sees.
 */
export async function verifyCardImages(
  body: string,
  root: CardPictureRoot | FirstmateCardFolders | undefined,
  /** A staging caller owns each newly minted picture/recording, including a failed write. */
  onCopy?: (file: string) => void,
): Promise<VerifiedCardBody> {
  const found = findImages(body);
  const isNamed = (image: FoundImage) => {
    const src = attribute(image, "src")?.trim() ?? "";
    return src !== "" && !isUrl(src);
  };
  if (found.misplaced.length > 0) {
    throw new Error(
      `Card demo refused: ${DEMO_ATTRIBUTE} belongs on the <figure> that holds the demo's poster, not on a <${found.misplaced[0]}>.`,
    );
  }
  if (found.nested) {
    throw new Error("Card demo refused: a demo figure cannot sit inside another demo figure.");
  }
  if (found.misplacedSounds.length > 0) {
    throw new Error(
      `${SOUND_REFUSED}: ${SOUND_ATTRIBUTE} belongs on a <figure> of its own, not on a <${found.misplacedSounds[0]}>.`,
    );
  }
  if (found.soundInside) {
    throw new Error(
      `${SOUND_REFUSED}: a sound figure stands on its own, never on or inside a demo or another sound figure.`,
    );
  }
  const sounds = found.sounds.map((tag) => {
    const src = attribute(tag, SOUND_ATTRIBUTE)?.trim() ?? "";
    if (!src || isUrl(src)) {
      throw new Error(
        `${SOUND_REFUSED}: ${SOUND_ATTRIBUTE} names the clip's file - a path in the working copy, or an absolute path in the task's evidence folder - never a URL.`,
      );
    }
    return { tag, src };
  });
  const demos = found.demos.map((demo) => {
    const src = hookValue(Object.fromEntries(demo.attribs), "demo")?.trim() ?? "";
    if (!src || isUrl(src)) {
      throw new Error(
        `Card demo refused: ${DEMO_ATTRIBUTE} names the recording's file - a path in the working copy, or an absolute path in the task's evidence folder - never a URL.`,
      );
    }
    const poster = demo.images[0];
    const image = poster === undefined ? undefined : found.images[poster];
    if (demo.images.length !== 1 || !image || !isNamed(image)) {
      throw new Error(
        `Card demo refused: the demo figure for ${src} holds exactly one <img>, its poster - a frame of the recording named by its file path - beside its <figcaption>.`,
      );
    }
    return { demo, src, poster: poster as number };
  });
  const named = found.images
    .map((image, index) => ({ image, index }))
    .filter(({ image }) => isNamed(image));
  // Each font a style sheet's @font-face names by a path, with its url() token's range in the body.
  const fonts = found.styles
    .flatMap(({ start, end }) =>
      fontFaceUrls(body.slice(start, end)).map((url) => ({
        start: start + url.start,
        end: start + url.end,
        src: url.value.trim(),
      })),
    )
    .filter(({ src }) => src !== "" && !isUrl(src));
  const data = found.data
    .map((tag) => ({ tag, src: attribute(tag, "src")?.trim() ?? "" }))
    .filter(({ src }) => src !== "" && !isUrl(src));
  const libraries = (["js", "bin"] as const).flatMap((kind) =>
    (kind === "js" ? found.code : found.binary)
      .map((tag) => ({ tag, kind, src: attribute(tag, "src")?.trim() ?? "" }))
      .filter(({ src }) => src !== "" && !isUrl(src)),
  );
  if (
    named.length === 0 &&
    fonts.length === 0 &&
    data.length === 0 &&
    sounds.length === 0 &&
    libraries.length === 0
  )
    return { body, pictures: [] };
  for (const { tag, kind, src } of libraries) if (kind === "js") refuseLoadedOtherwise(tag, src);
  if (!root) {
    throw new Error(
      sounds.length > 0
        ? `${SOUND_REFUSED}: there is no working copy here to name a sound clip from; describe it in words instead.`
        : named.length > 0
          ? "Card picture refused: there is no working copy here to name a picture from; draw the figure in the body instead."
          : fonts.length > 0
            ? "Card font refused: there is no working copy here to name a font file from; draw the body in the app's own typefaces."
            : data.length > 0
              ? `${DATA_REFUSED}: there is no working copy here to name a data file from; put the data in the body instead.`
              : `${LIBRARY_REFUSED[(libraries[0] as { kind: CardLibraryKind }).kind]}: there is no working copy here to name a file from; write the card's own code in the body instead.`,
    );
  }
  if (
    "tasks" in root
      ? root.tasks.some((task) => !isPictureTaskId(task.taskId))
      : !isPictureTaskId(root.taskId)
  ) {
    throw new Error(
      sounds.length > 0
        ? `${SOUND_REFUSED}: this task cannot keep sound clips.`
        : named.length > 0
          ? "Card picture refused: this task cannot keep pictures."
          : fonts.length > 0
            ? "Card font refused: this task cannot keep font files."
            : data.length > 0
              ? `${DATA_REFUSED}: this task cannot keep data files.`
              : `${LIBRARY_REFUSED[(libraries[0] as { kind: CardLibraryKind }).kind]}: this task cannot keep files.`,
    );
  }

  const homes = "tasks" in root ? firstmateHomes(await resolvedTasks(root)) : await ownHomes(root);
  const tooMuch = () =>
    new Error(
      `Card picture refused: a card's pictures, recordings, sound clips, fonts, data files, code and binary files may total at most ${MAX_CARD_PICTURE_BYTES / 1024 / 1024}MB; show fewer or smaller ones.`,
    );
  const verified = new Map<number, Verified>();
  let total = 0;
  for (const { image, index } of named) {
    const picture = await verifyPicture(
      attribute(image, "src")?.trim() ?? "",
      attribute(image, "alt") ?? "",
      homes,
    );
    total += picture.bytes.length;
    if (total > MAX_CARD_PICTURE_BYTES) throw tooMuch();
    verified.set(index, picture);
  }
  const recordings = new Map<number, VerifiedDemo>();
  for (const { src, poster } of demos) {
    const recording = await verifyDemo(
      src,
      (verified.get(poster) as Verified).size,
      homes,
      root.probe,
    );
    total += recording.bytes.length;
    if (total > MAX_CARD_PICTURE_BYTES) throw tooMuch();
    recordings.set(poster, recording);
  }
  // Each clip file once, however many figures name it and however its path is spelled.
  const clips = new Map<string, VerifiedSound>();
  const clipFiles = new Map<string, VerifiedSound>();
  for (const { src } of sounds) {
    if (clips.has(src)) continue;
    const file = await homes.contain(src, SOUND_REFUSED);
    let clip = clipFiles.get(file);
    if (!clip) {
      clip = await verifySound(src, homes, root.probe);
      clipFiles.set(file, clip);
      total += clip.bytes.length;
      if (total > MAX_CARD_PICTURE_BYTES) throw tooMuch();
    }
    clips.set(src, clip);
  }
  // Each font file once, however many rules name it and however its path
  // is spelled: read, counted and loaded once.
  const typefaces = new Map<string, VerifiedTypeface>();
  const files = new Map<string, VerifiedTypeface>();
  for (const { src } of fonts) {
    if (typefaces.has(src)) continue;
    const file = await homes.contain(src, TYPEFACE_REFUSED);
    let typeface = files.get(file);
    if (!typeface) {
      typeface = await readTypeface(src, file);
      files.set(file, typeface);
      total += typeface.bytes.length;
      if (total > MAX_CARD_PICTURE_BYTES) throw tooMuch();
    }
    typefaces.set(src, typeface);
  }
  await loadTypefaces([...files.values()], root.typefaceProbe);
  // Each data file once, however many scripts name it and however its path is spelled.
  const dataFiles = new Map<string, VerifiedData>();
  const dataByFile = new Map<string, VerifiedData>();
  for (const { src } of data) {
    if (dataFiles.has(src)) continue;
    const file = await homes.contain(src, DATA_REFUSED);
    let read = dataByFile.get(file);
    if (!read) {
      read = await readDataFile(src, file);
      dataByFile.set(file, read);
      total += read.bytes.length;
      if (total > MAX_CARD_PICTURE_BYTES) throw tooMuch();
    }
    dataFiles.set(src, read);
  }
  // Each library once per kind, however many scripts name it and however its path is spelled.
  const libraryFiles = new Map<string, VerifiedLibrary>();
  const libraryKey = (kind: CardLibraryKind, name: string) => `${kind}:${name}`;
  const librarySources = new Map<string, VerifiedLibrary>();
  for (const { src, kind } of libraries) {
    if (librarySources.has(libraryKey(kind, src))) continue;
    const file = await homes.contain(src, LIBRARY_REFUSED[kind]);
    let read = libraryFiles.get(libraryKey(kind, file));
    if (!read) {
      read = await readLibrary(src, file, kind, root.protectedPlaces);
      libraryFiles.set(libraryKey(kind, file), read);
      total += read.bytes.length;
      if (total > MAX_CARD_PICTURE_BYTES) throw tooMuch();
    }
    librarySources.set(libraryKey(kind, src), read);
  }

  const made = new Set<string>();
  // Each copy goes under the task its file came from, in that task's own folder.
  const place = async (file: string): Promise<CopyOwner> => {
    const owner = homes.ownerOf(file);
    if (!made.has(owner.dir)) {
      await mkdir(owner.dir, { recursive: true });
      made.add(owner.dir);
    }
    return owner;
  };
  const mint = (owner: CopyOwner) => `${owner.taskId}-${randomBytes(16).toString("hex")}`;
  // One copy per file, however many times the body names it.
  const copies = new Map<string, string>();
  const recordingCopies = new Map<string, CardDemo>();
  const groups = new Map<string, number>();
  const pictures: CardPicture[] = [];
  const edits: { start: number; end: number; text: string }[] = [];
  const clipCopies = new Map<string, string>();
  for (const { tag, src } of sounds) {
    const clip = clips.get(src) as VerifiedSound;
    let url = clipCopies.get(clip.file);
    if (!url) {
      const owner = await place(clip.file);
      const id = mint(owner);
      const file = join(owner.dir, cardMediaFileName(id, clip.kind));
      onCopy?.(file);
      await writeFile(file, clip.bytes);
      url = cardMediaUrl(id, clip.kind);
      clipCopies.set(clip.file, url);
    }
    edits.push({
      start: tag.start,
      end: tag.end,
      text: rewrittenStartTag("figure", tag, soundRewrite(url, clip.durationMs)),
    });
  }
  for (const { poster, demo } of demos) {
    const recording = recordings.get(poster) as VerifiedDemo;
    let copy = recordingCopies.get(recording.file);
    if (!copy) {
      const owner = await place(recording.file);
      const id = mint(owner);
      const { kind } = recording.read;
      const file = join(owner.dir, cardMediaFileName(id, kind));
      onCopy?.(file);
      await writeFile(file, recording.bytes);
      copy = {
        id,
        kind,
        width: recording.read.width,
        height: recording.read.height,
        durationMs: recording.read.durationMs,
        bytes: recording.bytes.length,
        sha256: createHash("sha256").update(recording.bytes).digest("hex"),
      };
      recordingCopies.set(recording.file, copy);
    }
    edits.push({
      start: demo.start,
      end: demo.end,
      text: rewrittenStartTag(
        "figure",
        demo,
        demoRewrite(demo, cardMediaUrl(copy.id, copy.kind), copy.durationMs, recording.read.sound),
      ),
    });
  }
  for (const { image, index } of named) {
    const picture = verified.get(index) as Verified;
    let id = copies.get(picture.file);
    if (!id) {
      const owner = await place(picture.file);
      id = mint(owner);
      const file = join(owner.dir, cardPictureFileName(id, picture.format.extension));
      onCopy?.(file);
      await writeFile(file, picture.bytes);
      copies.set(picture.file, id);
    }
    let group = groups.get(image.groupKey);
    if (group === undefined) {
      group = groups.size;
      groups.set(image.groupKey, group);
    }
    const recording = recordings.get(index);
    pictures.push({
      id,
      sha256: createHash("sha256").update(picture.bytes).digest("hex"),
      alt: (attribute(image, "alt") ?? "").trim(),
      width: picture.size.width,
      height: picture.size.height,
      group,
      ...(recording ? { demo: recordingCopies.get(recording.file) as CardDemo } : {}),
    });
    edits.push({
      start: image.start,
      end: image.end,
      text: rewrittenTag(image, cardPictureUrl(id, picture.format.extension), picture.size),
    });
  }
  const typefaceCopies = new Map<string, string>();
  for (const font of fonts) {
    const typeface = typefaces.get(font.src) as VerifiedTypeface;
    let url = typefaceCopies.get(typeface.file);
    if (!url) {
      const owner = await place(typeface.file);
      const id = contentId(owner.taskId, typeface.bytes);
      keepContentFile(join(owner.dir, cardTypefaceFileName(id, typeface.kind)), typeface.bytes);
      url = cardTypefaceUrl(id, typeface.kind);
      typefaceCopies.set(typeface.file, url);
    }
    edits.push({ start: font.start, end: font.end, text: `url("${url}")` });
  }
  const dataCopies = new Map<string, string>();
  for (const { tag, src } of data) {
    const read = dataFiles.get(src) as VerifiedData;
    let url = dataCopies.get(read.file);
    if (!url) {
      const owner = await place(read.file);
      const id = contentId(owner.taskId, read.bytes);
      keepContentFile(join(owner.dir, cardDataFileName(id)), read.bytes);
      url = cardDataUrl(id);
      dataCopies.set(read.file, url);
    }
    edits.push({
      start: tag.start,
      end: tag.end,
      text: rewrittenStartTag("script", tag, new Map([["src", url]])),
    });
  }
  const libraryCopies = new Map<VerifiedLibrary, string>();
  for (const { tag, src, kind } of libraries) {
    const read = librarySources.get(libraryKey(kind, src)) as VerifiedLibrary;
    let url = libraryCopies.get(read);
    if (!url) {
      const owner = await place(read.file);
      const id = contentId(owner.taskId, read.bytes);
      keepContentFile(join(owner.dir, cardLibraryFileName(id, kind)), read.bytes);
      url = cardLibraryUrl(id, kind);
      libraryCopies.set(read, url);
    }
    edits.push({
      start: tag.start,
      end: tag.end,
      text: rewrittenStartTag("script", tag, new Map([["src", url]])),
    });
  }
  edits.sort((a, b) => a.start - b.start);
  let rewritten = "";
  let cursor = 0;
  for (const edit of edits) {
    rewritten += body.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
  }
  rewritten += body.slice(cursor);
  return { body: rewritten, pictures };
}

export type KeptPicture = { id: string; src: string; width: number; height: number };

/**
 * A picture the host itself names (the startup note's hero pictures,
 * docs/release-notes.md), checked the way a crewmate's picture is - a
 * regular file within the size cap, a structurally valid PNG, JPEG or WebP -
 * and copied under `root.dir` by its own content, so the same picture keeps
 * one copy however many notes name it. Synchronous, because the startup note
 * commits before the window's first card snapshot. Undefined when the file
 * is missing or refused: the caller draws no picture.
 */
export function keepPictureFile(
  file: string,
  root: { dir: string; taskId: string },
): KeptPicture | undefined {
  if (!isPictureTaskId(root.taskId)) return undefined;
  try {
    const info = statSync(file);
    if (!info.isFile() || info.size > MAX_PICTURE_BYTES) return undefined;
    const bytes = readFileSync(file);
    const read = readPicture(bytes);
    if (!read) return undefined;
    const id = `${root.taskId}-${createHash("sha256").update(bytes).digest("hex").slice(0, 32)}`;
    const extension = read.format.extension;
    const copy = join(root.dir, cardPictureFileName(id, extension));
    if (!existsSync(copy)) {
      mkdirSync(root.dir, { recursive: true });
      writeFileSync(copy, bytes);
    }
    return { id, src: cardPictureUrl(id, extension), ...read.size };
  } catch {
    return undefined;
  }
}
