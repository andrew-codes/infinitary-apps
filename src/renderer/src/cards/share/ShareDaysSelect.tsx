import type { CardLinkAllowance } from "@shared/cardLinks";
import { formatDate } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type React from "react";

/** The lengths a link may last, in days, as the panel offers them. */
const DAY_CHOICES = [1, 3, 7, 14, 30] as const;

const SELECT: React.CSSProperties = {
  fontSize: "var(--text-sm)",
  color: "var(--fg-1)",
  background: "var(--bg-2)",
  border: "1px solid var(--field-line, var(--line-1))",
  borderRadius: "var(--radius-m)",
  padding: "var(--space-1) var(--space-2)",
};

/**
 * The Share panel's Link lasts list (docs/card-links.md, "The Share panel"). A length past the allowance stays listed,
 * unavailable and naming when it opens, rather than left out: a sharer in the first week otherwise sees 7 days as the
 * most a link can last and never learns that 30 days comes after it.
 */
export function ShareDaysSelect({
  id,
  allowance,
  days,
  onChange,
}: {
  id?: string;
  allowance: CardLinkAllowance;
  days: number;
  onChange: (days: number) => void;
}): React.JSX.Element {
  // Before the first link the week has not started, so there is no date to name yet.
  const opens = (count: number) =>
    allowance.grows === undefined
      ? m.cardShareDayCountAfterFirstWeek({ count })
      : m.cardShareDayCountFrom({
          count,
          date: formatDate(allowance.grows, { month: "long", day: "numeric" }),
        });
  return (
    <select
      id={id}
      value={Math.min(days, allowance.days)}
      data-share-days=""
      onChange={(event) => onChange(Number(event.target.value))}
      style={SELECT}
    >
      {DAY_CHOICES.map((count) =>
        count <= allowance.days ? (
          <option key={count} value={count}>
            {m.cardShareDayCount({ count })}
          </option>
        ) : (
          <option key={count} value={count} disabled>
            {opens(count)}
          </option>
        ),
      )}
    </select>
  );
}
