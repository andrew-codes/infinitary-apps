import { useState } from "react";
import { StatusDot } from "../../design";
import type { PhoneAccountRow, PhoneIntelligence, PhoneMeter } from "../../settings/phonePages";
import { Note, Segments } from "./parts";

/** Every account the computer's Intelligence lists, one computer's at a time. It only shows. */
export function IntelligencePage({ page }: { page: PhoneIntelligence }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const picked = page.groups.find((group) => group.id === chosen) ?? page.groups[0];
  const shown = page.computers ? (picked ? [picked] : []) : page.groups;
  return (
    <>
      <div className="phone-summary">
        <span>{page.summary}</span>
        {page.asOf && <small>{page.asOf}</small>}
      </div>
      {page.computers && picked && (
        <Segments
          name={page.computers}
          id="computers"
          value={picked.id}
          choices={page.groups.map((group) => ({
            value: group.id,
            label: group.label ?? group.id,
            marked: group.marked,
          }))}
          onChoose={setChosen}
        />
      )}
      {shown.map((group) => (
        <section key={group.id} className="phone-group">
          {!page.computers && group.label && <h2 className="phone-label">{group.label}</h2>}
          {group.note && <Note tone="warn">{group.note}</Note>}
          {group.line && <Note>{group.line}</Note>}
          {group.empty ? (
            <Note>{group.empty}</Note>
          ) : (
            <ul className="phone-list">
              {group.rows.map((row) => (
                <Account key={row.id} row={row} />
              ))}
            </ul>
          )}
        </section>
      ))}
      <div className="phone-group">
        {page.marks.map(({ mark, words }) => (
          <p key={mark} className="phone-note">
            <Mark mark={mark} /> {words}
          </p>
        ))}
        <Note>{page.foot}</Note>
      </div>
    </>
  );
}

/** The crew's preferred account in the accent; the first mate's as a small tag. */
function Mark({ mark }: { mark: string }) {
  return (
    <span className="phone-mark" data-sign={mark.length === 1 ? "" : undefined}>
      {mark}
    </span>
  );
}

function Account({ row }: { row: PhoneAccountRow }) {
  const seat = row.group;
  return (
    <li className="phone-account" data-phone-account={row.id} data-seat={seat?.place}>
      {seat && (
        <span
          className="phone-seat"
          role="img"
          aria-label={seat.stop}
          data-in-use={seat.inUse ? "" : undefined}
        />
      )}
      <div className="phone-account-facts">
        <div className="phone-account-head">
          <StatusDot tone={row.dot} label={row.dotLabel} />
          <span>{row.provider}</span>
          {row.marks.map((mark) => (
            <Mark key={mark} mark={mark} />
          ))}
          {row.verdict && <small data-tone={row.verdict.tone}>{row.verdict.text}</small>}
        </div>
        {seat?.caption && <Note>{seat.caption}</Note>}
        <div className="phone-account-meters" data-dimmed={seat?.dimmed ? "" : undefined}>
          <p>{[row.name, row.sub].filter(Boolean).join(" · ")}</p>
          {row.meters.map((meter) => (
            <Meter key={meter.id} meter={meter} />
          ))}
        </div>
        {row.state && <Note tone={row.state.danger ? "warn" : undefined}>{row.state.text}</Note>}
        {row.signIn && <p className="phone-account-sign-in">{row.signIn}</p>}
      </div>
    </li>
  );
}

function Meter({ meter }: { meter: PhoneMeter }) {
  return (
    <div className="phone-meter">
      <span>{meter.label}</span>
      <span className="phone-meter-bar" aria-hidden="true">
        <i style={{ width: `${meter.fill}%`, background: `var(--${meter.bar})` }} />
        {meter.clock !== undefined && <b style={{ insetInlineStart: `${meter.clock}%` }} />}
      </span>
      <span style={{ color: `var(--${meter.figure})` }}>{meter.text}</span>
      {meter.reset && <small>{meter.reset}</small>}
    </div>
  );
}
