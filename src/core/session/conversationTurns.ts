import { TurnStarts } from "../turnStarts";

/**
 * The crew's conversations opening again, one conversation per turn of the
 * main thread. Each opens in steps: beginning its open, taking the
 * conversation that opened, and sweeping its lane once its computer caught
 * up. An app start and a computer coming back each ask for every running
 * task's at once, and what follows each step - its restart written, its turn
 * begun - runs on through promises already settled, so 30 tasks held the main
 * thread 1.6 to 3 s in one turn (INF-17249). One instance for the process,
 * since each step takes the same thread whichever owner asks.
 */
const conversationTurns = new TurnStarts({ sliceMs: 0 });

/**
 * Runs `step` of the task's conversation now when no other conversation has
 * this turn or waits for one, else in a later turn, in the order asked. So a
 * conversation that opens alone never waits: what a settle did and the words
 * telling its crewmate stay in one turn.
 */
export function onConversationTurn<T>(taskId: string, step: () => Promise<T>): Promise<T> {
  return conversationTurns.start(step, taskId);
}

/** Waits for the turn of the task's conversation (`onConversationTurn`). */
export function conversationTurn(taskId: string): Promise<void> {
  return onConversationTurn(taskId, async () => {});
}
