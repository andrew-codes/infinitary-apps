import type React from "react";
import { useState } from "react";
import { useInPlaceReveal } from "../reveals";

export type FoldProps = {
  label: React.ReactNode;
  /** What a reader learns without opening it: counts, mostly. */
  trailing?: React.ReactNode;
  /** `beside` keeps the trailing words next to the label, `end` at the row's far end. */
  align?: "beside" | "end";
  /** Uncontrolled initial state; folded is the calm default. */
  defaultOpen?: boolean;
  /** Controlled state. Pass it with `onToggle` to own the open/closed bit. */
  open?: boolean;
  onToggle?: (open: boolean) => void;
  /** Extra attributes of the row's button, such as a hook or a roving stop's. */
  button?: React.ButtonHTMLAttributes<HTMLButtonElement> & Record<`data-${string}`, unknown>;
  children?: React.ReactNode;
};

/**
 * A row of a card that says its counts and opens to the rest (design skill
 * `components/panel/Panel`): the caret leads and turns a quarter on open, so rows of them read
 * down one edge. A button of its own, which Tab reaches and Enter or Space opens with focus kept.
 */
export function Fold({
  label,
  trailing,
  align = "beside",
  defaultOpen = false,
  open,
  onToggle,
  button,
  children,
}: FoldProps) {
  const [uncontrolled, setUncontrolled] = useState(defaultOpen);
  const [hover, setHover] = useState(false);
  const isOpen = open ?? uncontrolled;
  const reveal = useInPlaceReveal(isOpen);
  return (
    <div style={{ borderBlockStart: "1px solid var(--line-1)" }}>
      <button
        type="button"
        {...button}
        aria-expanded={isOpen}
        onClick={() => {
          if (open === undefined) setUncontrolled(!isOpen);
          onToggle?.(!isOpen);
        }}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        style={{
          display: "flex",
          alignItems: "baseline",
          gap: "8px",
          boxSizing: "border-box",
          inlineSize: "100%",
          margin: 0,
          padding: "7px 4px 7px 0",
          border: "none",
          borderRadius: "var(--radius-s)",
          background: hover ? "var(--bg-2)" : "transparent",
          color: "var(--fg-1)",
          font: "inherit",
          textAlign: "start",
          cursor: "pointer",
        }}
      >
        <FoldCaret open={isOpen} />
        <span
          style={
            align === "end"
              ? { flex: "1 1 auto", minInlineSize: 0, overflowWrap: "anywhere" }
              : { flex: "none", minInlineSize: 64 }
          }
        >
          {label}
        </span>
        {trailing !== undefined && (
          <span
            style={{
              ...(align === "end" ? { flex: "none" } : { flex: "1 1 auto", minInlineSize: 0 }),
              color: "var(--fg-3)",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {trailing}
          </span>
        )}
      </button>
      {isOpen && (
        <div
          data-in-place-reveal={reveal ? "drift" : undefined}
          style={{ paddingBlock: "2px 14px", paddingInlineStart: 18 }}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/** The quarter-turn caret a fold's row leads with: toward its label while closed, down while open. */
export function FoldCaret({ open }: { open: boolean }) {
  // Drawn to static markup too, where there is no page to read the direction from.
  const rtl = typeof document !== "undefined" && document.documentElement.dir === "rtl";
  const turned = rtl ? "rotate(-90deg)" : "rotate(90deg)";
  return (
    <span
      aria-hidden="true"
      style={{
        display: "inline-flex",
        flex: "none",
        alignSelf: "center",
        color: "var(--fg-3)",
        transform: open ? turned : "none",
        transition: "transform var(--dur-fast) var(--ease-out)",
      }}
    >
      <svg
        width="10"
        height="10"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d={rtl ? "m15 18-6-6 6-6" : "m9 18 6-6-6-6"} />
      </svg>
    </span>
  );
}
