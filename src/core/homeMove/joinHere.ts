import { existsSync, readdirSync, readFileSync, rmdirSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { writePrivate } from "../devices/identity";
import { DevicePairing } from "../devices/pairing";
import { readInstalled } from "../helper/background";
import { takeFolderWithin } from "../helper/lock";
import { homeWorkId } from "../helper/movedHomeWork";
import { finishHandOver, handedOverDir, handOverWork, madeSinceOf } from "./handOver";
import {
  HandOverJournal,
  type HandOverStep,
  HandOverStepLog,
  undoHandOver,
} from "./handOverJournal";
import { MOVED_AWAY_DIR } from "./record";

export { JoinHeldError } from "./joinHeld";

/**
 * A first mate that a move put beside its own computer's work service
 * before a move took that work over (docs/devices.md, "Work a move left
 * beside the first mate"): at its start, before its record opens, it stops
 * that service as a hand-over does and takes its work over with the move's
 * own hand-over (`handOverWork`), so the computer is one device with one set
 * of sign-ins and one pool of tasks. Every change is noted first in the
 * join's journal (`work-joining.json` and its step log), the record's
 * database and device files included, which no move's undo puts back here,
 * so a failure, or a start after one that ended part way, takes all of it
 * back and starts the service again.
 */

/** The join's journal while it runs, in the first mate's data folder. */
export const JOINING_FILE = "work-joining.json";
/**
 * The journal's steps as they are taken and taken back, one line each
 * (`HandOverStepLog`): a join of thousands of tasks notes over a hundred
 * thousand steps, and rewriting them whole for each would hold the start for
 * hours.
 */
export const JOINING_STEPS_FILE = "work-joining-steps.jsonl";
/** A join that failed and was taken back, by the version that tried it: a later version tries again. */
export const JOIN_FAILED_FILE = "work-join-failed.json";
/** A join that finished, until Activity said so once. */
export const JOINED_FILE = "work-joined.json";

/** The record's own database files, which change in place through SQLite (`openDatabase`). */
const DATABASE_FILES = ["firstmate.db", "firstmate.db-wal", "firstmate.db-shm"];
/** The device list, its pins, names and copies, which the hand-over changes in place (`forgetDevice`). */
const DEVICE_FILES = "devices";
/**
 * How long the service's run gets to let its folder go once paused: its own
 * stop waits up to `HELPER_LET_GO_MS` for what it holds, and more for an
 * update it was finishing.
 */
export const SERVICE_STOP_WAIT_MS = 60_000;

/**
 * How long the service's run gives its conversations to stop where nothing
 * is lost once a join stops it (`joinNotedBeside`), or this Mac's own app
 * update does (`stoppedForUpdate`): inside the 20 seconds
 * launchd waits after asking a stop before it kills the run, and inside the
 * run's own let-go limit (`HELPER_LET_GO_MS`), so what it saves is written
 * before either cuts it.
 */
export const JOIN_SAVE_MS = 15_000;

/**
 * Whether the run on `workDir` stops for a join (`JOINING_FILE` in the first
 * mate's folder it sits in): it then stops each conversation as a hand-over
 * does (`saveForHandOver`) before letting go.
 */
export function joinNotedBeside(workDir: string): boolean {
  return basename(workDir) === "work" && existsSync(join(dirname(workDir), JOINING_FILE));
}

const joiningSchema = z.object({
  /** The join's own name, under `moved-away/`, as a move's would be. */
  id: z.string().min(1),
  deviceId: z.string().min(1),
  /** The service's background start was paused, so a failure starts it again. */
  paused: z.boolean(),
  /** The hand-over and the record's changes are all done: what is left only sets the service's start aside. */
  finished: z.boolean().optional(),
});
/** The join's journal: its own fields, kept whole, and its steps, kept in the step log. */
type Joining = z.infer<typeof joiningSchema> & { steps: HandOverStep[] };

const failedSchema = z.object({ version: z.string(), deviceId: z.string(), at: z.number() });
/** What `JOIN_FAILED_FILE` keeps: the service whose join was taken back, and on which version. */
export type JoinFailed = z.infer<typeof failedSchema>;
const joinedSchema = z.object({ deviceId: z.string(), at: z.number(), told: z.boolean() });

function readWith<T>(schema: z.ZodType<T>, path: string): T | null {
  try {
    return schema.parse(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return null;
  }
}

function keep(path: string, value: unknown): void {
  writePrivate(path, `${JSON.stringify(value)}\n`);
}

function saveJoining(homeData: string, { steps: _steps, ...joining }: Joining): void {
  keep(join(homeData, JOINING_FILE), joining);
}

/** The join's journal as a start finds it, with the steps its log has not taken back yet. */
function readJoining(homeData: string): { joining: Joining; log: HandOverStepLog } | null {
  const joining = readWith(joiningSchema, join(homeData, JOINING_FILE));
  const log = new HandOverStepLog(join(homeData, JOINING_STEPS_FILE));
  const steps = log.read();
  if (!joining || !steps) return null;
  return { joining: { ...joining, steps }, log };
}

/** Whether a join not settled yet may still take back what it set aside under `move`; one whose journal cannot be read may name any. */
export async function joinNeeds(homeData: string, move: string): Promise<boolean> {
  try {
    const joining = await readFile(join(homeData, JOINING_FILE), "utf8");
    return joiningSchema.parse(JSON.parse(joining)).id === move;
  } catch (caught) {
    return (caught as NodeJS.ErrnoException).code !== "ENOENT";
  }
}

/** Removes the join's journal: its step log first, so a stop between leaves a journal that reads whole. */
function removeJoining(homeData: string): void {
  rmSync(join(homeData, JOINING_STEPS_FILE), { force: true });
  rmSync(join(homeData, JOINING_FILE), { force: true });
}

/** What the service's background start can do from the first mate's start. */
export type ServiceControl = {
  /** Stops the service's run, keeping its background start, as an update does first (`pauseInBackground`). */
  pause: () => Promise<void>;
  /** Starts it again after a pause (`resumeInBackground`). */
  resume: () => Promise<void>;
};

export type JoinWorkOptions = {
  /** The first mate's data folder. */
  homeData: string;
  /** This app's version, kept with a failure so only a later version tries again. */
  version: string;
  /** Null where nothing is set up in the background, as in a development run with no stand-in. */
  service: ServiceControl | null;
  /** The service beside this first mate, as the device list names it (`homeWorkId`). */
  findService?: () => string | undefined;
  stopWaitMs?: number;
  log: (line: string) => void;
  now?: () => number;
  /**
   * A test's look before each step the hand-over takes (`HandOverJournal`);
   * throwing `JoinCutShort` stands in for the app ending there.
   */
  beforeStep?: (index: number, step: HandOverStep) => void;
  /** A test's look before each step an undo takes back; throwing `JoinCutShort` ends the app there. */
  beforeUndo?: (step: HandOverStep) => void;
};

/** Thrown by a test's `beforeStep` where the app would end part way: nothing is taken back until the next start. */
export class JoinCutShort extends Error {}

/**
 * `none`: no service of this first mate's own runs beside it. `joined`: its
 * work is the first mate's now. `failed`: the join was taken back and the
 * service runs as before. `held`: a step could not be taken back yet; the
 * next start tries again, and the service stays stopped meanwhile, since
 * what it held may be in the first mate's folders.
 */
export type JoinOutcome = "none" | "joined" | "failed" | "held";

/**
 * The service beside the first mate, by the device list's pin of its grant
 * (`homeWorkId`). Before the record opens the list is read here; once the
 * core runs, `pinOf` asks the device list's one writer.
 */
export function serviceBeside(
  homeData: string,
  pinOf?: (id: string) => string | undefined,
): string | undefined {
  if (!existsSync(join(homeData, "work"))) return undefined;
  if (pinOf) return homeWorkId(homeData, pinOf);
  const pairing = new DevicePairing({ dir: join(homeData, "devices"), interfaces: () => ({}) });
  try {
    return homeWorkId(homeData, (id) => pairing.keyPinOf(id));
  } finally {
    pairing.dispose();
  }
}

/**
 * The service beside the first mate whose join failed and was wholly put
 * back (`JOIN_FAILED_FILE`), while it is still beside it.
 */
export function joinFailedBeside(
  homeData: string,
  pinOf: (id: string) => string | undefined,
): string | undefined {
  const failed = readWith(failedSchema, join(homeData, JOIN_FAILED_FILE))?.deviceId;
  return failed && failed === serviceBeside(homeData, pinOf) ? failed : undefined;
}

/**
 * The join that finished and Activity has not said yet; `told` marks it
 * said, so a later start says nothing.
 */
export function joinedToTell(homeData: string): { told: () => void } | null {
  const path = join(homeData, JOINED_FILE);
  const joined = readWith(joinedSchema, path);
  if (!joined || joined.told) return null;
  return { told: () => keep(path, { ...joined, told: true }) };
}

export async function joinWorkHere(options: JoinWorkOptions): Promise<JoinOutcome> {
  const { homeData, log } = options;
  const joiningFile = join(homeData, JOINING_FILE);
  if (existsSync(joiningFile)) {
    const left = await settleCutShort(options);
    if (left !== "taken-back") return left;
  }
  const deviceId = (options.findService ?? (() => serviceBeside(homeData)))();
  const failedFile = join(homeData, JOIN_FAILED_FILE);
  if (!deviceId) {
    rmSync(failedFile, { force: true });
    return "none";
  }
  const failed = readWith(failedSchema, failedFile);
  if (failed?.deviceId === deviceId && failed.version === options.version) return "failed";
  const workDir = join(homeData, "work");
  const now = options.now ?? Date.now;
  const joining: Joining = { id: `joined-${now()}`, deviceId, paused: false, steps: [] };
  const stepLog = new HandOverStepLog(join(homeData, JOINING_STEPS_FILE));
  // A step log no journal names is left from a join already settled.
  rmSync(stepLog.path, { force: true });
  const save = () => saveJoining(homeData, joining);
  save();
  let release: (() => void) | null = null;
  try {
    if (options.service && readInstalled(workDir).service) {
      joining.paused = true;
      save();
      await options.service.pause();
    }
    release = await takeFolderWithin(workDir, options.stopWaitMs ?? SERVICE_STOP_WAIT_MS);
    // i18n-exempt: a line of the log, never shown
    if (!release) throw new Error("the work service beside the first mate did not stop in time");
    const journal = new HandOverJournal(
      joining.steps,
      stepLog,
      madeSinceOf(homeData, joining.id),
      options.beforeStep,
    );
    const kept = join(handedOverDir(homeData, joining.id), "record-before");
    for (const name of DATABASE_FILES) journal.keep(join(homeData, name), join(kept, name));
    journal.keep(join(homeData, DEVICE_FILES), join(kept, DEVICE_FILES));
    const handed = await handOverWork({
      workDir,
      homeData,
      deviceId,
      move: joining.id,
      journal,
      log,
      now,
    });
    joining.finished = true;
    save();
    finishJoin(options, joining);
    log(
      // i18n-exempt: a line of the log, never shown
      `joined this computer's work service to the first mate: ${Object.keys(handed.accounts).length} account(s), ${handed.tasks.length} task(s)`,
    );
    return "joined";
  } catch (caught) {
    if (caught instanceof JoinCutShort) throw caught;
    // i18n-exempt: a line of the log, never shown
    log(`could not join this computer's work service to the first mate: ${String(caught)}`);
    if (joining.finished) {
      // Only the service's start was left to set aside: the next start does it (`settleCutShort`).
      return "joined";
    }
    return await takeBack(options, joining, stepLog, failedFile, () => {
      release?.();
      release = null;
    });
  } finally {
    release?.();
  }
}

/**
 * The join's last step once its hand-over is done: the service's grant and
 * start go aside (`finishHandOver`), Activity is to say it joined, and the
 * record's copies, kept only for an undo, go. A last step that fails keeps
 * the journal, so the next start takes it again.
 */
function finishJoin(options: JoinWorkOptions, joining: Joining): void {
  const { homeData } = options;
  try {
    finishHandOver(join(homeData, "work"), homeData, joining.id);
  } catch (caught) {
    // i18n-exempt: a line of the log, never shown
    options.log(`could not finish joining this computer's work: ${String(caught)}`);
    return;
  }
  // A start that finishes a join cut short says it joined once, as the start that began it would have.
  if (readWith(joinedSchema, join(homeData, JOINED_FILE))?.deviceId !== joining.deviceId)
    keep(join(homeData, JOINED_FILE), {
      deviceId: joining.deviceId,
      at: (options.now ?? Date.now)(),
      told: false,
    });
  removeKept(homeData, joining.id);
  rmSync(join(homeData, JOIN_FAILED_FILE), { force: true });
  removeJoining(homeData);
}

/** Takes the join's steps back, starts the service again and keeps the failure for this version. */
async function takeBack(
  options: JoinWorkOptions,
  joining: Joining,
  stepLog: HandOverStepLog,
  failedFile: string,
  /** Lets the work folder go, before the service starts again and takes it. */
  release: () => void,
): Promise<JoinOutcome> {
  const { homeData, log } = options;
  // Each step back is marked in the log as it goes, so what is left is noted already.
  const left = undoHandOver(joining.steps, madeSinceOf(homeData, joining.id), log, 0, {
    before: options.beforeUndo,
    undone: (step) => stepLog.undone(step),
  });
  if (left.length) {
    // i18n-exempt: a line of the log, never shown
    log(`could not take back ${left.length} step(s) of joining this computer's work`);
    return "held";
  }
  // Only a join wholly taken back is a failure the service's row names and a later version tries again.
  keep(failedFile, {
    version: options.version,
    deviceId: joining.deviceId,
    at: (options.now ?? Date.now)(),
  });
  // What was made again meanwhile stays aside.
  removeKept(homeData, joining.id);
  removeJoining(homeData);
  release();
  if (joining.paused && options.service)
    await options.service.resume().catch((error: unknown) => {
      // i18n-exempt: a line of the log, never shown
      log(`could not start this computer's work service again: ${String(error)}`);
    });
  return "failed";
}

/** Removes the record's copies a join kept for its undo, and the folders above them it leaves empty. */
function removeKept(homeData: string, id: string): void {
  rmSync(join(handedOverDir(homeData, id), "record-before"), { recursive: true, force: true });
  for (const dir of [handedOverDir(homeData, id), join(homeData, MOVED_AWAY_DIR, id)])
    try {
      if (readdirSync(dir).length === 0) rmdirSync(dir);
    } catch {
      // Gone already, or holding what was made again meanwhile.
    }
}

/**
 * A join a quit or crash ended part way, found at the next start before
 * the record opens: one whose hand-over finished only sets the service's
 * start aside again; any other is taken back, once the service, which its
 * background may have started again at a login meanwhile, let its folder
 * go, and the service is started again.
 */
async function settleCutShort(options: JoinWorkOptions): Promise<JoinOutcome | "taken-back"> {
  const { homeData } = options;
  const found = readJoining(homeData);
  if (!found) {
    removeJoining(homeData);
    return "taken-back";
  }
  const { joining, log } = found;
  const workDir = join(homeData, "work");
  if (joining.finished) {
    // A login may have started the service again since: its grant is still there until the join finishes.
    if (options.service && readInstalled(workDir).service)
      await options.service.pause().catch(() => undefined);
    const release = await takeFolderWithin(workDir, options.stopWaitMs ?? SERVICE_STOP_WAIT_MS);
    if (!release) {
      // i18n-exempt: a line of the log, never shown
      options.log("could not finish joining this computer's work: its service did not stop");
      return "joined";
    }
    try {
      finishJoin(options, joining);
    } finally {
      release();
    }
    return "joined";
  }
  if (joining.paused && options.service) await options.service.pause().catch(() => undefined);
  const release = await takeFolderWithin(workDir, options.stopWaitMs ?? SERVICE_STOP_WAIT_MS);
  if (!release) {
    // i18n-exempt: a line of the log, never shown
    options.log("could not take back joining this computer's work: its service did not stop");
    return "held";
  }
  try {
    return await takeBack(options, joining, log, join(homeData, JOIN_FAILED_FILE), release);
  } finally {
    release();
  }
}
