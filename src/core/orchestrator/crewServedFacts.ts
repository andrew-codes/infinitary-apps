import type { SessionEvent } from "../session/session";
import { handedDirections, heardDirections, returnedDirections } from "./crewDirections";
import type { TaskRuntime } from "./crewRuntime";
import type { ReviewRead } from "./reviewHandoff";

/**
 * Every fact a crewmate's turn carries beside the stamped prompt, and the slot on its task that
 * remembers which conversation read it. A Claude conversation starts over when its stamped
 * prompt changes (`ClaudeSessionRecord.changedSinceStart`), so a fact that changes while a task
 * runs - the captain's computers, the zone's offset, the standing directions, the review
 * assignment, the pending requests - is served on a turn and held per conversation
 * (`crewDirections.ts`). This table names each fact's held slot, which the turn hands, the
 * session's events mark read, a prompt given back unread returns and a reopened conversation
 * forgets. A new changing fact is a row here, a block the turn composes in `composePrompt` and
 * `candidateFrameBytes`, and an entry in `crewPromptStability.test.ts`, which composes the stamp
 * with the facts its composer takes (the computer list, the zone's offset and the task's folders)
 * moved and requires the same hashes. The task's folders seldom change, yet ride a turn too: they
 * differ between tasks, and a prompt naming them would be new bytes for each one's provider cache.
 */
export const SERVED_FACTS = {
  directions: { held: "directions" },
  computers: { held: "heldComputers" },
  timeZone: { held: "heldTimeZone" },
  folders: { held: "heldFolders" },
  assignment: { held: "heldAssignment" },
  pending: { held: "heldPending" },
} as const satisfies Record<string, { held: keyof TaskRuntime }>;

export type ServedFact = keyof typeof SERVED_FACTS;

/** The blocks a turn serves, by fact; every row is named, `undefined` for one this turn does not serve. */
export type ServedBlocks = Record<ServedFact, string | undefined>;

const SERVED_NAMES = Object.keys(SERVED_FACTS) as ServedFact[];

/**
 * Notes each block this turn served as handed over, unread until its session says so. The
 * review a conversation read of its assignment rides with the assignment: `review` is held
 * even when the turn served no assignment text, so a later turn serves only what changed.
 */
export function handServedFacts(
  task: TaskRuntime,
  conversation: string,
  served: string,
  blocks: ServedBlocks,
  review?: { read: ReviewRead; serves: boolean },
): void {
  for (const name of SERVED_NAMES) {
    const block = blocks[name];
    if (block) task[SERVED_FACTS[name].held] = handedDirections(conversation, block, served);
  }
  if (review?.serves)
    task.heldReview = {
      ...handedDirections(conversation, blocks.assignment ?? "", served),
      review: review.read,
    };
}

/** What each fact's slot holds after one of its session's events. */
export function hearServedFacts(task: TaskRuntime, event: SessionEvent): void {
  for (const name of SERVED_NAMES) {
    const slot = SERVED_FACTS[name].held;
    task[slot] = heardDirections(task[slot], event);
  }
  task.heldReview = heardDirections(task.heldReview, event);
}

/** Input `served` came back unread, so every fact it carried is unread again. */
export function returnServedFacts(task: TaskRuntime, served: string): void {
  for (const name of SERVED_NAMES) returnSlot(task, SERVED_FACTS[name].held, served);
  returnSlot(task, "heldReview", served);
}

function returnSlot<Slot extends (typeof SERVED_FACTS)[ServedFact]["held"] | "heldReview">(
  task: Pick<TaskRuntime, Slot>,
  slot: Slot,
  served: string,
): void {
  task[slot] = returnedDirections(task[slot], served);
}

/** A conversation that may have started over or folded unheard holds none of them. */
export function forgetServedFacts(task: TaskRuntime): void {
  for (const name of SERVED_NAMES) task[SERVED_FACTS[name].held] = undefined;
  task.heldReview = undefined;
}
