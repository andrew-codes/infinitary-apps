import { englishOf, type SaidPart, said, saidPart, saidPartSchema } from "@shared/i18n/said";
import { appTool } from "../axi/appToolWords";
import type { Batches } from "../batches/batches";
import { type LineLoop, loopNotePlain } from "../batches/line";
import { behindNotePlain, type LineBehind } from "../batches/lineBehind";
import { BATCH_WAITING_WORDS, type Forge } from "../forge";
import { numberLabel } from "./changeContext";
import type { MergeAttempt, MergeGuard } from "./changeMerge";
import { reasonOf } from "./mergeOutcome";

/** The line's own hold on a change, for Activity: the task it waits on, while the merge's answer lists every wait. */
const loopSaid = (loop: LineLoop): SaidPart =>
  saidPart("settleHoldBatchLoop", { task: loop.path[0] ?? loop.returnsTo ?? "" });
const behindSaid = (behind: LineBehind): SaidPart =>
  saidPart("settleHoldBatchBehind", { task: behind.taskId });

/**
 * What a change's place in its batch answers a run of its kept merge
 * (docs/forge.md, "Batches of your own"): merged with the batch, whose
 * receipt names the change's own commit; waiting; left out; sent back; or
 * the only change of a failed batch. Undefined when it has no place at the
 * approved version, so the run puts it in line.
 */
