import type { ServedRunbook } from "@shared/runbooks";
import type { PlacedRosterTask, PlacedSpec } from "@shared/work";
import { type AppPaths, crewmatePlacedDir, crewmateSessionsDir } from "../paths";
import { errorText } from "../personal/errorText";
import type { TaskRetentionFields } from "../storage/taskRecords";
import type { TaskService } from "../tasks/taskService";
import { type CallLine, PlacedLedger } from "./placedLedger";
import type { PlacedSession } from "./placedSession";
import { RecordCopy, type RecordCopyOptions } from "./recordCopy";

/**
 * What the home keeps in memory of each computer that runs work and of each
 * task held on one, for `PlacedSessions`: a computer's roster and reach, and
 * a task's place in its events, its conversation here, its ledger
 * (`PlacedLedger`) and this Mac's copy of its record (`RecordCopy`).
 */

/** Each roster entry's record, by task, read for its computer and close alone. */
export function recordedOn(
  tasks: Pick<TaskService, "retentionFields">,
  entries: readonly { task: string }[],
): Map<string, TaskRetentionFields> {
  const ids = entries.map((entry) => entry.task);
  return new Map(tasks.retentionFields(ids).map((record) => [record.id, record]));
}

export type Roster = {
  tasksDir: string;
  /** Where its working copies are; absent from a computer that keeps none. */
  worktreesDir?: string;
  tasks: Map<string, PlacedRosterTask>;
  /** It keeps its tasks' own browsers (docs/task-browser.md, "On another computer"). */
  browsers: boolean;
  taskCommands: boolean;
};

export type Device = {
  readonly id: string;
  /** Read once each time it comes into reach. */
  roster: Roster | undefined;
  /** Each contact counts, so a roster from an earlier one is let go. */
  contact: number;
  /** Since when it has been out of reach, or since this Mac started without it. */
  goneSince: number;
  /** When the contact that brought it back came; undefined while it is out of reach. */
  reachedAt: number | undefined;
  /** The feed said it went, so it says when its work caught up. */
  saidGone: boolean;
  /**
   * Since when, in this contact, its roster read has been refused - a
   * computer stuck stopping answers every order with a refusal while its
   * link stays up - until a read is answered.
   */
  refusedAt: number | undefined;
  /** Resolves once this contact's roster is read: what it asks first waits for it. */
  rostered: Promise<void>;
  rosterRead: () => void;
};

export type Placed = {
  readonly task: string;
  readonly deviceId: string;
  /**
   * The task's stay this place counts (`TaskPlacement.stayOf`), 0 for a task
   * with no number: a place of another stay is an ended stay's, never read
   * again (`loadPlaced`).
   */
  readonly stay: number;
  /** The newest event taken in. */
  through: number;
  /**
   * Where the place came from: `disk`, read from `state.json`, which may be
   * an earlier conversation's (INF-14979); `count`, taken up from that
   * computer's count (`PlacedSessions.takeCount`) with no event taken
   * since, across a restart too (`PlacedLedger.keepCounted`); `events`, an
   * event taken here since either.
   */
  placeFrom: "disk" | "count" | "events";
  /**
   * The next completion is taken as its stream's next, whatever this Mac has
   * counted of the stream: with nothing taken since a start here, a power cut
   * may have lost that count, and since the place was taken up from that
   * computer's (`PlacedSessions.takeCount`), the ones before it never came.
   * Without it, one gap would refuse every later event of the conversation.
   */
  resumeObservations: boolean;
  /** The newest event kept for good, at a model turn's end. */
  kept: number;
  /** The newest turn's end kept. */
  ended: number;
  session: PlacedSession | undefined;
  /** The conversation is being opened on this Mac for an ask that came first. */
  adopting: Promise<void> | undefined;
  adoptingSince: number | undefined;
  /** Opens asked there and not yet answered. */
  asking: number;
  /** A cleanup of words from outside under way there, which an open waits for. */
  cleaning: Promise<void> | undefined;
  /**
   * An open there again (`reopen`) under way, which a prompt or steer waits
   * for: true once that computer confirmed the conversation open.
   */
  reopening: Promise<boolean> | undefined;
  /** What the home keeps of it: each callback's answer, each change begun, its place. */
  readonly ledger: PlacedLedger;
  calling: Map<string, Promise<unknown>>;
  /** One events request at a time, in order. */
  chain: Promise<unknown>;
  /** Events requests from that computer here, answered or not yet (`chain`). */
  batches: number;
  /** Reports answered since the last kept turn's end, given again to an adopting turn. */
  replays: CallLine[];
  /**
   * The ledger's first read, on the log thread, which fills `replays`: a
   * conversation's open and its events wait for it, and the task is not caught
   * up until it ends (`PlacedSessions.ready`): undefined once it has. It never
   * rejects.
   */
  ledgerRead: Promise<void> | undefined;
  /** The existing event lane waits for adopting report callbacks to commit. */
  replaying?: Promise<void>;
  /** The newest reopen's answer being taken, on a turn of its own: events that computer sends after it wait. */
  taking?: Promise<void>;
  /** It was caught up the last time the lane was let go. */
  released: boolean;
  /** Close was asked of the computer, and answered. */
  closed: boolean;
  /** Calls announced by the computer whose results have not arrived yet. */
  openCalls: Set<string>;
  /** Claude calls that ended there this turn, whose results this Mac's copy may still lack. */
  endedCalls: Set<string>;
  readonly record: RecordCopy;
  /** What its session was opened with, to open it there again after that computer restarts. */
  spec: PlacedSpec | undefined;
  /**
   * The computer's newest answer about this conversation (INF-2332): whether
   * its live session works, and how many events it had counted then. It is
   * compared once the home has taken exactly that many, then dropped.
   * `earlier` marks an answer that found the home's place an earlier
   * conversation's, with when this Mac asked for it (`nextMark`).
   */
  said: { seq: number; working: boolean; earlier?: { asked: number } } | undefined;
  /**
   * An open asked there while its conversation worked: that computer kept
   * the conversation as it was, so the home asks again once the turn ends
   * here (INF-2332).
   */
  reopenOwed: boolean;
  /**
   * The computer's own account the conversation was bound to there when this
   * Mac let it go, read over this contact's roster row until that computer's
   * roster is read again: the row, read once at the contact's start, can
   * name an account the conversation left since, such as one a run-out
   * switch moved it off (`accountOf`).
   */
  letGoAccount: string | undefined;
  /** Every runbook the home serves this session, which a reopen names again by what the computer reads then. */
  runbooks?: ServedRunbook[] | undefined;
};

