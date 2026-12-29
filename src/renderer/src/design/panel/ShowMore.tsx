import * as m from "@shared/i18n/messages.generated";
import type React from "react";

export type ShowMoreProps = {
  /** How many rows the list leaves out while it is short. */
  more: number;
  open: boolean;
  onToggle: (open: boolean) => void;
  /** The words in place of `Show N more` and `Show fewer`, for something other than rows. */
  words?: { more: string; fewer: string };
  /** Extra attributes of the button, such as a hook or a roving stop's. */
  button?: React.ButtonHTMLAttributes<HTMLButtonElement> & Record<`data-${string}`, unknown>;
};

/**
 * The end of a long list drawn short: how many more it holds, and back again. It draws nothing
 * where nothing is left out, and keeps its place and focus as it toggles.
 */
export function ShowMore({ more, open, onToggle, words, button }: ShowMoreProps) {
  if (more <= 0) return null;
  return (
    <button
      type="button"
      {...button}
      aria-expanded={open}
      onClick={() => onToggle(!open)}
      style={{
        alignSelf: "flex-start",
        // The words line up with the list's edge; the padding is only the focus ring's room.
        margin: "0 -4px",
        padding: "3px 4px",
        border: "none",
        borderRadius: "var(--radius-s)",
        background: "transparent",
        color: "var(--accent)",
        font: "inherit",
        cursor: "pointer",
      }}
    >
      {open
        ? (words?.fewer ?? m.uiListShowFewer())
        : (words?.more ?? m.uiListShowMore({ count: more }))}
    </button>
  );
}
