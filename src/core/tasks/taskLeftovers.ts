import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileSizeWords } from "@shared/attachments";
import { type Said, said } from "@shared/i18n/said";
import { CAPTAIN_WORDS_FILE, CAPTAIN_WORDS_NEXT_FILE } from "../paths";
import { lstat, mkdir, readdir } from "../plainFs";
import { makeWritable, removeUnlocking, renameUnlocking } from "../removePastRefusals";
import {
  OLDER_TEMP_MARKER_NAME,
  ownedTempUnsafe,
  TEMP_DIR_NAME,
  TEMP_MARKER_NAME,
} from "./taskTemp";

/**
 * What the app keeps in a task's folder for itself, never removed here:
 * the session record (D2), the host's copies of card pictures, card body
 * files, the source cards a brief named, a placed conversation's state,
 * panel captures, what its close could not stop (`leftovers.json`,
 * docs/leftover-programs.md) and the record of a container still standing,
 * which goes with that container and can name the only copy of the task's
 * work (`environment.json`, docs/worker-environments.md). Everything else in the folder is the crewmate's.
 */
export const APP_KEPT_PARTS: ReadonlySet<string> = new Set([
  "sessions",
  "cards",
  "card-bodies",
  "source-cards",
  "placed",
  "captures",
  "leftovers.json",
  "environment.json",
]);

/**
 * What the app itself derives in a task's folder and never keeps past the
 * week, whatever the person chose: the completions journal its follower
 * reads (with SQLite's sidecars), the task browser's last page, the
 * registered stops and the captain's words the merge question last read
 * (with the file their next words are written to).
 * Nobody reads them as working files.
 */
export const NEVER_KEPT_PARTS: ReadonlySet<string> = new Set([
  "completions.sqlite",
  "completions.sqlite-wal",
  "completions.sqlite-shm",
  "browser.json",
  "stops.json",
  CAPTAIN_WORDS_FILE,
  CAPTAIN_WORDS_NEXT_FILE,
]);

/**
 * The names in a task's folder that are leftovers, sorted: everything but
 * the parts the app keeps, and never a provisioned temporary folder that
 * still holds a volume, which the close-time pass retries so a recursive
 * delete or a move never enters the volume. Empty when the folder is
 * missing or is itself a link.
 */
export async function leftoverNames(
  folder: string,
  keptParts: ReadonlySet<string>,
): Promise<string[]> {
  const stat = await lstat(folder).catch(() => undefined);
  if (!stat?.isDirectory()) return [];
  const names = (await readdir(folder)).filter((name) => !keptParts.has(name)).sort();
  if (names.length === 0) return [];
  const tempUnsafe = names.includes(TEMP_DIR_NAME) && (await ownedTempUnsafe(folder));
  return names.filter(
    (name) =>
      !tempUnsafe ||
      (name !== TEMP_DIR_NAME && name !== TEMP_MARKER_NAME && name !== OLDER_TEMP_MARKER_NAME),
  );
}

/**
 * Moves these names out of the folder, one rename apiece, into one folder
 * in the trash and deletes it in the background; a name that cannot be
 * moved is removed in place, and what in it refuses is thrown once the rest
 * of it is gone. Answers their bytes, links counted as links.
 */
export async function trashParts(
  folder: string,
  names: readonly string[],
  trashDir: string,
  taskId: string,
  deleteInBackground: (dir: string) => void,
): Promise<number> {
  if (names.length === 0) return 0;
  let bytes = 0;
  for (const name of names) bytes += await sizeOf(join(folder, name));
  // A name leaves a folder only while that folder can be written.
  await makeWritable(folder);
  const aside = join(trashDir, `${taskId}-files-${randomUUID().slice(0, 8)}`);
  const movable = await mkdir(aside, { recursive: true }).then(
    () => true,
    () => false,
  );
  for (const name of names) {
    const from = join(folder, name);
    const moved =
      movable &&
      (await renameUnlocking(from, join(aside, name)).then(
        () => true,
        () => false,
      ));
    if (moved) continue;
    const refusals = await removeUnlocking(from);
    if (refusals.length > 0) throw refusals[0];
  }
  if (movable) deleteInBackground(aside);
  return bytes;
}

/** Removes only leftovers, never following a link, through the folder's own writer. */
export async function removeTaskLeftovers(
  folder: string,
  trashDir: string,
  taskId: string,
  keptParts: ReadonlySet<string>,
  deleteInBackground: (dir: string) => void,
): Promise<{ removedFiles: string[]; bytes: number }> {
  const names = await leftoverNames(folder, keptParts);
  if (names.length === 0) return { removedFiles: [], bytes: 0 };
  const bytes = await trashParts(folder, names, trashDir, taskId, deleteInBackground);
  return { removedFiles: names, bytes };
}

/** The bytes under a path, its links counted as links and never followed. */
export async function sizeOf(path: string): Promise<number> {
  const stat = await lstat(path).catch(() => undefined);
  if (!stat) return 0;
  if (!stat.isDirectory()) return stat.size;
  let total = 0;
  const entries = await readdir(path).catch(() => [] as string[]);
  for (const entry of entries) total += await sizeOf(join(path, entry));
  return total;
}

/**
 * "leftover files removed: the evidence folder and 2 other things its
 * crewmate left, 1.4 GB", as a fact the record words in the reader's language.
 */
export function removedSaid(names: readonly string[], bytes: number): Said {
  const others = names.filter((name) => name !== "evidence").length;
  const size = fileSizeWords(bytes);
  if (!names.includes("evidence"))
    return said("recordNoteTaskLeftoversRemoved", { count: others, size });
  return others > 0
    ? said("recordNoteTaskLeftoversRemovedEvidenceAnd", { count: others, size })
    : said("recordNoteTaskLeftoversRemovedEvidence", { size });
}
