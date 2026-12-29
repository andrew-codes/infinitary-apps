import type { FmEvent } from "@shared/events";
import { cutText } from "@shared/textCut";
import { type JobExit, jobExitWake } from "./jobs/jobManager";
import type { CostLimits } from "./orchestrator/costLimits";
import type { CrewSteer } from "./orchestrator/crewSteer";
import type { CrewSupervisor } from "./orchestrator/crewSupervisor";
import type { CrewTurns } from "./orchestrator/crewTurns";
import type { CrewWatch } from "./orchestrator/crewWatch";
import type { HoldRules } from "./orchestrator/holdRules";
import type { TypedWake } from "./orchestrator/wakes";
import { PANELS_SAFE_MODE_NOTE } from "./personal/panelLines";
import type { JobEnds, Told } from "./session/conversationRules";
import { FIRSTMATE_RECIPIENT, type InboxStore, SUPERVISION_RECIPIENT } from "./storage/inboxStore";
import type { WorkspaceService } from "./workspace/workspaceService";

/**
 * Settles on a turn of its own once the timers due now have run, the freeze
 * recorder's beat among them, so the start's work after it is a stretch of
 * the main thread apart from the work before it (`docs/freeze-recorder.md`,
 * "At startup"). A timer alone would not do it: one set less than a beat
 * after the last heartbeat comes due before the beat and runs first in the
 * same turn, so this waits for that turn's immediates, which run once every
 * due timer has.
 */
export function afterDueTimers(): Promise<void> {
  return new Promise((resolve) => setTimeout(() => setImmediate(resolve), 0));
}

/**
 * Where the first mate's own job end goes. One the last quit or crash
 * stranded is status, not a decision: one feed line, never a wake (WI-13).
 * Any other wakes the agent with the `[fm-op]` wording its prompt names for
 * host operations; only the model is served it.
 */
export function tellFirstmateJobEnd(
  end: JobExit,
  to: {
    note: (event: FmEvent) => void;
    wake: (wake: TypedWake) => void;
    taskTitle: (taskId: string) => string | undefined;
  },
): Told {
  if (end.interrupted === "quit" || end.interrupted === "crash")
    to.note(interruptedJobNote(end, to.taskTitle));
  else to.wake(jobExitWake(end, "firstmate"));
  return "kept";
}

/**
 * The feed line for a job the last quit or crash stranded that wakes
 * nobody: the first mate's own (WI-13: status, not a decision, so one line
 * and never a wake), or one whose task ended first. It says only what the
 * app knows: its quit stopped it (`quit`), or it was running when the app
 * ended without its quit (`crash`), so it may have run on. A crewmate's job
 * is a line on its task's record.
 */
export function interruptedJobNote(
  interrupted: Pick<JobExit, "ownerId" | "command" | "interrupted">,
  taskTitle: (taskId: string) => string | undefined,
): Extract<FmEvent, { type: "firstmate_note" }> {
  const owner =
    interrupted.ownerId === "firstmate"
      ? "Your first mate's"
      : `"${taskTitle(interrupted.ownerId) ?? interrupted.ownerId}"'s`;
  const job = `${owner} background job "${cutText(interrupted.command, 80)}"`;
  return {
    type: "firstmate_note",
    text:
      interrupted.interrupted === "quit"
        ? `${job} was stopped when the app quit.`
        : `${job} was running when the app quit unexpectedly. It may have kept running, even to the end.`,
    ...(interrupted.ownerId === "firstmate" ? {} : { taskId: interrupted.ownerId }),
  };
}

/** What a start sweeps once the crew holds the card stack: gates, holds and working copies the last run left. */
export function sweepAtBoot({
  supervisor,
  workspace,
  now,
  version,
}: {
  supervisor: {
    watch: Pick<CrewWatch, "sweepGates" | "reconcileFleetHygiene">;
    holdRules: Pick<HoldRules, "appRan">;
  };
  workspace: Pick<WorkspaceService, "sweepPool" | "sweepTrash">;
  now: () => number;
  /** This app's own version, which an update the last run waited for installed. */
  version: string;
}): void {
  // The boot sweep (R1): overdue parked decisions return, and time gates
  // that passed while the app was closed dispatch once, now.
  void supervisor.watch.sweepGates(now());
  // A hold that waited for this Mac's app update ends once it is installed (INF-5578).
  supervisor.holdRules.appRan(null, version);
  // Fleet hygiene (interaction P0, WI-7): closed rows still holding a
  // worktree, and worktree directories no record explains, retire it with
  // their unlanded work saved first; leftover task branches are reported
  // as one feed line - never deleted.
  void supervisor.watch.reconcileFleetHygiene().catch((caught) => {
    console.warn("[fleet] reconciliation failed:", caught);
  });
  // Warm pool: returns a quit interrupted finish, and idle trees past the
  // pool's budget or age are retired (into the trash swept next).
  workspace.sweepPool();
  // Retired worktrees a quit left half-deleted finish deleting, below the UI.
  workspace.sweepTrash();
}