/** A prompt waits for its session's accepted reopen, not for the adoption attempt to end. */
export function trackPlacedReopen(
  placed: Placed,
  reopening: Promise<boolean>,
  now: number,
  onSettled: () => void,
): Promise<void> {
  placed.adoptingSince = now;
  const clear = () => {
    if (placed.reopening === settled) placed.reopening = undefined;
  };
  const settled = reopening
    .then(
      (open) => {
        if (open) clear();
        return open;
      },
      (error: unknown) => {
        clear();
        throw error;
      },
    )
    .finally(() => {
      placed.adopting = undefined;
      placed.adoptingSince = undefined;
    });
  placed.reopening = settled;
  const result = settled.then(onSettled);
  placed.adopting = result.catch(() => undefined);
  return result;
}

/** A computer first heard of: out of reach since `startedAt`, its first roster awaited. */
export function newDevice(deviceId: string, startedAt: number): Device {
  const device: Device = {
    id: deviceId,
    roster: undefined,
    contact: 0,
    goneSince: startedAt,
    reachedAt: undefined,
    saidGone: false,
    refusedAt: undefined,
    rostered: Promise.resolve(),
    rosterRead: () => {},
  };
  awaitRoster(device);
  return device;
}

/** A roster to wait for, from this contact on; whoever waited on the last one looks again. */
export function awaitRoster(device: Device): void {
  const wake = device.rosterRead;
  device.rostered = new Promise<void>((resolve) => {
    device.rosterRead = resolve;
  });
  wake();
}

/** What a task's state reads of the home: its folders, and how its record copy reaches that computer. */
export type PlacedHome = Pick<RecordCopyOptions, "devices" | "now" | "schedule"> & {
  readonly paths: AppPaths;
  /** Resolves once everything the home saved before it is asked is on the disk (`OnDisk`). */
  readonly onDisk?: () => Promise<void>;
};

/**
 * The ledger the home keeps of `task`'s stay `stay`: one kept of another
 * stay is set aside first, renamed beside it. A rename that fails is
 * logged and the ledger is emptied in place, so a failure there never
 * stops the reach that loads it. The new stay is marked only once the
 * old folder is gone: a folder that can be neither renamed nor emptied
 * keeps its ended stay's mark, so the next load tries again. `held` is the
 * ended stay's ledger while this Mac still holds it, whose late answers go
 * where its folder went.
 */
