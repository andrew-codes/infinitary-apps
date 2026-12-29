/**
 * Secrets card presses that ask the system to confirm the person run one at a
 * time for each protected owner (docs/secrets.md, "Trusted approvals"). Each
 * press reads what it confirms - whether its use still waits, the window its
 * confirmation gets and any decision it would save - when its turn starts,
 * never when it was pressed: a press waiting behind another's open prompt
 * would otherwise spend its window, or build on decisions the earlier press
 * changes, before its own prompt shows.
 */
const turns = new WeakMap<object, Promise<unknown>>();

export function inPressTurn<T>(owner: object, run: () => Promise<T>): Promise<T> {
  const turn = (turns.get(owner) ?? Promise.resolve()).then(run, run);
  turns.set(
    owner,
    turn.catch(() => undefined),
  );
  return turn;
}
