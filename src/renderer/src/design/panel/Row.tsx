import type React from "react";
import { useState } from "react";
import { useRestLabelWith } from "../core/restLabel";
import { StatusDot, type StatusDotTone } from "../core/StatusDot";

export type RowProps = {
  /** One line, ellipsized; never wrapped (design skill NowPanel). */
  title: string;
  /** What the row's subject is doing, in StatusDot's language. */
  tone?: StatusDotTone;
  /** The dot's accessible name; the dot carries no other text. */
  toneLabel?: string;
  /**
   * Drawn in the dot's place, for a row that is one task: its
   * `TaskStatusMark`, as the Tasks panel draws it. The mark is wider than
   * the dot and centers on the dot's column, so its title lines up with the
   * dotted rows beside it.
   */
  mark?: React.ReactNode;
  /** Exactly one dim word after the title ("blocked", "held"). */
  word?: string;
  /** The trailing datum - a key, a count, a time - rendered in dim mono. */
  trailing?: React.ReactNode;
  depth?: number;
  /** The row whose detail is open beside the panel: accent-tinted, no border. */
  selected?: boolean;
  /** A click is a POINTING gesture, never a write. Omit for a display row. */
  onClick?: () => void;
  /** For a list that is one Tab stop with the arrows inside it: the row's place in that order. */
  tabIndex?: number;
  onKeyDown?: React.KeyboardEventHandler<HTMLButtonElement>;
  onFocus?: React.FocusEventHandler<HTMLButtonElement>;
  /** What a screen reader says for the whole row, when the title alone is not enough. */
  ariaLabel?: string;
  /**
   * A fact the row only hints at, shown in the app's label while the pointer
   * or the keyboard rests on it (docs/keyboard.md, "Facts shown on rest"),
   * and the row's description for assistive technology, so its name keeps
   * the dot's state and the trailing datum every row says.
   */
  rest?: string;
  style?: React.CSSProperties;
};

const INDENT_PX = 12;

/**
 * The panel list row (design skill `components/now/NowPanel`, the row the
 * now panel paints): a StatusDot, the title, and one trailing datum in dim
 * mono. Everything richer hides behind a click. This is the row every
 * panel's list is built from, so a personal panel's list reads exactly like
 * the app's own.
 */
export function Row({
  title,
  tone = "ring",
  toneLabel,
  mark,
  word,
  trailing,
  depth = 0,
  selected = false,
  onClick,
  tabIndex,
  onKeyDown,
  onFocus,
  ariaLabel,
  rest,
  style,
}: RowProps) {
  const [hover, setHover] = useState(false);
  const label = useRestLabelWith<HTMLButtonElement>(rest, { fact: true }, { onKeyDown, onFocus });
  const interactive = onClick !== undefined;
  const background = selected
    ? "var(--accent-dim)"
    : hover && interactive
      ? "var(--bg-3)"
      : "transparent";
  const rowStyle: React.CSSProperties = {
    display: "grid",
    gridTemplateColumns: "6px minmax(0, 1fr) auto",
    alignItems: "center",
    columnGap: 8,
    width: "100%",
    boxSizing: "border-box",
    margin: 0,
    padding: "5px 6px",
    paddingInlineStart: 6 + depth * INDENT_PX,
    border: "none",
    borderRadius: "var(--radius-s)",
    background,
    color: "inherit",
    font: "inherit",
    fontWeight: 400,
    textAlign: "start",
    cursor: interactive ? "pointer" : "default",
    transition: "background var(--dur-fast) var(--ease-out)",
    ...style,
  };
  const body = (
    <>
      {mark === undefined ? (
        <StatusDot tone={tone} label={toneLabel ?? tone} />
      ) : (
        <span style={{ display: "flex", justifyContent: "center", width: 6 }}>
          <span style={{ display: "flex", marginInline: -3 }}>{mark}</span>
        </span>
      )}
      <span
        style={{
          fontSize: "var(--text-sm)",
          color: selected ? "var(--fg-1)" : "var(--fg-2)",
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          lineHeight: "var(--leading-body)",
        }}
      >
        {title}
        {word !== undefined && <span style={{ color: "var(--fg-3)" }}> {word}</span>}
      </span>
      <span
        style={{
          fontFamily: "var(--font-mono)",
          fontSize: "var(--text-xs)",
          color: selected ? "var(--fg-2)" : "var(--fg-3)",
          whiteSpace: "nowrap",
        }}
      >
        {trailing}
      </span>
    </>
  );
  if (!interactive) {
    return <div style={rowStyle}>{body}</div>;
  }
  return (
    <button
      type="button"
      onClick={onClick}
      tabIndex={tabIndex}
      {...label}
      aria-label={ariaLabel}
      aria-description={rest}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={rowStyle}
    >
      {body}
    </button>
  );
}