export function ledgerOfStay(
  task: string,
  stay: number,
  home: Pick<PlacedHome, "paths" | "now" | "onDisk">,
  log: (line: string) => void,
  held: PlacedLedger | undefined,
): PlacedLedger {
  const dir = crewmatePlacedDir(home.paths, task);
  const ledger = new PlacedLedger(dir, home.onDisk);
  if (stay === 0 || ledger.stay() === stay) return ledger;
  const ended = ledger.stay();
  const aside = `${dir}-before-${home.now()}`;
  const gone = ledger.leave(aside, (problem) =>
    // i18n-exempt: a log line, never shown to a person
    log(`could not set aside ${task}'s place of its stay ${ended}: ${errorText(problem)}`),
  );
  if (!gone) return ledger;
  held?.left(aside);
  // i18n-exempt: a log line, never shown to a person
  log(`${task}'s place here was its stay ${ended}'s; set aside for stay ${stay}`);
  const fresh = new PlacedLedger(dir, home.onDisk);
  try {
    fresh.keepStay(stay);
  } catch (caught) {
    // i18n-exempt: a log line, never shown to a person
    log(`could not mark ${task}'s place as its stay ${stay}'s: ${errorText(caught)}`);
  }
  return fresh;
}

/**
 * The task's state, kept in `known` from the first ask on: its place and its
 * ledger read from what the home kept of it.
 */
export function loadPlaced(
  known: Map<string, Placed>,
  task: string,
  deviceId: string,
  home: PlacedHome,
  log: (line: string) => void,
  stay: number,
): Placed {
  const held = known.get(task);
  if (held?.stay === stay) return held;
  // A stay ends at a move's commit: what was kept of it is set aside whole,
  // in memory and on disk, and the new stay counts from its first event.
  if (held) known.delete(task);
  const ledger = ledgerOfStay(task, stay, home, log, held?.ledger);
  const kept = ledger.place();
  const placed: Placed = {
    task,
    deviceId,
    stay,
    through: kept.kept,
    placeFrom: ledger.counted() ? "count" : "disk",
    resumeObservations: true,
    kept: kept.kept,
    ended: kept.ended,
    session: undefined,
    adopting: undefined,
    adoptingSince: undefined,
    asking: 0,
    cleaning: undefined,
    reopening: undefined,
    said: undefined,
    reopenOwed: false,
    letGoAccount: undefined,
    ledger,
    calling: new Map(),
    chain: Promise.resolve(),
    batches: 0,
    replays: [],
    ledgerRead: undefined,
    released: false,
    closed: false,
    openCalls: new Set(),
    endedCalls: new Set(),
    record: new RecordCopy(
      {
        task,
        deviceId,
        devices: home.devices,
        now: home.now,
        ...(home.schedule ? { schedule: home.schedule } : {}),
        log,
        following: () => !placed.closed && heldSession(placed) !== undefined,
        callOpen: () =>
          placed.spec?.binding.backend === "claude" &&
          (placed.openCalls.size > 0 || placed.record.awaitsAnyResult(placed.endedCalls)),
      },
      crewmateSessionsDir(home.paths, task),
    ),
    spec: undefined,
  };
  known.set(task, placed);
  // The reports a turn this Mac had not finished gave: a restart here replays
  // them. A task loads wherever its computer is heard, its roster included, so
  // its answers are read off the main thread, and answers that cannot be read
  // fail each call that needs them, not that computer.
  const unread = placed.replays;
  const couldNotRead = (caught: unknown) =>
    // i18n-exempt: a log line for reading later, never shown in the window
    log(`could not read ${task}'s kept answers: ${errorText(caught)}`);
  placed.ledgerRead = ledger
    .indexed()
    .then(() => {
      // Set already meanwhile: a count taken up (`takeCount`) set the earlier
      // conversation's reports aside, and a place moved past what that computer
      // let go of (`passLetGo`) found them all an ended turn's.
      if (placed.replays !== unread) return;
      try {
        placed.replays = ledger.reports(kept.ended);
      } catch (caught) {
        couldNotRead(caught);
      }
    }, couldNotRead)
    .finally(() => {
      placed.ledgerRead = undefined;
    });
  return placed;
}

let marks = 0;

/**
 * The order things happened in on this Mac, counted up: a roster answer
 * says a prompt's turn is over only when it was asked after that prompt's
 * answer came (`PlacedSession.endedThere`).
 */
export function nextMark(): number {
  marks += 1;
  return marks;
}

export function heldSession(placed: Placed): PlacedSession | undefined {
  return placed.session && !placed.session.letGo ? placed.session : undefined;
}
