import * as m from "@shared/i18n/messages.generated";
import { type ReactNode, useId, useRef } from "react";
import { useModalKeys } from "../design/core/modalKeys";
import { CHEVRON } from "./icons";

/**
 * A sheet over the phone layout (design skill PhoneView): the title inline in
 * the middle of its bar, Back at the start while a page is open and Done at
 * the end. A `full` sheet takes the screen's height; a fitted one is as tall
 * as its rows and never past half. Escape goes back a page first, then closes.
 */
export function PhoneSheet({
  title,
  full = false,
  back,
  onClose,
  name,
  children,
}: {
  title: string;
  full?: boolean;
  back?: { label: string; run: () => void } | undefined;
  onClose: () => void;
  /** The sheet's `data-phone-sheet` value, for landings and tests. */
  name: string;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const heading = useId();
  useModalKeys(root, back?.run ?? onClose);
  return (
    <div className="phone-scrim" data-phone-sheet={name}>
      <button
        type="button"
        className="phone-scrim-close"
        tabIndex={-1}
        aria-hidden="true"
        onClick={onClose}
      />
      <div
        ref={root}
        className="phone-sheet"
        data-full={full ? "" : undefined}
        role="dialog"
        aria-modal="true"
        aria-labelledby={heading}
      >
        <header className="phone-sheet-bar">
          {back ? (
            <button
              type="button"
              className="phone-icon"
              data-phone-back=""
              aria-label={back.label}
              onClick={back.run}
            >
              <span className="phone-back-mark">{CHEVRON}</span>
            </button>
          ) : (
            <span />
          )}
          <h1 id={heading}>{title}</h1>
          <button type="button" className="phone-done" data-phone-done="" onClick={onClose}>
            {m.phoneCommonDone()}
          </button>
        </header>
        <div className="phone-sheet-body" data-phone-scroll="">
          {children}
        </div>
      </div>
    </div>
  );
}
