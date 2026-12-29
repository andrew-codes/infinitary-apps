import { useRestLabel } from "../design";
import { SETTINGS_QUIET_TEXT } from "./settingRows";

/**
 * What a row's words leave out, in the app's label on rest beside its title
 * (design skill `components/core/InfoMark.prompt.md`): a Tab stop named by the
 * same words, because the label is hidden from assistive technology
 * (docs/keyboard.md, "Facts shown on rest").
 */
export function InfoMark({ words }: { words: string }) {
  const rest = useRestLabel(words, { fact: true });
  return (
    <span
      {...rest}
      role="img"
      aria-label={words}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a fact shown on rest is a Tab stop of its own.
      tabIndex={0}
      data-info-mark=""
      style={{
        display: "inline-flex",
        flexShrink: 0,
        color: SETTINGS_QUIET_TEXT,
        borderRadius: "var(--radius-pill)",
      }}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="10" />
        <path d="M12 16v-4" />
        <path d="M12 8h.01" />
      </svg>
    </span>
  );
}
