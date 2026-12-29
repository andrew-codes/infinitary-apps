import { type RefObject, useLayoutEffect, useRef } from "react";

/** FocusOptions as Chromium takes them; TypeScript's DOM types do not name `focusVisible` yet. */
type RingFocusOptions = FocusOptions & { focusVisible?: boolean };

/**
 * Puts focus on `element` and draws its ring (design skill: `--focus-ring`),
 * for focus a key moved that this document never heard: the main process
 * hears F6 and the window's other keys before any page does
 * (docs/keyboard.md), so a page cannot tell on its own that a key moved it.
 */
export function focusWithRing(element: HTMLElement, options: FocusOptions = {}): void {
  const ring: RingFocusOptions = { ...options, focusVisible: true };
  element.focus(ring);
}

/**
 * Where focus goes when a control goes away while it holds it, as a call's
 * End does on its own press: without this the keyboard is left nowhere.
 */
export type LeavesFocusTo = (leaving: HTMLElement) => HTMLElement | null | undefined;

/** Gives focus to `to`'s answer when the element `ref` holds at mount leaves while focus is inside it. */
export function useLeavesFocusTo(
  ref: RefObject<HTMLElement | null>,
  to: LeavesFocusTo | undefined,
): void {
  const next = useRef(to);
  next.current = to;
  useLayoutEffect(() => {
    const leaving = ref.current;
    return () => {
      if (!leaving?.contains(document.activeElement)) return;
      const element = next.current?.(leaving);
      // React hears no focus while it takes the control out, so this waits until it has.
      queueMicrotask(() => {
        if (element && document.activeElement === document.body) focusWithRing(element);
      });
    };
  }, [ref]);
}
