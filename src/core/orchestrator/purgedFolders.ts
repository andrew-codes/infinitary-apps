import { join } from "node:path";
import { removeUnlocking } from "../removePastRefusals";
import type { SettingsStore } from "../storage/settingsStore";

/**
 * Node's own retries, with its growing delay, of a removal that met a file
 * written between reading a folder and removing it (ENOTEMPTY, EBUSY): a
 * write the wait below did not cover, such as a sidecar stamp a session
 * queued before it closed.
 */
const REMOVAL_RETRIES = 3;

/** A purged task's folder, and the close of the session the purge let go of in it. */
export type PurgedFolder = { taskId: string; dir: string; closed?: Promise<void> };

/**
 * The purged tasks whose folder a session the purge let go of may still
 * write into, in the settings table so a quit keeps them: each is held from
 * the purge until a removal after its session's close, since a session
 * still closing when the app quits leaves what it wrote after the purge's
 * removal in a folder no task's record names (`removeLeftPurgedFolders`).
 */
export class PurgedFolderHolds {
  constructor(
    private readonly settings: Pick<SettingsStore, "getPurgedTaskFolders" | "setPurgedTaskFolders">,
  ) {}

  held(): string[] {
    return this.settings.getPurgedTaskFolders();
  }

  hold(taskIds: readonly string[]): void {
    if (taskIds.length === 0) return;
    this.settings.setPurgedTaskFolders([...new Set([...this.held(), ...taskIds])]);
  }

  release(taskId: string): void {
    const held = this.held();
    if (held.includes(taskId))
      this.settings.setPurgedTaskFolders(held.filter((held) => held !== taskId));
  }
}

/**
 * Removes each purged task's folder once the session the purge let go of in
 * it has closed. A closing session still writes into its folder - its
 * record's last copy (`ClaudeRollingSession.retire`), a Pi session's last
 * lines - so a removal under that write failed with ENOTEMPTY, or the write
 * made the folder again after it. The closes and `others` (each completion
 * follower's stop, `CrewSessions.releases`) get `boundMs` together; a session
 * still closing then has its folder removed as it stands and again once it
 * closes. Every other folder is tried, so one refusal never leaves the rest;
 * the answer is the refusals, in order. Each folder with a session stays in
 * `holds` until a removal after that session's close.
 */
export async function removePurgedFolders(
  folders: readonly PurgedFolder[],
  others: Iterable<Promise<void>>,
  boundMs: number,
  holds?: Pick<PurgedFolderHolds, "hold" | "release">,
): Promise<unknown[]> {
  holds?.hold(folders.flatMap((folder) => (folder.closed ? [folder.taskId] : [])));
  const closed = new Set<PurgedFolder>();
  const closes = folders.flatMap((folder) =>
    folder.closed
      ? [
          // A close that fails still ends its session's writes.
          ended(folder.closed).then(() => {
            closed.add(folder);
          }),
        ]
      : [],
  );
  await within([...closes, ...others], boundMs);
  const refusals: unknown[] = [];
  for (const folder of folders) {
    const close = folder.closed;
    if (close && !closed.has(folder)) {
      // A session may never close, as a Pi run held in a callback does, so
      // its folder goes now as far as it can and again once it closes.
      void removeFolder(folder.dir)
        .catch(() => {})
        .then(() => ended(close))
        .then(() => removeFolder(folder.dir))
        .then(() => holds?.release(folder.taskId))
        .catch((caught: unknown) => {
          console.warn(
            "[crew] a purged task's folder stays held for the next start after its session closed:",
            caught,
          );
        });
      continue;
    }
    const removed = await removeFolder(folder.dir).then(
      () => true,
      (caught: unknown) => {
        refusals.push(caught);
        return false;
      },
    );
    if (removed && close) holds?.release(folder.taskId);
  }
  return refusals;
}

/**
 * At a start, removes the folder of each purged task a quit left held: no
 * session of this run writes there. A held task that still has its record,
 * as after a quit during the purge's wait, keeps its folder, and a folder
 * that refuses stays held for the next start. A folder nothing held stays
 * whatever record it lacks, since a start never guesses what a folder is.
 */
export async function removeLeftPurgedFolders(
  crewmatesDir: string,
  holds: PurgedFolderHolds,
  hasRecord: (taskId: string) => boolean,
): Promise<void> {
  for (const taskId of holds.held()) {
    if (!hasRecord(taskId)) {
      try {
        await removeFolder(join(crewmatesDir, taskId));
      } catch (caught) {
        console.warn(
          "[crew] a purged task's folder a quit left stays held for the next start:",
          caught,
        );
        continue;
      }
    }
    holds.release(taskId);
  }
}

async function removeFolder(dir: string): Promise<void> {
  const refusals = await removeUnlocking(dir, { maxRetries: REMOVAL_RETRIES });
  if (refusals.length > 0) throw refusals[0];
}

function ended(close: Promise<void>): Promise<void> {
  return close.then(
    () => {},
    () => {},
  );
}

function within(pending: readonly Promise<unknown>[], boundMs: number): Promise<void> {
  if (pending.length === 0) return Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, boundMs);
  });
  return Promise.race([Promise.allSettled(pending).then(() => {}), bound]).finally(() =>
    clearTimeout(timer),
  );
}
