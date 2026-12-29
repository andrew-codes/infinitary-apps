/**
 * Whether the keys every connection reads are reachable yet. The app starts
 * its panels before it builds Secrets and attaches the code-host sign-ins,
 * so a call or a look made in that gap would read a kept key as missing
 * (INF-17628). Each waits here instead: `open` once Secrets and the sign-ins
 * are attached, or `end` when a start fails or the app quits, which answers
 * the waiting ones that the app was not ready.
 */
export type KeysReady = {
  /** True once the keys are reachable; false when the app ended before that. */
  wait: () => Promise<boolean>;
  open: () => void;
  end: () => void;
};

export function keysReadyGate(): KeysReady {
  let resolve: (ready: boolean) => void = () => {};
  const promise = new Promise<boolean>((done) => {
    resolve = done;
  });
  return { wait: () => promise, open: () => resolve(true), end: () => resolve(false) };
}

/** What a call or a look says when the app ended before its keys were reachable. */
// i18n-exempt: words served to the crew and to panels, which stay English
export const KEYS_NOT_READY_WORDS =
  "Infinitary stopped before its Secrets and sign-ins were ready, so nothing ran. Try again once it has started.";
