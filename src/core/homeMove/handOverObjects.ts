import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { git } from "../workspace/git";
import { lacking, NO_LAZY_FETCH } from "../workspace/localFetch";

/**
 * The objects a handed-over working copy names beside its commit and its
 * index's tree (docs/devices.md, "The work already there"). A re-link copies
 * the worktree's own folder whole, and git's cleanup in the project follows
 * every object the index in it names: one that stayed in the service's clone
 * stops the cleanup with "unable to read", which then starts over at the next
 * commit or fetch and leaves a partial pack each time.
 */

/**
 * What the copy's index names past its commit's own files, as git's cleanup
 * lists it: staged files and folders, files marked to be added later, and
 * each version of a conflict since resolved, which no tree holds. One the
 * copy's repository lacks is listed too, after a `?` that is dropped here.
 */
async function indexObjects(copy: string): Promise<string[]> {
  const listed = await git(
    copy,
    [
      "rev-list",
      "--objects",
      "--no-object-names",
      "--missing=print",
      // Read before --indexed-objects, which else adds every other worktree's index at once.
      "--single-worktree",
      "--indexed-objects",
      "--not",
      "HEAD^{tree}",
    ],
    { env: NO_LAZY_FETCH },
  );
  return listed.split("\n").flatMap((line) => (line ? [line.replace(/^\?/, "")] : []));
}

/**
 * Each commit the copy's history log names, read from its file: git's own
 * readers of the log stop at, or leave out, a commit that is not there.
 */
function historyObjects(admin: string): string[] {
  const log = join(admin, "logs", "HEAD");
  if (!existsSync(log)) return [];
  const named = new Set<string>();
  for (const line of readFileSync(log, "utf8").split("\n"))
    for (const object of /^([0-9a-f]{40,64}) ([0-9a-f]{40,64}) /.exec(line)?.slice(1) ?? [])
      if (!/^0+$/.test(object)) named.add(object);
  return [...named];
}

/** Every object the copy's index and history log name; `index` holds those git's cleanup stops without. */
export async function namedObjects(
  copy: string,
  admin: string,
): Promise<{ index: string[]; all: string[] }> {
  const index = await indexObjects(copy);
  return { index, all: [...index, ...historyObjects(admin)] };
}

/**
 * Fetches into `project` those of `objects` it lacks and `from` holds, each
 * with all it reaches, and answers those it still lacks. No ref is written:
 * the copy's index and log are what keep them. Protocol v2 is asked for as
 * in `localFetch`, since most of them are on no ref of `from` either.
 */
export async function bringObjects(
  project: string,
  from: string,
  objects: readonly string[],
): Promise<string[]> {
  const missing = await lacking(project, objects);
  const nowhere = new Set(await lacking(from, missing));
  const held = missing.filter((object) => !nowhere.has(object));
  if (!held.length) return missing;
  await git(
    project,
    [
      "-c",
      "protocol.version=2",
      "fetch",
      "--quiet",
      "--no-tags",
      "--no-write-fetch-head",
      "--no-recurse-submodules",
      "--no-auto-maintenance",
      // With its list on stdin, a person's fetch.pruneTags would delete every tag `from` lacks.
      "--no-prune",
      "--no-prune-tags",
      "--stdin",
      from,
    ],
    { input: held.map((object) => `${object}\n`).join("") },
  );
  return lacking(project, missing);
}

/**
 * Brings into `project` what the copy's index and history log name, before
 * a re-link puts them there. An index object the copy's own clone lacks
 * throws, since the project's cleanup would stop at it; a log's commit the
 * clone lacks is let be, as git only warns of one.
 */
export async function carryNamed(copy: string, admin: string, project: string): Promise<void> {
  const { index, all } = await namedObjects(copy, admin);
  const left = new Set(await bringObjects(project, copy, all));
  const lost = index.find((object) => left.has(object));
  if (lost) throw new Error(`its index names ${lost}, which its clone does not hold`);
}