export function batchPlaceAttempt(
  forge: Forge,
  place: ReturnType<Batches["standing"]>,
  guard: Pick<MergeGuard, "head">,
): MergeAttempt | undefined {
  if (place?.state === "merged") {
    const label = numberLabel(forge, place.receipt.number);
    const lineSaid = forge.place
      ? said("mergedWithBatchOn", { change: label, place: forge.place })
      : said("mergedWithBatchWhereItLives", { change: label });
    const line = englishOf(lineSaid);
    const url = place.receipt.url;
    // The close's line as a fact: the batch's merge line and its address.
    const linePart = saidPartSchema.safeParse(lineSaid);
    const textSaid = !linePart.success
      ? undefined
      : url
        ? said("recordClosedMergeLineAt", { line: linePart.data, url })
        : said("recordClosedMergeLine", { line: linePart.data });
    return {
      ok: true,
      text: `${line}.${url ? ` ${url}` : ""}`,
      ...(textSaid ? { textSaid } : {}),
      line,
      lineSaid,
      receipt: {
        head: guard.head,
        ...(place.receipt.sha ? { sha: place.receipt.sha } : {}),
      },
    };
  }
  if (place?.state === "waiting" && place.loop) {
    const note = loopNotePlain(place.loop);
    return {
      ok: false,
      // i18n-exempt: served to the crewmate in the merge answer, stays English
      text: `Cannot merge yet: ${note}. The change stays in line until that loop breaks, then goes in this project's next batch.`,
      plain: note,
      plainSaid: loopSaid(place.loop),
      stop: "queue",
    };
  }
  if (place?.state === "waiting" && place.behind) {
    const note = behindNotePlain(place.behind);
    return {
      ok: false,
      // i18n-exempt: served to the crewmate in the merge answer, stays English
      text: `Cannot merge yet: ${note}. The change stays in line until that task's change is back in line or that task closes, then goes in this project's next batch.`,
      plain: note,
      plainSaid: behindSaid(place.behind),
      stop: "queue",
    };
  }
  if (place?.state === "waiting")
    return {
      ok: false,
      text:
        place.place === "line"
          ? `Cannot merge yet - ${BATCH_WAITING_WORDS}: the change is approved and in line for this project's next batch.`
          : `Cannot merge yet - ${BATCH_WAITING_WORDS}: the change is in batch ${place.number === undefined ? "being opened" : numberLabel(forge, place.number)}${place.place !== "held" ? ", whose checks have not passed yet" : place.hold === "rules" ? `, which ${forge.place ?? "the project's host"} holds for a required review or another rule on the main branch` : place.hold === "merge-way" ? ", which is held because it could not be merged where the project lives" : ", which is held until its failed checks are answered"}.`,
      ...reasonOf(saidPart("settleHoldBatchWaiting")),
      stop: "queue",
    };
  // Its crewmate was told to rebuild it on the open batch's version now: the
  // rebuilt version goes in line behind that batch once declared, so nothing
  // else is asked (docs/forge.md, "A change rebuilt on an open batch").
  if (place?.state === "left-out" && place.rebuild)
    return {
      ok: false,
      text: `Cannot merge yet: the change was left out of its batch because ${place.reason}. Its crewmate was told to rebuild it on its batch's version ${place.rebuild.head} (branch ${place.rebuild.branch}) and declare that push with ${appTool("check_change")} conflictRepair, giving ${place.rebuild.head} as newBase; the rebuilt version then goes in line behind that batch's changes and those already waiting, for the next batch.`,
      plain: place.reason,
      plainSaid: saidPart("settleHoldBatchLeftOut"),
      stop: "queue",
    };
  // A clash only with a change ahead that is not merged yet: nothing can be
  // done until that batch merges or that change leaves it, and the batch
  // runs this merge again then.
  if (place?.state === "left-out" && place.ahead)
    return {
      ok: false,
      text: `Cannot merge yet: the change was left out of its batch because ${place.reason}. Nothing can be done yet, since the branch work goes into does not hold that change; the merge goes on once that batch merges or that change leaves it.`,
      plain: place.reason,
      plainSaid: saidPart("settleHoldBatchLeftOut"),
      stop: "queue",
    };
  if (place?.state === "left-out")
    return {
      ok: false,
      text: `Cannot merge: the change was left out of its batch because ${place.reason}.`,
      plain: place.reason,
      plainSaid: saidPart("settleHoldBatchLeftOut"),
      stop: "conflict",
    };
  // Sent back from its batch at this version: its approval waits for a declared repair, as a failed batch of one's does.
  if (place?.state === "sent-back")
    return {
      ok: false,
      text: `Cannot merge yet - the change was sent back from its batch${place.number === undefined ? "" : ` ${numberLabel(forge, place.number)}`}: ${place.reason.trim()}${/[.!?]$/.test(place.reason.trim()) ? "" : "."} Its crewmate repairs it in a new version.`,
      ...reasonOf(saidPart("settleHoldBatchSentBack")),
      notGreen: true,
      stop: "checks",
    };
  if (place?.state === "failed")
    return {
      ok: false,
      text: `Cannot merge yet - the checks of its batch${place.number === undefined ? "" : `, ${numberLabel(forge, place.number)},`} failed${place.checks.length ? `: ${place.checks.join(", ")}` : ""}. Its crewmate reads them there and repairs the change in a new version.`,
      ...reasonOf(saidPart("settleHoldBatchChecksFailed")),
      notGreen: true,
      stop: "checks",
    };
  return undefined;
}

/**
 * The answer that puts a change in line when the line holds it from the next batch: a loop
 * of waits, or a task out of the line it waits behind. `subject` names the change and `then`
 * says how it merges once it can go. Undefined for a change that goes with the next batch.
 */
export function heldInLine(
  place: ReturnType<Batches["standing"]>,
  subject: string,
  then: string,
): MergeAttempt | undefined {
  if (place?.state !== "waiting") return undefined;
  // i18n-exempt: served to the crewmate in the merge answer, stays English
  const held = place.loop
    ? { note: loopNotePlain(place.loop), said: loopSaid(place.loop), until: "that loop breaks" }
    : place.behind
      ? {
          note: behindNotePlain(place.behind),
          said: behindSaid(place.behind),
          until: "that task's change is back in line or that task closes",
        }
      : undefined;
  if (!held) return undefined;
  return {
    ok: false,
    // i18n-exempt: served to the crewmate in the merge answer, stays English
    text: `Approved and in line: ${held.note}. ${subject} stays in line until ${held.until}, then ${then}`,
    plain: held.note,
    plainSaid: held.said,
    stop: "queue",
  };
}
