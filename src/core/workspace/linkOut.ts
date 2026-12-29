import { basename, dirname, join, resolve } from "node:path";
import { readdir, readlink, realpath } from "../plainFs";
import { inside } from "./projectReads";

const DEPENDENCIES = "node_modules";

/**
 * Why the app ran no install through such a link. `installSaid` gives it a line
 * of its own: a failed install's line says the crewmate can run it itself.
 */
// i18n-exempt: a reason `installSaid` matches and words from the catalog (installText.ts)
export const NODE_MODULES_LEADS_OUT = "node_modules links to a folder outside this working copy";

/**
 * Where a link ends, or would once its target exists: the clean at a task's
 * close deletes what some links inside a copy lead to, such as a workspace
 * command's build output, so a missing target alone says nothing.
 */
async function whereItLeads(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (caught) {
    const parent = dirname(path);
    if ((caught as NodeJS.ErrnoException).code !== "ENOENT" || parent === path) throw caught;
    const at = join(await whereItLeads(parent), basename(path));
    const target = await readlink(at).catch(() => null);
    return target === null ? at : whereItLeads(resolve(dirname(at), target));
  }
}

/**
 * The first link found in a working copy's dependency folders - a
 * `node_modules` at any depth, itself a link or holding one - that leads
 * outside the copy, or null when none does. A package manager writes and
 * deletes through such a link. A link that cannot be followed counts as
 * leading out; a folder that cannot be read throws.
 *
 * It reads the disk and not git's listing: git collapses an ignored folder
 * into one line, so a link further down never shows there.
 */
export async function linkOutOf(copy: string): Promise<string | null> {
  const root = await realpath(copy);
  let found: string | null = null;
  const walk = async (dir: string, dependencies: boolean): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true });
    await Promise.all(
      entries.map(async (entry) => {
        if (found !== null) return;
        const path = join(dir, entry.name);
        const within = dependencies || entry.name === DEPENDENCIES;
        // A Windows junction reads as a link here, never as a folder.
        if (entry.isSymbolicLink()) {
          if (!within) return;
          const end = await whereItLeads(path).catch(() => null);
          if (end === null || !inside(root, end)) found ??= path;
        } else if (entry.isDirectory() && entry.name !== ".git") {
          await walk(path, within);
        }
      }),
    );
  };
  await walk(root, false);
  return found;
}
