import { type HoldAction, type HoldOwner, overridePasses } from "@shared/holds";
import { stepAsksCaptain } from "@shared/requiredActions";
import type { TaskDelivery, TaskGate, TaskRecord } from "../storage/taskRecords";

type Action = Extract<HoldAction, "close" | "start" | "move" | "merge">;
type Subject = Pick<TaskRecord, "gate" | "status"> & {
  delivery?: Pick<TaskDelivery, "captainWait" | "checkBack" | "override" | "headSha"> | null;
};
type Blocker = Pick<TaskRecord, "status" | "id" | "key">;
type Facts<T extends Blocker = TaskRecord> = {
  head?: string;
  passed?: ReadonlySet<string>;
  onStack?: (id: string) => boolean;
  assigned?: boolean;
  job?: () => boolean;
  waitingOn?: () => readonly T[];
  approvedBase?: () => boolean;
  tagStartable?: () => boolean;
  requested?: "captain" | "tool";
  restingGate?: TaskGate | null;
};

type Pass =
  | "start_now"
  | "link_tasks.remove"
  | "steer_crewmate"
  | "override.waits"
  | "override.decisions";
type Hold = {
  kind: "start-waits" | "waits" | "decisions";
  reason: "gate" | "captain-wait" | "dependency" | "tag" | "assigned" | "job";
  endedBy: HoldOwner;
  calls: Pass[];
  task?: Blocker;
};

/** A dropped predecessor never clears a start, even though its work has ended. */
export function blockerCleared(blocker: Pick<TaskRecord, "status">): boolean {
  return blocker.status === "done";
}

export function liveBlocker(blocker: Pick<TaskRecord, "status">): boolean {
  return blocker.status === "open" || blocker.status === "active";
}

type Gated = Pick<Subject, "status" | "gate">;

/** Only the sweep of open work spends an allowance reset. A real account hold is a separate fact. */
export function liveGate(record: Gated | undefined): TaskGate | null {
  if (!record) return null;
  const { status, gate } = record;
  return status === "open" || (status === "active" && gate?.kind !== "quota-reset") ? gate : null;
}

/** Saved and proposed gates need words even when there is no live row yet. */
export function gateFacts(gate: TaskGate | null | undefined) {
  const decision = gate?.kind === "captain" ? gate : null;
  const continuation = gate?.kind === "at-time" ? gate : null;
  const allowance = gate?.kind === "quota-reset" ? gate : null;
  return {
    decision,
    continuation,
    allowance,
  };
}

export function liveGates(record: Gated | undefined) {
  return gateFacts(liveGate(record));
}

/**
 * The live captain gate that asks the captain now: none on a step whose card
 * is still held on its waits (`stepAsksCaptain`), whose gate names its card
 * and holds it as before but asks nothing until the card comes up
 * (docs/required-actions.md, "A step's waits"). Holds read `liveGates`.
 */
export function askingDecision(
  record: (Gated & { delivery?: Pick<TaskDelivery, "captainAction"> | null }) | undefined,
): TaskGate | null {
  const decision = liveGates(record).decision;
  const step = record?.delivery?.captainAction;
  return decision && step && !stepAsksCaptain(step) ? null : decision;
}

/** A timeline event can predate the current gate shape. */
export function matchesTimedHold(
  written: { kind?: unknown; until?: unknown } | undefined,
  until: number,
) {
  return written?.kind === "at-time" && written.until === until;
}

export function capturedGate({ gate }: Pick<Gated, "gate">) {
  return gate ? { kind: gate.kind, ...(gate.ref ? { ref: gate.ref } : {}) } : null;
}

function gateFor(record: Subject, action: Action, facts: Facts<Blocker>) {
  const gate = liveGate(record);
  if (!gate) return null;
  const card = gateFacts(gate).decision?.ref;
  if (action === "move" && card && facts.onStack && !facts.onStack(card)) return null;
  // Explicit Start spends a gate. A required step rests on its own card between event waits.
  if (action === "start" && (facts.requested || gate.kind === facts.restingGate?.kind)) return null;
  if (action === "merge") {
    if (card && facts.passed?.has(card)) return null;
    const back = record.delivery?.checkBack;
    if (gateFacts(gate).continuation && back && gate.until === back.until) return null;
  }
  return gate;
}

/** Calls pass the named hold only. An override still requires the captain's words at its version. */
export function taskHolds<T extends Blocker = TaskRecord>(
  record: Subject,
  action: Action,
  facts: Facts<T> = {},
) {
  const holds: Hold[] = [];
  const open = record.status === "open";
  const closing = action === "merge" || action === "close";
  const head = action === "merge" ? facts.head : record.delivery?.headSha;
  const decisionsPassed = closing && overridePasses(record.delivery, "decisions", head);
  const waitsPassed = closing && overridePasses(record.delivery, "waits", head);
  const wait = record.delivery?.captainWait;
  const captainWait =
    closing &&
    !decisionsPassed &&
    !(action === "merge" && wait?.cardId && facts.passed?.has(wait.cardId))
      ? wait
      : undefined;
  if (captainWait)
    holds.push({
      kind: "decisions",
      reason: "captain-wait",
      endedBy: "captain",
      calls: open ? ["override.decisions"] : ["steer_crewmate", "override.decisions"],
    });
  let gate = gateFor(record, action, facts);
  if (gate) {
    const endedBy = gateFacts(gate).decision ? "captain" : "outside";
    const decision = endedBy === "captain" || action === "merge";
    if (decision ? decisionsPassed : waitsPassed) gate = null;
    else
      holds.push({
        kind: !closing ? "start-waits" : decision ? "decisions" : "waits",
        reason: "gate",
        endedBy,
        calls: closing
          ? [decision ? "override.decisions" : "override.waits"]
          : action === "start" && open
            ? ["start_now"]
            : [],
      });
  }
  let blockers: T[] = [];
  if (action === "move") {
    if (facts.assigned)
      holds.push({ kind: "start-waits", reason: "assigned", endedBy: "firstmate", calls: [] });
    // The dead-edge wake only watches open work. A dropped predecessor in the backlog has no mover.
    if (!holds.length)
      blockers = (facts.waitingOn?.() ?? []).filter((task) => open || liveBlocker(task));
    if (!holds.length && !blockers.length && facts.job?.())
      holds.push({ kind: "start-waits", reason: "job", endedBy: "crewmate", calls: [] });
  } else if (action === "start") {
    // The captain's own Start of work already in the backlog is unconditional.
    if (open || facts.requested !== "captain")
      blockers = (facts.waitingOn?.() ?? []).filter((task) => !blockerCleared(task));
    if (open && blockers.length && facts.approvedBase?.()) blockers = [];
    if (open && !blockers.length && facts.tagStartable && !facts.tagStartable())
      holds.push({ kind: "start-waits", reason: "tag", endedBy: "outside", calls: [] });
  } else if (!waitsPassed) blockers = (facts.waitingOn?.() ?? []).filter(liveBlocker);
  for (const task of blockers)
    holds.push({
      kind: closing ? "waits" : "start-waits",
      reason: "dependency",
      task,
      endedBy:
        task.status === "dropped" ? "firstmate" : task.status === "done" ? "outside" : "crewmate",
      calls: closing ? ["override.waits"] : task.status === "done" ? [] : ["link_tasks.remove"],
    });
  return { holds, gate, ...gateFacts(gate), captainWait, blockers, decisionsPassed, waitsPassed };
}
