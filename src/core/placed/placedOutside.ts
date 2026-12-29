import { OUTSIDE_FILES_STAY_CHANGE } from "@shared/savedOutsideData";
import { type WorkOrderResponse, workOrders } from "@shared/work";
import { crewStore, removeStore, standsStore } from "../antigravity/antigravityHomes";
import { DeviceOutOfReachError } from "../connection/connection";
import { type ContractChangeName, contractChange } from "../connection/contractChanges";
import {
  dueRule,
  type OutsideDue,
  type PlacedOutsideVisit,
  rewriteOutsideData,
} from "../integrations";
import { errorText } from "../personal/errorText";
import type { TaskRecord } from "../storage/taskRecords";
import { type PlacedHost, REATTACH_ONLY_OPEN } from "./crewMachines";
import type { PlacedSession } from "./placedSession";
import { heldSession, type Placed } from "./placedState";
import type { WorkDevices } from "./workDevices";

/** Computers that remove the Antigravity program's own store with its due words (`antigravity-store-goes.md`). */
const ANTIGRAVITY_STORE_GOES = contractChange("antigravity-store-goes");

/**
 * The words from outside a crewmate's conversation on a computer that runs
 * work holds, cleared there once due, for `PlacedSessions`
 * (docs/task-retention.md, "Words from outside"; docs/helper.md, "Words
 * from outside").
 */

const OUTSIDE_FILES_STAY = contractChange(OUTSIDE_FILES_STAY_CHANGE);
/** Computers that clean the outputs saved beside a conversation too (`outside-words-in-outputs.md`). */
const OUTSIDE_WORDS_IN_OUTPUTS = contractChange("outside-words-in-outputs");

/** What clearing words from outside reads of the home's side (`PlacedSessions`). */
export type OutsideReach = {
  readonly devices: WorkDevices;
  now(): number;
  log(line: string): void;
  /** The computers that run work on the list, by device id. */
  computers(): readonly string[];
  /** Whether a computer `computers` leaves out is off the list, rather than in a list that could not be read. */
  knowsComputers(): boolean;
  nameOf(deviceId: string): string;
  takesOutsideFiles(deviceId: string): boolean;
  listsChange(deviceId: string, change: ContractChangeName): boolean;
  /** Whether a conversation held here is refused there until accepted again (`PlacedLedger.refused`). */
  refusedHeld(taskId: string): boolean;
  refuseHeld(taskId: string, refused: boolean): void;
  /** Whether `record`'s conversation on its computer is one the task left there as it moved off, which nothing here follows. */
  left(record: TaskRecord): boolean;
  /** The supervisor, once it exists. */
  host(): PlacedHost | undefined;
  /** The task's state, kept from the first ask on (`loadPlaced`). */
  load(task: string, deviceId: string): Placed;
  /** Opens the conversation there again for the session this Mac holds (`PlacedOpens.reopen`). */
  reopen(placed: Placed, session: PlacedSession, deviceId: string): Promise<void>;
};

/** The computers in reach that clean saved outputs, by device id. */
export function computersCleaningOutputs(reach: OutsideReach): string[] {
  return reach
    .computers()
    .filter((id) => reach.devices.inReach(id) && reach.listsChange(id, OUTSIDE_WORDS_IN_OUTPUTS));
}

/**
 * The words from outside a task's conversation there holds, once due
 * (`inf:session:delete-outside`; docs/task-retention.md, "Words from
 * outside"): this Mac's copy of its callbacks' answers first, then that
 * computer's files, and this Mac's copy of each it changed, whole. `files`
 * are files from outside due in its hand-over folder there. A computer out
 * of reach or without the change, or an open there unanswered, waits for
 * a later pass, as one does while the list cannot be read; one no longer
 * on the list leaves this Mac's copy to the caller (`gone`). The Antigravity
 * program's own store there goes whole when `store` or the text says it holds
 * some; a computer without that change sends its store home, so one that
 * stands here says it has one to wait for. This Mac opens the conversation
 * again, routed, or, on
 * an older computer that opens it by itself, lets its own go first. A file
 * that computer could not remove, or was not asked to, is in the answer's
 * `stays`. With `filesOnly` it is asked for the files alone, whatever the
 * conversation does, where it takes that (`outside-files-stay.md`). The
 * conversation a task left there as it moved off is cleared there alone:
 * nothing here opens it again, and what this Mac copied of it is part of the
 * task's own record now.
 */
