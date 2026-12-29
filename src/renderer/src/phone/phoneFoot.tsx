import * as m from "@shared/i18n/messages.generated";
import { type RefObject, useLayoutEffect } from "react";
import { useShellStore } from "../app/store";
import { changesOff, changesOffWords, isView } from "../devices/viewWords";

/** The most of the screen's height the message box grows to while a long message is typed. */
export const PHONE_PROMPT_SHARE = 0.3;

/**
 * Publishes how much of the page's foot the message box, its notices and the
 * last turn over it take, as `--phone-foot`, which the card and the scene end above.
 */
export function usePhoneFoot(
  ref: RefObject<HTMLElement | null>,
  phone: boolean,
  lane: number,
): void {
  useLayoutEffect(() => {
    const foot = ref.current;
    if (!phone || !foot) return;
    const root = document.documentElement;
    const publish = () => root.style.setProperty("--phone-foot", `${foot.offsetHeight + lane}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(foot);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--phone-foot");
    };
  }, [ref, phone, lane]);
}

/** Why the box is dimmed, under it: the one place the page says changes are off. */
export function PhoneChangesOff() {
  const words = useShellStore((s) => {
    if (!isView(s.thisMac) || !changesOff(s.thisMac)) return null;
    return s.thisMac.readOnly === null
      ? m.phoneReachChangesOff({ computer: s.thisMac.name })
      : changesOffWords(s.thisMac);
  });
  return words ? (
    <p className="phone-changes-off" role="status">
      {words}
    </p>
  ) : null;
}
