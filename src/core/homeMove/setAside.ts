import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import * as m from "@shared/i18n/messages.generated";
import { failureLine } from "@shared/i18n/saidError";
import {
  SET_ASIDE_ORDER,
  SET_ASIDE_REFUSAL_CHARS,
  type SetAsideAnswer,
  type SetAsideThere,
  setAsideMoveSchema,
  setAsideOrders,
} from "@shared/setAside";
import { cutText } from "@shared/textCut";
import { hostEnv } from "../hostEnv";
import { lstat, mkdir, pathExists, readdir, rename } from "../plainFs";
import { hostPlatform } from "../platform";
import { removeUnlocking } from "../removePastRefusals";
import { KEPT_FILES_DIR } from "../tasks/keptFilesFolder";
import { sizeOf } from "../tasks/taskLeftovers";
import { keptRoot } from "../tasks/taskStops";
import { atUtilityQos } from "../utilityQos";
import { arriveNeeds } from "./arriving";
import { repairHandedOver, repairNeeds } from "./handOverRepair";
import { joinNeeds } from "./joinHere";
import { signInsNeed } from "./leavingSignIns";
import { cleansSetAside } from "./outsideWordsSetAside";
import { pendingNeeds } from "./pendingMove";
import { firstMateLivesIn, HOME_MOVING, MOVED_AWAY_DIR } from "./record";

const execFileAsync = promisify(execFile);

/** How long a read waits for sizes still being measured: most folders take under a second, one of 800,000 files about a minute. */
const MEASURE_WAIT_MS = 5_000;

/** In a set-aside folder: a returned home's way to the home that took over, read as long as that home lives (`StepDownWatch`). */
const JOINED_DIR = "joined";
const WORK_DIR = "work";
/**
 * In a set-aside work folder, what a person asked to keep: working files
 * (docs/task-retention.md, "Keeping working files longer") and background
 * jobs (docs/leftover-programs.md, "A job the captain asked to keep"). Only a
 * hand-over by an earlier version set either aside, and a copy here can be
 * the only one.
 */
const ASKED_TO_KEEP = [KEPT_FILES_DIR, keptRoot("tasks")];

/** Whose computer the folder is on, as the process that lists it knows. */
export type SetAsideHost = {
  /** The takeover that made the first mate living here, whose `joined` folder it still reads; null for none. */
  takeOver: () => string | null;
  /** The key of the home the work here runs for; null where the first mate itself lists its own folders. */
  homeKey: () => string | null;
};

/**
 * Whether anything may still read `move`'s set-aside folder or put it back:
 * a join or an arrive that can still be undone, a move whose destination has
 * not answered, clones a working copy may still lack objects of, or sign-ins
 * the computer it left has not taken yet. Each owner says its own part. Once
 * none does, none will again: every later move or join names a folder of its own.
 */
export async function setAsideNeeded(
  homeData: string,
  move: string,
  homeKey: string | null,
): Promise<boolean> {
  const workDir = join(homeData, WORK_DIR);
  return (
    pendingNeeds(join(homeData, HOME_MOVING), move) ||
    repairNeeds(homeData, move) ||
    (await joinNeeds(homeData, move)) ||
    (await arriveNeeds(workDir, move)) ||
    (await signInsNeed(workDir, move, homeKey))
  );
}

const names = (dir: string): Promise<string[]> => readdir(dir).catch(() => []);

/** When the folder was made, which a later rename into it does not move; its last change where the disk keeps no such time; null once it is gone. */
async function asideAt(dir: string): Promise<number | null> {
  const stat = await lstat(dir).catch(() => null);
  return stat && Math.round(stat.birthtimeMs || stat.mtimeMs);
}

/** What a removed folder is called in the trash until it is deleted. */
const TRASH_PREFIX = "set-aside-";

/** The whole folder, as `join` reads it. */
const WHOLE = ".";

/** Whether a folder holds anything; one that is there and cannot be read may, so it counts. */
const holdsAny = (dir: string): Promise<boolean> =>
  readdir(dir).then(
    (inside) => inside.length > 0,
    (caught: NodeJS.ErrnoException) => caught.code !== "ENOENT",
  );