export async function deleteOutside(
  reach: OutsideReach,
  record: TaskRecord,
  due: OutsideDue & { store?: boolean },
  files: readonly string[] = [],
  filesOnly = false,
): Promise<PlacedOutsideVisit> {
  const deviceId = record.deviceId;
  if (!deviceId) return "gone";
  // An unreadable list shows no computer yet loses none: its files and words stay to be asked for.
  if (!reach.computers().includes(deviceId))
    return reach.knowsComputers() ? "gone" : { computer: reach.nameOf(deviceId), until: "reach" };
  const alone = filesOnly && reach.listsChange(deviceId, OUTSIDE_FILES_STAY);
  const rule = dueRule(due.kinds);
  const placed = reach.left(record) ? undefined : reach.load(record.id, deviceId);
  const answers =
    alone || !placed
      ? 0
      : await placed.ledger.rewriteCalls((file) => rewriteOutsideData(file, rule, due.legacy));
  const computer = reach.nameOf(deviceId);
  if (!reach.devices.inReach(deviceId)) return { computer, until: "reach" };
  if (!reach.devices.takesCurrentWork(deviceId)) return { computer, until: "update" };
  if (files.length > 0 && !reach.takesOutsideFiles(deviceId)) return { computer, until: "update" };
  const ask = async (how: { holdReopen?: true; filesOnly?: true; store?: boolean }) =>
    workOrders["inf:session:delete-outside"].response.parse(
      await reach.devices.ask(deviceId, "inf:session:delete-outside", [
        {
          orderId: `delete-outside:${record.id}:${reach.now()}`,
          task: record.id,
          kinds: due.kinds,
          legacy: due.legacy,
          ...(files.length > 0 ? { files: [...files] } : {}),
          ...how,
        },
      ]),
    );
  // An older computer reopens it unchecked: never reattached to (`refusedThere`), let go first.
  const older = !reach.listsChange(deviceId, REATTACH_ONLY_OPEN);
  if (alone || !placed) {
    try {
      const { status, stays } = await ask(
        alone ? { filesOnly: true } : older ? {} : { holdReopen: true },
      );
      return staying(status, stays);
    } catch (caught) {
      if (caught instanceof DeviceOutOfReachError) return { computer, until: "reach" };
      throw caught;
    }
  }
  const storeGoes = reach.listsChange(deviceId, ANTIGRAVITY_STORE_GOES);
  const storeHere = crewStore(placed.record.dir);
  if (!storeGoes && (await standsStore(storeHere))) return { computer, until: "update" };
  // An open there unanswered, or one here not yet accepted (still refused), is not to let go.
  const [live, refused] = [heldSession(placed), reach.refusedHeld(placed.task)];
  if (placed.asking > 0 || placed.adopting || placed.cleaning || (live && refused))
    return staying("waiting", files);
  if (older) reach.refuseHeld(placed.task, true);
  // Only a session held, only at once: one left for a turn's end would wake its words first.
  if (older && live && !live.isStreaming()) reach.host()?.letGo?.(placed.task, true);
  if (older && heldSession(placed))
    return reach.refuseHeld(placed.task, refused), staying("waiting", files);
  // Opens there wait for its answer, and words to it for the reopen it asks too.
  let cleaned: (open: boolean | Promise<boolean>) => void = () => {};
  const gate = new Promise<boolean>((done) => (cleaned = done));
  let answered = () => {};
  placed.cleaning = new Promise<void>((done) => (answered = done));
  const before = placed.reopening;
  const held = gate.then(async (open) => open && (await before) !== false);
  placed.reopening = held;
  let answer: WorkOrderResponse<"inf:session:delete-outside"> | undefined;
  let lost: unknown;
  try {
    // The home opens it again after routing it (`reattach-only-open.md`).
    answer = await ask({
      ...(storeGoes ? { store: due.store === true } : {}),
      ...(older ? {} : { holdReopen: true }),
    });
  } catch (caught) {
    lost = caught;
  }
  placed.cleaning = undefined;
  answered();
  // A reopen asked meanwhile, which waited for this answer, is the one that opens it again.
  const session = older || placed.adopting ? undefined : heldSession(placed);
  // Its store went, so it starts over: only an ordinary open, at its next words, sees that and
  // tells the crewmate what it was doing (`carryRestart`).
  if (session && answer?.storeWent) {
    placed.reopening = Promise.resolve(false);
    reach.host()?.letGo?.(placed.task);
  }
  // Let go of there or not known: this Mac opens it again, routed; words given back then go. One
  // that changed no file of its record stands: only what was saved beside it changed.
  else if (session && (!answer || answer.reopen || answer.files.length > 0))
    void reach.reopen(placed, session, deviceId).then(() => reach.host()?.caughtUp([placed.task]));
  if (placed.reopening === held) placed.reopening = before;
  cleaned(session && answer?.storeWent ? false : (placed.reopening ?? true));
  // A wait for that computer's update ends: what it holds is refused now.
  if (older) reach.host()?.caughtUp([placed.task]);
  if (!answer) {
    if (lost instanceof DeviceOutOfReachError) return { computer, until: "reach" };
    throw lost;
  }
  // Finished there on this Mac's word, it is gone too when none stood. An older computer's answer says nothing of one.
  const storeWent =
    answer.storeWent ?? (storeGoes && due.store === true && answer.status !== "waiting");
  // A conversation at work there changed nothing; one that waits for a command's output alone did.
  if (answer.status === "waiting" && answer.files.length === 0)
    return staying("waiting", answer.stays, storeWent);
  try {
    // This Mac's copy of the store, from before that computer left it out of what it sends.
    const stood = await removeStore(storeHere);
    const copied = await placed.record.replaceDue(answer.files, rule, due.legacy);
    if (answer.status === "waiting" || copied.short)
      return staying("waiting", answer.stays, storeWent);
    const changed = answer.status === "changed" || stood || answers > 0 || copied.any;
    return staying(changed ? "changed" : "unchanged", answer.stays, storeWent);
  } catch (caught) {
    // What that computer did stands whatever stops this Mac's copy, so its answer is still told.
    // i18n-exempt: a line in this computer's own log, read in English like its others
    reach.log(`${placed.task}'s copy here keeps words from outside for now: ${errorText(caught)}`);
    return staying("waiting", answer.stays, storeWent);
  }
}

/** A visit's answer, naming the due files still in the hand-over folder there when any is, and saying when the program's store went. */
function staying(
  visit: "changed" | "unchanged" | "waiting",
  stays: readonly string[] = [],
  storeWent = false,
): PlacedOutsideVisit {
  if (stays.length === 0 && !storeWent) return visit;
  return { visit, stays, ...(storeWent ? { storeWent } : {}) };
}