/**
 * Boot recovery, once the crew and the first mate exist: what the last
 * launch or quit left is said and carried on, once each, before anything
 * new arrives. Safe mode is a feed line; a steer's copies the last run cut
 * off hold its lane and cross again (`CrewSteer.resumeCrossing`); each job's
 * end the last run left reaches its owner once (`JobEnds`); a
 * cut-off that ended while the app was closed is heard first, so the inbox
 * and idle sweeps that follow deliver each lane's kept guidance as one turn;
 * wakes a previous version parked on the retired supervision lane go to the
 * first mate. Its steps after the first page of job ends run after the rest
 * of the start, the later pages and the idle sweep on turns of their own,
 * and it settles once the idle sweep has run.
 */
export async function recoverAtBoot(options: {
  /** This launch entered safe mode and switched the panels off. */
  enteredSafeMode: boolean;
  jobs: Pick<JobEnds, "recoverInTurns">;
  supervisor: Pick<CrewSupervisor, "reconcileCutOffs"> & {
    costLimits: Pick<CostLimits, "clearClosed">;
    steer: Pick<CrewSteer, "resumeCrossing">;
    watch: Pick<
      CrewWatch,
      "announceCarryOn" | "sweepInbox" | "reconcileIdleInTurns" | "holdJobDeliveries"
    >;
    turns: Pick<CrewTurns, "tellCrashHolds">;
  };
  inbox: Pick<InboxStore, "allFor" | "reassign">;
  /** Settles once the rows the idle sweep reads are in memory (`startReadsAhead`). */
  sweepRead: Promise<void>;
  now: () => number;
  broadcastEvent: (event: FmEvent) => void;
  /** Tells the first mate of the unasked stop this start follows; absent after any other end. */
  tellUnaskedStop?: (() => void) | undefined;
}): Promise<void> {
  const { supervisor, inbox, now, broadcastEvent } = options;
  if (options.enteredSafeMode) {
    // Safe mode is a fact the captain has to be told, not a silent loss:
    // one feed line that says what happened and where the switch is.
    broadcastEvent({ type: "firstmate_note", text: PANELS_SAFE_MODE_NOTE });
  }
  // Before anything can serve a lane, the job ends below included: a steer whose
  // copies the last run cut off holds its lane until they cross again.
  supervisor.steer.resumeCrossing();
  // Before the sweeps, so a crewmate's job end the last run left is on its
  // lane when they deliver. A few on each turn: told in one, they made the
  // start's longest stretch of the main thread (INF-17511). Their
  // deliveries start once the last is told, as they did from one stretch.
  const deliver = supervisor.watch.holdJobDeliveries();
  try {
    await options.jobs.recoverInTurns(afterDueTimers);
  } finally {
    deliver();
  }
  // A cost card the last version left up on a closed task comes down
  // before the stack is read: none of its choices can be taken (#526).
  supervisor.costLimits.clearClosed();
  // A cut-off that ended while the app was closed is heard first (its
  // `provider-back` makes the held lanes' rows due at once), so the boot
  // sweep delivers each lane's kept guidance as one turn.
  supervisor.reconcileCutOffs();
  supervisor.watch.announceCarryOn();
  // A lane the last run's unexpected end held carries nothing on: the
  // first mate hears it, once per hold (docs/inbox.md, "A turn the app
  // stops under twice").
  supervisor.turns.tellCrashHolds();
  options.tellUnaskedStop?.();
  void supervisor.watch.sweepInbox(now());
  // Wakes a previous version parked on the retired supervision lane still
  // name real work: hand them to the Firstmate rather than leaving them to
  // rot on a lane with no reader (S7c).
  const stranded = inbox.allFor(SUPERVISION_RECIPIENT);
  if (stranded.length > 0) {
    inbox.reassign(
      stranded.map((row) => row.id),
      FIRSTMATE_RECIPIENT,
    );
  }
  // Before the turns, so none of them waits for the disk. On turns of its own:
  // with this sweep in it, the start's one stretch of the main thread came
  // near the freeze line on a slow processor and a record the captain's size
  // (INF-15995).
  await options.sweepRead;
  await afterDueTimers();
  // The idle reconciler's boot sweep (docs/report-sort.md): a record the
  // ladder should already have acted on while the app was closed acts now,
  // from its saved clock and rung - once, never a storm, and its wakes
  // coalesce into one Firstmate turn.
  await supervisor.watch.reconcileIdleInTurns(now, afterDueTimers);
}
