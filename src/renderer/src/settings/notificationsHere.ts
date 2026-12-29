import type { NotificationsHere } from "@shared/browserPush";
import * as m from "@shared/i18n/messages.generated";
import { useEffect, useState } from "react";

type State = NotificationsHere["state"];

/** Read when a press or an effect asks, so a page also draws where no window runs. */
const browsersApi = () => window.infinitary.devices.browsers;

/**
 * Whether cards notify the browser this window runs in, and the press that has
 * it ask the person (docs/browser-door.md, "Notifications"). `changed` is read
 * again as it changes, and so is the browser as focus comes back, since its own
 * settings may have changed meanwhile. A press runs the ask at once: Safari
 * takes the question only inside the press itself.
 */
export function useNotificationsHere(changed?: unknown): {
  here: State | null;
  busy: boolean;
  turnOn: () => void;
} {
  const [here, setHere] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `changed` is the reason to read again.
  useEffect(() => {
    let live = true;
    const read = () =>
      void browsersApi()
        .notificationsHere()
        .then(
          ({ state }) => live && setHere(state),
          () => undefined,
        );
    read();
    window.addEventListener("focus", read);
    return () => {
      live = false;
      window.removeEventListener("focus", read);
    };
  }, [changed]);
  const turnOn = () => {
    setBusy(true);
    void browsersApi()
      .notifyHere()
      .then(
        ({ state }) => setHere(state),
        () => setHere("failed"),
      )
      .finally(() => setBusy(false));
  };
  return { here, busy, turnOn };
}

/** What a browser whose notifications are not on says, and its button where a press can help. */
export function notifyWords(here: "ask" | "failed" | "blocked"): { say: string; press?: string } {
  switch (here) {
    case "ask":
      return { say: m.devicesBrowserNotifySay(), press: m.devicesBrowserNotifyTurnOn() };
    case "failed":
      return { say: m.devicesBrowserNotifyFailed(), press: m.devicesBrowserTryAgain() };
    case "blocked":
      return { say: m.devicesBrowserNotifyBlocked() };
  }
}
