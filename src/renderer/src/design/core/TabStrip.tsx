import type React from "react";
import { useRef } from "react";
import { focusWithRing } from "../focus";
import "./tabStrip.css";

export type StripTab = {
  id: string;
  label: string;
  /**
   * While the tab carries a `--warn` mark: its accessible name, its label and
   * why it is marked. Absent for no mark.
   */
  marked?: string;
};

/**
 * A strip of tabs (design skill `components/core/TabStrip`): one Tab stop,
 * the chosen tab; ← and → (mirrored right to left), Home and End move to
 * another tab and show it, with focus following (docs/keyboard.md).
 */
export function TabStrip({
  label,
  tabs,
  chosen,
  onChoose,
  tabId,
  panelId,
  data,
}: {
  /** The strip's accessible name. */
  label: string;
  tabs: readonly StripTab[];
  chosen: string;
  onChoose: (id: string) => void;
  tabId: (id: string) => string;
  panelId: (id: string) => string;
  /** The `data-` attribute each tab carries its id in, for tests and landings. */
  data: string;
}) {
  const list = useRef<HTMLDivElement | null>(null);
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    // Right-to-left languages draw the first tab on the right, so the arrows follow the drawing.
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const at = Math.max(
      0,
      tabs.findIndex((tab) => tab.id === chosen),
    );
    const step =
      event.key === "ArrowRight" ? (rtl ? -1 : 1) : event.key === "ArrowLeft" ? (rtl ? 1 : -1) : 0;
    const to =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? tabs.length - 1
          : step !== 0
            ? (at + step + tabs.length) % tabs.length
            : null;
    if (to === null) return;
    event.preventDefault();
    const next = tabs[to];
    if (!next) return;
    onChoose(next.id);
    const button = list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to];
    if (button) focusWithRing(button);
  };
  return (
    <div
      ref={list}
      role="tablist"
      aria-label={label}
      className="fm-tab-strip"
      onKeyDown={onKeyDown}
    >
      {tabs.map((tab) => {
        const selected = tab.id === chosen;
        return (
          <button
            key={tab.id}
            id={tabId(tab.id)}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={panelId(tab.id)}
            {...(tab.marked ? { "aria-label": tab.marked } : {})}
            tabIndex={selected ? 0 : -1}
            className="fm-tab-strip-tab"
            {...{ [`data-${data}`]: tab.id }}
            data-marked={tab.marked ? "" : undefined}
            onClick={() => {
              if (!selected) onChoose(tab.id);
            }}
          >
            <span className="fm-tab-strip-words">{tab.label}</span>
            {tab.marked ? <span className="fm-tab-strip-mark" aria-hidden="true" /> : null}
          </button>
        );
      })}
    </div>
  );
}
