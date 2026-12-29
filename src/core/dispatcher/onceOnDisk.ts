import * as m from "@shared/i18n/messages.generated";
import { invokeContract } from "@shared/ipc";
import type { CoreDispatch } from "../dispatcher";

/**
 * A change that is made, though the disk did not confirm its save. It carries what
 * the change answered, so whoever tells the person can say the change is made: read
 * as a refusal, it had a person send a message again that was already acted on.
 */
export class SaveUnconfirmed extends Error {
  constructor(
    readonly value: unknown,
    cause: unknown,
  ) {
    super(m.recordNotOnDisk(), { cause });
  }
}

/**
 * `answer` as a person's window or phone hears it: the change it carries, once `told`
 * said the disk did not confirm its save. Every other refusal passes on.
 */
export async function asMade<T>(answer: Promise<T>, told: () => void): Promise<T> {
  try {
    return await answer;
  } catch (error) {
    if (!(error instanceof SaveUnconfirmed)) throw error;
    told();
    return error.value as T;
  }
}

/**
 * `answer`, with each change answered only once what it saved is on the disk
 * (`OnDisk`; docs/architecture.md, "An answer waits for the disk"). A read
 * answers at once, and so does a refusal.
 *
 * A work computer's events promise nothing about the disk but what they say is
 * kept, which `PlacedRequests` syncs itself: waiting here too would have every
 * batch of a running turn's words sync the record.
 */
export function onceOnDisk(answer: CoreDispatch, onDisk: () => Promise<void>): CoreDispatch {
  return ((channel, rawArgs, actor, viewer) => {
    const answered = answer(channel, rawArgs, actor, viewer);
    if (invokeContract[channel]?.effect !== "change" || channel === "inf:work:events")
      return answered;
    return answered.then(async (value) => {
      try {
        await onDisk();
      } catch (cause) {
        throw new SaveUnconfirmed(value, cause);
      }
      return value;
    });
  }) as CoreDispatch;
}
