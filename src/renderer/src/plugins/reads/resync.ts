import type { ReadRound } from "./oneTime";

type Refresh = (round?: ReadRound) => void;

/**
 * Every read this window holds, read again (docs/view.md): an app
 * controlling Firstmate on another Mac calls it when that Mac could not
 * replay what this one missed - it restarted, or this Mac was away too long -
 * so each panel, record and frame takes the other Mac's state as it is now.
 */

const listeners = new Set<Refresh>();

export function onResync(listener: Refresh): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function resyncReads(round?: ReadRound): void {
  for (const listener of [...listeners]) listener(round);
}

/**
 * Every read this window holds whose last run failed, run again
 * (docs/view.md): nothing else asks a refused read a second time until
 * something it declares changes, so a record opened while the link was down
 * would stay unread. The store calls it when the link comes back, and a
 * record's Try again when it is pressed. A read that did not fail is left alone.
 */

const retryListeners = new Set<Refresh>();

export function onRetryFailed(listener: Refresh): () => void {
  retryListeners.add(listener);
  return () => {
    retryListeners.delete(listener);
  };
}

export function retryFailedReads(round?: ReadRound): void {
  for (const listener of [...retryListeners]) listener(round);
}