/**
 * What a removal takes from `move`'s folder, by place in it: the whole
 * folder, or everything beside what stays, which is the `joined` folder the
 * first mate living here still reads after a takeover and what a person
 * asked to keep that an earlier version's hand-over set aside with the work.
 */
async function removable(aside: string, move: string, takeOver: string | null): Promise<string[]> {
  const inside = await names(aside);
  const joinedStays = move === takeOver && inside.includes(JOINED_DIR);
  const kept: string[] = [];
  for (const name of ASKED_TO_KEEP)
    if (await holdsAny(join(aside, WORK_DIR, name))) kept.push(name);
  if (!joinedStays && kept.length === 0) return inside.length > 0 ? [WHOLE] : [];
  const inWork = kept.length > 0 ? await names(join(aside, WORK_DIR)) : [];
  return inside.flatMap((name) => {
    if (joinedStays && name === JOINED_DIR) return [];
    if (kept.length === 0 || name !== WORK_DIR) return [name];
    return inWork.filter((inner) => !kept.includes(inner)).map((inner) => join(name, inner));
  });
}

/** `du -sk`'s sizes added up, in bytes; null when it printed none. */
function duBytes(stdout: string): number | null {
  const kib = stdout.split("\n").flatMap((line) => /^\d+/.exec(line)?.[0] ?? []);
  return kib.length === 0 ? null : kib.reduce((sum, each) => sum + Number(each), 0) * 1024;
}

/** The space these paths take on disk, from `du` below the UI where there is one: one folder may hold hundreds of thousands of files. */
async function spaceOf(paths: readonly string[]): Promise<number> {
  if (paths.length === 0) return 0;
  if (hostPlatform() !== "win32") {
    const { file, args } = atUtilityQos("du", ["-skx", "--", ...paths]);
    // A file it could not read makes `du` fail after it printed the rest, which is still the answer.
    const { stdout } = await execFileAsync(file, args, { env: hostEnv() }).catch(
      (caught: { stdout?: string }) => ({ stdout: caught.stdout ?? "" }),
    );
    const bytes = duBytes(stdout);
    if (bytes !== null) return bytes;
  }
  let bytes = 0;
  for (const path of paths) bytes += await sizeOf(path);
  return bytes;
}

/** A folder's space, null until `measured`. */
type Size = { bytes: number | null; measured: Promise<void> };

/**
 * The folders moves and joins set aside on this computer, and their removal
 * (docs/devices.md, "What a move set aside"): only on the person's Remove,
 * and never one `setAsideNeeded` names. A removal renames what goes into the
 * trash folder and deletes it in the background, so a quit part way leaves
 * the rest to the next start's sweep of the trash.
 */
export class SetAsideFolders {
  /** Each folder's size once measured, for as long as this run lasts. */
  private readonly sizes = new Map<string, Size>();

  constructor(
    private readonly options: SetAsideHost & {
      /** The app's main data folder, which holds `moved-away/`. */
      homeData: string;
      trashDir: string;
      /** Deletes a folder in the trash and answers what in it refused (`WorkspaceService.deleteInBackground`). */
      deleteInBackground: (dir: string) => Promise<unknown[]>;
    },
  ) {}

