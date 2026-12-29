import { formatDateTime } from "@shared/i18n/format";
import { seatTool } from "../axi/appToolWords";
import type { TaskRecord } from "../storage/taskRecords";
import { taskHolds } from "../tasks/taskHolds";
import { levelGateEnd } from "./intake";
import { gateOwner } from "./waitOwner";

/**
 * Whose a task's gate is, for a refusal served to the first mate
 * (INF-15889's plan, "close refusals name the first mate's own way"): a
 * question reaches the captain only when the captain owns the wait. A
 * crewmate's declared wait on the captain (`captainWait`) or a parked
 * decision (`captain`) is theirs; a time, an app update, a running job's
 * check-back and an allowance reset on open work each ends by itself, so the
 * refusal names that owner and the first mate's way instead of the captain's
 * decision.
 * Undefined when no gate holds the task, or a parked decision whose card no
 * longer holds the captain's turn (`kept`, as `WaitOwners` reads it).
 */
export function gateOwnerWords(
  record: Pick<TaskRecord, "gate" | "status" | "delivery">,
  kept: (cardId: string) => boolean,
  reading = taskHolds(record, "close"),
): { owner: "captain" | "other"; text: string } | undefined {
  const { gate, captainWait, holds, decision, allowance } = reading;
  const owner = holds[0]?.endedBy === "captain" ? "captain" : "other";
  // i18n-exempt: served to the first mate inside a close's refusal, never shown to a person
  if (captainWait)
    return {
      owner,
      text: `its crewmate's last report waits on the captain's decision. If the record or the captain's earlier answers already settle what it asks, give its crewmate that answer with ${seatTool("steer_crewmate")}, which ends the wait; only a question the captain alone can answer goes to them on a card.`,
    };
  if (!gate) return undefined;
  // A parked decision is the captain's only while its card still holds their
  // turn, read as the next-move check and the ladder read it (`gateOwner`).
  if (decision)
    return !decision.ref || kept(decision.ref)
      ? // i18n-exempt: served to the first mate inside a close's refusal, never shown to a person
        { owner, text: "it still waits on the captain's decision." }
      : undefined;
  // i18n-exempt: served to the first mate inside a close's refusal, never shown to a person
  const after =
    record.status === "open"
      ? "it starts by itself then, so leave it waiting."
      : "its crewmate goes on by itself then, so leave it waiting and close it once that turn reports.";
  // i18n-exempt: served to the first mate inside a close's refusal, never shown to a person
  const nobody = "The captain owns no part of this wait";
  if (allowance) {
    // i18n-exempt: served to the first mate inside a close's refusal, never shown to a person
    const end = gate.ref?.startsWith("bucket:")
      ? `a ${gate.ref.slice(7)} model ${levelGateEnd(gate, "has allowance again")}`
      : `${gate.ref ? `${gate.ref}'s` : "the plan's"} allowance resets`;
    // i18n-exempt: served to the first mate inside a close's refusal, never shown to a person
    return { owner, text: `it waits until ${end}. ${nobody}: ${after}` };
  }
  const at = gate.until !== undefined ? formatDateTime(gate.until) : undefined;
  const back = record.delivery?.checkBack;
  // i18n-exempt: served to the first mate inside a close's refusal, never shown to a person
  if (back && back.until === gate.until)
    return {
      owner,
      text: `its crewmate looks at its running job again${at ? ` at ${at}` : ""}, waiting for ${back.waitingFor}. ${nobody}: the job's end or that time wakes its crewmate, so wait for its report, then close it.`,
    };
  if (gate.update) {
    // i18n-exempt: served to the first mate inside a close's refusal, never shown to a person
    const where =
      gate.update.device === null
        ? "the computer the first mate lives on"
        : "the computer it runs on";
    // i18n-exempt: served to the first mate inside a close's refusal, never shown to a person
    const version = gate.update.version ? ` to ${gate.update.version} or later` : "";
    // i18n-exempt: served to the first mate inside a close's refusal, never shown to a person
    return {
      owner,
      text: `it waits until Infinitary is updated on ${where}${version}${at ? `, or until ${at}` : ""}. ${nobody}: ${after}`,
    };
  }
  const reason = gate.reason?.trim();
  // i18n-exempt: served to the first mate inside a close's refusal, never shown to a person
  return {
    owner,
    text: `it is held${at ? ` until ${at}` : ""}${reason ? ` (${reason})` : ""}. ${nobody}: ${after}`,
  };
}
