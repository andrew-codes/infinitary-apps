import type { ReactNode } from "react";
import { CHECK, CHEVRON } from "../icons";

/** The shared pieces of the phone layout's Settings pages (design skill PhoneView, "Settings"). */

export function Note({ children, tone }: { children: ReactNode; tone?: "warn" | "muted" }) {
  return (
    <p className="phone-note" data-tone={tone}>
      {children}
    </p>
  );
}

/** Why a change was refused, under the control that asked, in the computer's words. */
export function Problem({ words }: { words: string | null | undefined }) {
  return (
    <p className="phone-note phone-problem" data-tone="warn" role="status" data-phone-problem="">
      {words}
    </p>
  );
}

/** A page under a section leads with its own name, wrapping in full where the bar would cut it. */
export function PageName({ children }: { children: ReactNode }) {
  return <h2 className="phone-page-name">{children}</h2>;
}

/** One row that opens a page. */
export function OpenRow({
  id,
  title,
  line,
  lead,
  onOpen,
}: {
  id: string;
  title: string;
  line?: ReactNode;
  lead?: ReactNode;
  onOpen: () => void;
}) {
  return (
    <button type="button" className="phone-row" data-phone-open={id} onClick={onOpen}>
      {lead}
      <span className="phone-row-words">
        <span>{title}</span>
        {line && <small>{line}</small>}
      </span>
      <span className="phone-row-chevron">{CHEVRON}</span>
    </button>
  );
}

type Choice<T extends string> = { value: T; label: string; marked?: string | undefined };

/** Equal segments in one track, as the iPhone's segmented control: one choice, stepped by the arrows. */
export function Segments<T extends string>({
  name,
  id,
  value,
  choices,
  onChoose,
  off = false,
}: {
  name: string;
  id: string;
  value: T;
  choices: readonly Choice<T>[];
  onChoose: (value: T) => void;
  off?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={name}
      className="phone-segments"
      data-phone-segments={id}
      data-off={off ? "" : undefined}
    >
      {choices.map((choice) => (
        <label key={choice.value}>
          <input
            type="radio"
            name={`phone-${id}`}
            value={choice.value}
            aria-label={choice.marked}
            checked={choice.value === value}
            aria-disabled={off || undefined}
            onChange={() => !off && onChoose(choice.value)}
          />
          <span>{choice.label}</span>
          {choice.marked && <i aria-hidden="true" />}
        </label>
      ))}
    </div>
  );
}

/** One choice as a list of rows, the chosen one checked. */
export function ChoiceList<T extends string>({
  name,
  id,
  value,
  choices,
  onChoose,
  off = false,
}: {
  name: string;
  id: string;
  value: T;
  choices: readonly Choice<T>[];
  onChoose: (value: T) => void;
  off?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={name} className="phone-list" data-off={off ? "" : undefined}>
      {choices.map((choice) => (
        <label key={choice.value} className="phone-row phone-choice">
          <input
            type="radio"
            name={`phone-${id}`}
            value={choice.value}
            checked={choice.value === value}
            aria-disabled={off || undefined}
            onChange={() => !off && onChoose(choice.value)}
          />
          <span className="phone-row-words">{choice.label}</span>
          {choice.value === value && <span className="phone-check">{CHECK}</span>}
        </label>
      ))}
    </div>
  );
}

/** A setting's name over its one caption sentence. */
export function Heading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="phone-heading">
      <h3>{title}</h3>
      {children && <p>{children}</p>}
    </div>
  );
}
