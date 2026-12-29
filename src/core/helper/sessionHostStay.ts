import { judgeStay, StaleStay } from "@shared/workStay";
import type { SessionHostOptions } from "./sessionHostOptions";
import { messageOf, type OutboxTask, type SessionHostOutbox } from "./sessionHostOutbox";

/** What a task's stay reads and clears of what `SessionHost` holds of it. */
export type StayHeld = OutboxTask & {
  chain: Promise<unknown>;
  orders: Map<string, unknown>;
  account: unknown;
};

/** What `SessionHost` lends the stay's judgment (`heldStay`). */
export type StayHost<H extends StayHeld> = {
  readonly options: Pick<SessionHostOptions, "tasks" | "leftovers" | "stayBegan" | "log">;
  readonly outbox: Pick<SessionHostOutbox, "writeOut" | "letGoOfEvents">;
  closeTask(held: H): Promise<void>;
};

/**
 * This computer's one judgment of the stay an order names (docs/helper.md,
 * "A task's stay"): an earlier stay's order is refused, typed, before
 * anything is done; a later stay ends what this computer holds of the
 * one before, which is that stay's to clear, then begins; the current
 * stay passes. A task held from before stays were numbered takes the
 * named stay as its own, as it held it before.
 */
export async function heldStay<H extends StayHeld>(
  host: StayHost<H>,
  held: H,
  named: number,
): Promise<void> {
  const verdict = judgeStay(held.state.stay ?? 0, named);
  if (verdict.kind === "earlier") throw new StaleStay(held.task, verdict);
  if (verdict.kind === "current") return;
  if (held.state.stay === undefined) {
    held.state = { ...held.state, stay: named };
    // Kept with the task's folder once there is one: an order before it,
    // such as a move's seed, makes none.
    if (host.options.tasks.has(held.task)) host.outbox.writeOut(held);
    host.options.stayBegan?.(held.task, named);
    return;
  }
  const begin = held.chain.then(() => beginStay(host, held, named));
  held.chain = begin.catch(() => undefined);
  await begin;
}

/**
 * Ends what this computer holds of a task's stay before `stay`, as a close
 * that keeps the task's keeps does, since the task goes on: its
 * conversation, commands, jobs and stops. The ended stay's unsent events
 * and applied orders go, since its home takes none of them, and the new
 * stay numbers its turns and events from the start, as on a computer that
 * held nothing. The working copy stays: a move's seed owns it.
 */
async function beginStay<H extends StayHeld>(
  host: StayHost<H>,
  held: H,
  stay: number,
): Promise<void> {
  const { options } = host;
  if ((held.state.stay ?? 0) >= stay) return;
  if (!held.state.closed) {
    await host.closeTask(held);
    await options.leftovers?.(held.task, { keeps: "keep" }).catch((error: unknown) =>
      options.log?.(
        // i18n-exempt: a log line, never shown to a person
        `could not stop what ${held.task}'s ended stay left running: ${messageOf(error)}`,
      ),
    );
  }
  host.outbox.letGoOfEvents(held);
  held.orders.clear();
  await options.tasks.forgetOrders(held.task);
  held.account = undefined;
  held.refused = false;
  held.state = { turn: 0, seq: 0, kept: 0, closed: false, stay };
  held.synced = 0;
  held.through = 0;
  host.outbox.writeOut(held);
  await options.tasks.outboxWritten(held.task);
  options.stayBegan?.(held.task, stay);
  options.log?.(
    // i18n-exempt: a log line, never shown to a person
    `${held.task} began stay ${stay} here; what its earlier stay held here ended`,
  );
}

/** The stay a task's state holds, as `call`, `roster` and the outbox name it. */
export function stayOf(held: { state: { stay?: number } }): { stay?: number } {
  return held.state.stay === undefined ? {} : { stay: held.state.stay };
}
