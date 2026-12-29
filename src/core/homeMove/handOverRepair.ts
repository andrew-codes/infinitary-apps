import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { writePrivate } from "../devices/identity";
import { pathExists, rm, rmdir } from "../plainFs";
import { bringKeptFiles, KEPT_FILES_DIR, readKeptIndex } from "../tasks/keptFilesFolder";
import { lacking } from "../workspace/localFetch";
import { worktreeAdmin } from "../workspace/worktreeLink";
import { arriveNeeds } from "./arriving";
import { handedOverDir, madeSinceOf } from "./handOver";
import { HandOverJournal } from "./handOverJournal";
import { bringObjects, namedObjects } from "./handOverObjects";
import { joinNeeds } from "./joinHere";
import { MOVED_AWAY_DIR } from "./record";

/** In a move's folder of `moved-away/`, once the copies it handed over were looked at. */
export const COPIES_CHECKED_FILE = "copies-checked.json";

const reposOf = (homeData: string, move: string) =>
  join(homeData, MOVED_AWAY_DIR, move, "work", "repos");

/** Whether the clones `move`'s hand-over set aside may still hold objects a working copy lacks: its look (`repairHandedOver`) has not finished. */
export function repairNeeds(homeData: string, move: string): boolean {
  return (
    existsSync(reposOf(homeData, move)) &&
    !existsSync(join(homeData, MOVED_AWAY_DIR, move, COPIES_CHECKED_FILE))
  );
}

/**
 * Finishes hand-overs that left objects behind (docs/devices.md, "The work
 * already there"): a version before `carryNamed` re-linked copies without
 * them, so what each copy in the work folder names and its project lacks is
 * brought from the clones the hand-over set aside, or left in the work
 * folder for a copy still on one. Each hand-over is looked at once, at the
 * first mate's first start after it, or at the work run's where that first
 * mate has since left (`setAsideOnWork`); a look that fails is taken again at
 * the next start.
 */
export async function repairHandedOver(
  homeData: string,
  log: (line: string) => void,
): Promise<void> {
  const away = join(homeData, MOVED_AWAY_DIR);
  const work = join(homeData, "work");
  const moves = entries(away).filter((move) => repairNeeds(homeData, move));
  if (!moves.length) return;
  const asides = moves.map((move) => reposOf(homeData, move));
  const clones = [...asides, join(work, "repos")].flatMap((repos) =>
    entries(repos).flatMap((name) =>
      // A clone is bare, or keeps its git folder in `.git`; anything else there is no repository.
      [join(repos, name), join(repos, name, ".git")].filter((dir) => existsSync(join(dir, "HEAD"))),
    ),
  );
  let failed = false;
  for (const id of entries(join(work, "worktrees"))) {
    const copy = join(work, "worktrees", id);
    const admin = await worktreeAdmin(copy);
    if (!admin || !existsSync(admin)) continue;
    try {
      const missing = await lacking(copy, (await namedObjects(copy, admin)).all);
      if (!missing.length) continue;
      let left = missing;
      let unread: unknown;
      for (const clone of clones) {
        if (!left.length) break;
        // One clone that cannot be read, such as one cut short, hides none of the others.
        left = await bringObjects(copy, clone, left).catch((caught: unknown) => {
          unread ??= caught;
          return left;
        });
      }
      log(
        // i18n-exempt: a line of the log, never shown
        `brought ${missing.length - left.length} of the ${missing.length} object(s) the working copy of ${id} names and its project lacked`,
      );
      if (left.length && unread) throw unread;
    } catch (caught) {
      failed = true;
      // i18n-exempt: a line of the log, never shown
      log(`could not check what the working copy of ${id} names: ${String(caught)}`);
    }
  }
  if (failed) return;
  for (const move of moves)
    writePrivate(join(away, move, COPIES_CHECKED_FILE), `${JSON.stringify({ at: Date.now() })}\n`);
}

/**
 * Brings the working files an earlier version's hand-over set aside with the
 * work into the first mate's own Kept working files folder, where Settings
 * lists them and the chosen time and a Remove reach them
 * (docs/task-retention.md, "Keeping working files longer"). Looked at on each
 * of the first mate's starts, which finds nothing once they came; a
 * hand-over that may still be taken back keeps its own until it settled.
 *
 * No pass over words from outside read them while they were aside, and it may
 * have settled their tasks since, so `readAgain` hears each task first.
 *
 * The spent index and every folder left empty are deleted then: an old copy
 * the person already removed held these files alone, and Settings would list
 * it again for what is left.
 */
export async function bringKeptAside(
  homeData: string,
  readAgain: (taskId: string) => void,
  log: (line: string) => void,
): Promise<void> {
  for (const move of entries(join(homeData, MOVED_AWAY_DIR))) {
    const old = join(homeData, MOVED_AWAY_DIR, move);
    const from = join(old, "work", KEPT_FILES_DIR);
    const handedOver = handedOverDir(homeData, move);
    const spent = join(handedOver, KEPT_FILES_DIR);
    if (!(await pathExists(from))) continue;
    if ((await joinNeeds(homeData, move)) || (await arriveNeeds(join(homeData, "work"), move)))
      continue;
    try {
      for (const { taskId } of readKeptIndex(from).values()) readAgain(taskId);
      const came = bringKeptFiles(
        from,
        join(homeData, KEPT_FILES_DIR),
        spent,
        // Nothing takes these steps back: the next start finishes what a stop or a failure left.
        new HandOverJournal([], () => {}, madeSinceOf(homeData, move)),
      );
      // i18n-exempt: a line of the log, never shown
      if (came) log(`brought ${came} kept folder(s) an earlier hand-over set aside`);
      await rm(spent, { recursive: true, force: true });
      await dropEmptied(handedOver, old);
      await dropEmptied(from, old);
    } catch (caught) {
      // i18n-exempt: a line of the log, never shown
      log(`could not finish bringing the kept files a hand-over set aside: ${String(caught)}`);
    }
  }
}

/** Deletes `dir`, then each folder above it up to `top`, until one still holds something, which `rmdir` refuses. */
async function dropEmptied(dir: string, top: string): Promise<void> {
  for (let at = dir; ; at = dirname(at)) {
    const went = await rmdir(at).then(
      () => true,
      () => false,
    );
    if (!went || at === top) return;
  }
}

function entries(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}
