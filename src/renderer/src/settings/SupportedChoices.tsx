import type { CSSProperties, ReactNode } from "react";
import { Button, useRestLabel } from "../design";
import { ROW_GAP, SETTINGS_QUIET_TEXT, SectionLabel } from "./settingRows";
import "./supportedChoices.css";

/**
 * The rows of a list of every supported choice, ready or locked
 * (`.claude/skills/infinitary-design/components/core/SupportedChoices.prompt.md`):
 * Live voice and Decisions draw their lists from these, so the two read alike.
 */

export const CHOICE_LABEL_STYLE = {
  fontSize: "var(--text-xs)",
  fontWeight: 500,
  letterSpacing: "var(--tracking-label)",
  textTransform: "uppercase",
  color: "var(--fg-3)",
} as const;

export const CHOICE_NOTE_STYLE: CSSProperties = {
  fontSize: "var(--text-xs)",
  color: "var(--fg-3)",
};

/** One choice in the list: a radio row with its name, what it does and costs, and its own status line. */
export function ChoiceRow({
  checked,
  disabled,
  name,
  label,
  about,
  warning,
  status,
  data,
  onPick,
}: {
  checked: boolean;
  disabled: boolean;
  name: string;
  /** Its name with its provider, where the row's own name leaves the provider out. */
  label?: string;
  about: string;
  warning?: string;
  status?: string | undefined;
  data: Record<string, string>;
  onPick: () => void;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
      <Button
        variant="ghost"
        size="sm"
        role="radio"
        aria-checked={checked}
        {...(label ? { "aria-label": label } : {})}
        disabled={disabled}
        onClick={onPick}
        {...data}
        style={{
          justifyContent: "flex-start",
          height: "auto",
          paddingBlock: 6,
          textAlign: "start",
          whiteSpace: "normal",
          lineHeight: 1.4,
          flexShrink: 1,
          // The ghost button's own padding and border, taken back so its ring starts where the box's words do.
          marginInlineStart: "calc(-1 * var(--space-3) - 1px)",
          width: "calc(100% + var(--space-3) + 1px)",
        }}
      >
        <span style={{ display: "flex", alignItems: "flex-start", gap: 10, minWidth: 0 }}>
          <span
            aria-hidden="true"
            style={{
              flexShrink: 0,
              marginBlockStart: 3,
              width: 10,
              height: 10,
              borderRadius: "50%",
              border: `1px solid ${checked ? "var(--accent)" : "var(--field-line, var(--line-2))"}`,
              background: checked ? "var(--accent)" : "transparent",
            }}
          />
          <span
            style={{ display: "flex", flexDirection: "column", alignItems: "start", minWidth: 0 }}
          >
            <span style={{ color: "var(--fg-1)" }}>{name}</span>
            <span style={{ ...CHOICE_NOTE_STYLE, whiteSpace: "normal" }}>{about}</span>
            {warning && (
              <span style={{ ...CHOICE_NOTE_STYLE, color: "var(--warn)" }}>{warning}</span>
            )}
          </span>
        </span>
      </Button>
      <div
        role="status"
        style={{
          fontFamily: "var(--font-mono)",
          fontSize: "var(--text-xs)",
          color: "var(--fg-2)",
          // The ring's 12 px, borders included, and the 10 px gap after it, so the line starts under the choice's name.
          paddingInlineStart: 22,
        }}
      >
        {status}
      </div>
    </div>
  );
}

/** A provider's part of the list: a hairline, its name, its state in mono, any key menu, then its rows. */
export function ChoiceProvider({
  name,
  state,
  tone,
  menu,
  data,
  children,
}: {
  name: string;
  state: string;
  tone: "ok" | "muted" | "danger";
  menu?: ReactNode;
  data: Record<string, string>;
  children: ReactNode;
}) {
  // Nothing here can be picked yet: its one choice says the provider and the step itself.
  // A provider with a menu keeps the header line, the only place its menu is drawn.
  if (tone === "muted" && !menu)
    return (
      <section aria-label={`${name}, ${state}`} className="fm-choices-locked" {...data}>
        <span className="fm-choices-provider">{name}</span>
        {children}
      </section>
    );
  return (
    <section
      aria-label={name}
      className="fm-choices-wide"
      {...data}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 2,
        borderBlockStart: "1px solid var(--line-1)",
        paddingBlockStart: 6,
        marginBlockStart: 4,
        minWidth: 0,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 24 }}>
        <span style={CHOICE_LABEL_STYLE}>{name}</span>
        <span
          style={{
            ...CHOICE_NOTE_STYLE,
            fontFamily: "var(--font-mono)",
            color:
              tone === "ok" ? "var(--ok)" : tone === "danger" ? "var(--danger)" : "var(--fg-3)",
            flex: 1,
          }}
        >
          {state}
        </span>
        {menu}
      </div>
      {children}
    </section>
  );
}

/** A choice nothing here can pick yet: what it would offer, what it needs, why, and its one step. */
export function LockedChoice({
  names,
  need,
  warnings,
  act,
  data,
}: {
  names: string;
  need: string;
  /** Why a sign-in or key the person has does not count, and any other line in their terms. */
  warnings: readonly string[];
  act?: { label: string; data: Record<string, string>; onPress: () => void } | undefined;
  data: Record<string, string>;
}) {
  return (
    <div {...data} className="fm-choices-locked-row">
      <span style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0 }}>
        <span style={CHOICE_NOTE_STYLE}>{names}</span>
        {/* With no button to rest on, what it needs has no other place to show. */}
        {!act && <span style={CHOICE_NOTE_STYLE}>{need}</span>}
        {warnings.map((line) => (
          <span key={line} style={{ ...CHOICE_NOTE_STYLE, color: "var(--warn)" }}>
            {line}
          </span>
        ))}
      </span>
      {act && <UnlockButton need={need} act={act} />}
    </div>
  );
}

/** A locked choice's one step; what the choice needs shows on rest and is its description. */
function UnlockButton({
  need,
  act,
}: {
  need: string;
  act: { label: string; data: Record<string, string>; onPress: () => void };
}) {
  const rest = useRestLabel(need, { fact: true });
  return (
    <Button
      variant="secondary"
      size="sm"
      aria-description={need}
      {...act.data}
      {...rest}
      onClick={act.onPress}
    >
      {act.label}
    </Button>
  );
}

/** A setting with a list of supported choices: a section of its own, as Web search is. */
export function ChoiceSection({
  group,
  heading,
  intro,
  children,
}: {
  group: string;
  heading: string;
  intro: string;
  children: ReactNode;
}) {
  return (
    <section data-slot-group={group} aria-label={heading}>
      <SectionLabel>{heading}</SectionLabel>
      <p
        style={{
          margin: 0,
          marginBottom: ROW_GAP,
          fontSize: "var(--text-sm)",
          color: SETTINGS_QUIET_TEXT,
        }}
      >
        {intro}
      </p>
      <div className="fm-choices-box">{children}</div>
    </section>
  );
}