  /** Each set-aside folder with something to remove, newest first; a size not measured in time is null, and a later read has it. */
  async list(): Promise<SetAsideThere[]> {
    const away = join(this.options.homeData, MOVED_AWAY_DIR);
    const found: { move: string; size: Size }[] = [];
    for (const move of await names(away)) {
      if (!setAsideMoveSchema.safeParse(move).success) continue;
      const parts = await this.parts(move);
      if (parts.length > 0) found.push({ move, size: this.sizeOf(move, parts) });
    }
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.all(found.map(({ size }) => size.measured)),
      new Promise((resolve) => {
        timer = setTimeout(resolve, MEASURE_WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
    const folders = found.map(async ({ move, size }) => {
      const at = await asideAt(join(away, move));
      // Another window removed it while its size was measured.
      if (at === null) return [];
      const record = await pathExists(join(away, move, "firstmate.db"));
      return [{ move, at, bytes: size.bytes, record, needed: await this.needed(move) }];
    });
    return (await Promise.all(folders)).flat().sort((a, b) => b.at - a.at);
  }

  /**
   * Removes one folder's parts for good; refused while anything still needs
   * it, and nothing to do once it is gone. The answer is what refused, once
   * the rest is deleted, since Remove says it; what refused in the trash
   * stays there for the next start's sweep.
   */
  async remove(move: string): Promise<unknown[]> {
    const aside = join(this.options.homeData, MOVED_AWAY_DIR, setAsideMoveSchema.parse(move));
    if (await this.needed(move)) throw new Error(m.settingsGeneralSetAsideNeededError());
    const parts = await this.parts(move);
    this.sizes.delete(move);
    if (parts.length === 0) return [];
    const trash = join(this.options.trashDir, `${TRASH_PREFIX}${randomUUID().slice(0, 8)}`);
    await mkdir(trash, { recursive: true });
    const refusals: unknown[] = [];
    try {
      for (const [index, part] of parts.entries()) {
        const from = join(aside, part);
        // Windows refuses to rename a folder holding an open file; what can go still goes.
        await rename(from, join(trash, String(index))).catch(async () =>
          refusals.push(...(await removeUnlocking(from))),
        );
      }
    } finally {
      refusals.push(...(await this.options.deleteInBackground(trash)));
    }
    return refusals;
  }

  private needed(move: string): Promise<boolean> {
    return setAsideNeeded(this.options.homeData, move, this.options.homeKey());
  }

  private parts(move: string): Promise<string[]> {
    return removable(
      join(this.options.homeData, MOVED_AWAY_DIR, move),
      move,
      this.options.takeOver(),
    );
  }

  private sizeOf(move: string, parts: readonly string[]): Size {
    const known = this.sizes.get(move);
    if (known) return known;
    const aside = join(this.options.homeData, MOVED_AWAY_DIR, move);
    const size: Size = {
      bytes: null,
      measured: spaceOf(parts.map((part) => join(aside, part))).then((bytes) => {
        size.bytes = bytes;
      }),
    };
    this.sizes.set(move, size);
    return size;
  }
}

/**
 * A computer that runs work answering `inf:computer:set-aside`. It has none
 * to tell where its work folder is not the app's own beside the main data
 * folder, and where a first mate lives in that folder, whose own app lists them.
 */
export function setAsideOnWork(options: {
  /** The work folder. */
  dataDir: string;
  homeKey: string;
  /** Deletes a folder in the trash and answers what in it refused. */
  deleteInBackground: (dir: string) => Promise<unknown[]>;
  log: (line: string) => void;
}): (args: unknown) => Promise<SetAsideAnswer> {
  const homeData = dirname(options.dataDir);
  const trashDir = join(options.dataDir, "worktree-trash");
  const folders = new SetAsideFolders({
    homeData,
    trashDir,
    deleteInBackground: options.deleteInBackground,
    takeOver: () => null,
    homeKey: () => options.homeKey,
  });
  // The work run sweeps its trash only once it loads a conversation, which a computer with none never does.
  void names(trashDir).then((left) => {
    for (const name of left)
      if (name.startsWith(TRASH_PREFIX)) void options.deleteInBackground(join(trashDir, name));
  });
  const tells = () => basename(options.dataDir) === WORK_DIR && !firstMateLivesIn(homeData);
  // A first mate that left before its own look at the clones leaves nobody else to take it, and
  // its folder would stay needed for good. One arriving here looks at its own start.
  if (cleansSetAside(options.dataDir))
    void repairHandedOver(homeData, options.log).catch((error: unknown) =>
      // i18n-exempt: a line of the work log, never shown
      options.log(`the clones a move set aside here were not looked at: ${String(error)}`),
    );
  return async (args) => {
    const [{ remove }] = setAsideOrders[SET_ASIDE_ORDER].request.parse(args);
    if (!tells()) return { folders: [] };
    const [refusal] = remove === undefined ? [] : await folders.remove(remove);
    const said =
      refusal === undefined
        ? {}
        : { refused: cutText(failureLine(refusal).text, SET_ASIDE_REFUSAL_CHARS) };
    return { folders: await folders.list(), ...said };
  };
}
