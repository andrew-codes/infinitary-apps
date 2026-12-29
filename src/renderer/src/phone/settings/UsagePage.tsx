import * as m from "@shared/i18n/messages.generated";
import type { PhoneUsage } from "../../settings/phonePages";
import { Note, Segments } from "./parts";
import type { PhonePages } from "./usePhonePages";

/** The period's total, days, models and where it went. It only shows: the two picks change this page alone. */
export function UsagePage({ page, pick }: { page: PhoneUsage; pick: PhonePages["usagePick"] }) {
  const [total, ...counts] = page.readouts;
  return (
    <>
      <Segments
        name={m.settingsUsagePeriodLabel()}
        id="usage-period"
        value={pick.period}
        choices={page.periods}
        onChoose={pick.setPeriod}
      />
      <Segments
        name={m.panelSettingsUsage()}
        id="usage-unit"
        value={pick.unit}
        choices={page.units}
        onChoose={pick.setUnit}
      />
      <p className="phone-usage-label">{page.label}</p>
      {page.empty ? (
        <div className="phone-heading">
          <h3>{page.empty.title}</h3>
          <p>{page.empty.line}</p>
        </div>
      ) : (
        <>
          {total && (
            <div className="phone-total" data-phone-usage-total="">
              <span>{total.label}</span>
              <strong>{total.value}</strong>
              <small>{total.note}</small>
            </div>
          )}
          <div className="phone-counts">
            {counts.map((count) => (
              <div key={count.label}>
                <span>{count.label}</span>
                <strong>{count.value}</strong>
                <small>{count.note}</small>
              </div>
            ))}
          </div>
          <section className="phone-group">
            <div className="phone-summary">
              <h2 className="phone-label">{page.daily.title}</h2>
              <small>{page.daily.note}</small>
            </div>
            <small className="phone-days-peak">{page.daily.peak}</small>
            <div className="phone-days" aria-hidden="true">
              {page.daily.bars.map((bar) => (
                <i key={bar.date} style={{ height: `${bar.share * 100}%` }} title={bar.date} />
              ))}
            </div>
            <div className="phone-days-ends">
              <span>{page.daily.first}</span>
              <span>{page.daily.last}</span>
            </div>
          </section>
          <section className="phone-group">
            <h2 className="phone-label">{page.models.title}</h2>
            <ul className="phone-list">
              {page.models.rows.map((row) => (
                <li key={row.id} className="phone-row">
                  <span className="phone-row-words">
                    <span>{row.name}</span>
                    <small>{row.line}</small>
                  </span>
                  <data value={row.value}>{row.value}</data>
                </li>
              ))}
            </ul>
          </section>
          <section className="phone-group">
            <h2 className="phone-label">{page.where.title}</h2>
            <ul className="phone-list">
              {page.where.rows.map((row) => (
                <li key={row.id} className="phone-row" data-depth={row.depth}>
                  <span className="phone-row-words">{row.name}</span>
                  <data value={row.value}>{row.value}</data>
                </li>
              ))}
            </ul>
            <Note>{page.where.legend}</Note>
          </section>
        </>
      )}
      <div className="phone-heading">
        <h3>{page.milestone.title}</h3>
        <p>{page.milestone.note}</p>
      </div>
      <Note>{page.foot}</Note>
    </>
  );
}
