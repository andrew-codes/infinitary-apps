import { basename, join, relative, sep } from "node:path";
import { lstat, open, readdir } from "../plainFs";
import { git } from "./git";
import { hasAttribute } from "./macFiles";

/**
 * The folders under a task's working copy or temporary folder that the tool
 * which made them says it can make again. Only a tool's own mark counts,
 * never a folder's name or age, so a build no tool marked stays:
 *
 * - `CACHEDIR.TAG` with its standard first line (bford.info/cachedir), which
 *   SwiftPM, Cargo, Gradle, pytest and others write;
 * - on a Mac, the attribute Xcode's build system sets on the folders its own
 *   clean may delete;
 * - `node_modules/.cache`, the folder JavaScript tools share for caches.
 *
 * A Python environment stays although uv marks it: nothing makes it again
 * until someone runs its install.
 */

// i18n-exempt: the standard first line of a CACHEDIR.TAG file, never shown to a person
const SIGNATURE = "Signature: 8a477f597d28d172789f06886806bc55";
const XCODE_MARK = "com.apple.xcode.CreatedByBuildSystem";

/** A folder whose tool marks it, and the checkout it is in, if any. */
type Marked = { dir: string; checkout: string | null };

async function signed(tag: string): Promise<boolean> {
  const file = await open(tag, "r").catch(() => null);
  if (!file) return false;
  try {
    const head = Buffer.alloc(SIGNATURE.length);
    const { bytesRead } = await file.read(head, 0, head.length, 0);
    return bytesRead === head.length && head.toString("latin1") === SIGNATURE;
  } finally {
    await file.close();
  }
}

async function marked(
  dir: string,
  checkout: string | null,
  platform: NodeJS.Platform,
  found: Marked[],
): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const names = new Set(entries.map((entry) => entry.name));
  const within = names.has(".git") ? dir : checkout;
  for (const entry of entries) {
    // A link is never followed: `isDirectory` answers for the link itself.
    if (!entry.isDirectory() || entry.name === ".git") continue;
    const child = join(dir, entry.name);
    if (basename(dir) === "node_modules") {
      if (entry.name === ".cache") found.push({ dir: child, checkout: within });
      continue;
    }
    const inside = new Set(await readdir(child).catch(() => [] as string[]));
    const cache =
      !inside.has(".git") &&
      !inside.has("pyvenv.cfg") &&
      ((inside.has("CACHEDIR.TAG") && (await signed(join(child, "CACHEDIR.TAG")))) ||
        (platform === "darwin" && hasAttribute(child, XCODE_MARK)));
    if (cache) found.push({ dir: child, checkout: within });
    else await marked(child, within, platform, found);
  }
}

/** Whether git, asked in the checkout, knows nothing of the folder: no tracked file in it, and no untracked one git would show. */
async function unknownToGit({ dir, checkout }: Marked): Promise<boolean> {
  if (!checkout) return true;
  const pathspec = `:(literal)${relative(checkout, dir).split(sep).join("/")}`;
  try {
    const tracked = await git(checkout, ["ls-files", "-z", "--", pathspec]);
    if (tracked !== "") return false;
    const status = ["status", "--porcelain", "--untracked-files=all", "--", pathspec];
    return (await git(checkout, status)) === "";
  } catch {
    return false;
  }
}

/**
 * Whether the folder holds something its tool did not make: a mounted
 * volume, or a linked working copy, whose `.git` is a file and which a crew
 * may keep in an ignored folder. A cache's own downloads are whole clones,
 * whose `.git` is a folder. A folder that cannot be read counts as holding.
 */
async function holdsMore(dir: string, volume: number): Promise<boolean> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => null);
  if (!entries) return true;
  for (const entry of entries) {
    if (entry.name === ".git" && entry.isFile()) return true;
    if (!entry.isDirectory()) continue;
    const child = join(dir, entry.name);
    const stat = await lstat(child).catch(() => null);
    if (stat?.dev !== volume || (await holdsMore(child, volume))) return true;
  }
  return false;
}

/** Every marked cache under `root`, never `root` itself, that git has no part in and that holds nothing else. */
export async function markedCaches(root: string, platform: NodeJS.Platform): Promise<string[]> {
  const volume = (await lstat(root).catch(() => null))?.dev;
  if (volume === undefined) return [];
  const found: Marked[] = [];
  await marked(root, null, platform, found);
  const caches: string[] = [];
  for (const each of found) {
    if (!(await holdsMore(each.dir, volume)) && (await unknownToGit(each))) caches.push(each.dir);
  }
  return caches;
}
