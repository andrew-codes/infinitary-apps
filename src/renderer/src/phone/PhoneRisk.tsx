import * as m from "@shared/i18n/messages.generated";
import { RISK_DIMENSIONS, RISK_LABELS, type RiskAssessment, riskTone } from "@shared/risk";
import { useState } from "react";
import { createPortal } from "react-dom";
import { PhoneSheet } from "./PhoneSheet";

/** A merge card's risk in its head: seven dots in the levels' colors; a tap opens each one's words and why. */
export function PhoneRisk({ risk }: { risk: RiskAssessment }) {
  const [open, setOpen] = useState(false);
  const rows = RISK_DIMENSIONS.map((id) => ({
    id,
    ...risk.declared[id],
    words: RISK_LABELS[id],
  }));
  return (
    <>
      <button
        type="button"
        className="phone-risk"
        data-phone-risk=""
        aria-label={m.phoneCardRisk()}
        aria-description={rows
          .map((row) => `${row.words.label}: ${row.words.levels[row.level]}`)
          .join(", ")}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {rows.map((row) => (
          <i key={row.id} style={{ background: `var(--${riskTone(row.level)})` }} />
        ))}
      </button>
      {open &&
        createPortal(
          <PhoneSheet name="risk" title={m.phoneCardRisk()} onClose={() => setOpen(false)}>
            <dl className="phone-list phone-risk-rows">
              {rows.map((row) => (
                <div key={row.id} className="phone-row">
                  <i style={{ background: `var(--${riskTone(row.level)})` }} />
                  <div className="phone-row-words">
                    <dt>
                      {row.words.label}
                      <span>{row.words.levels[row.level]}</span>
                    </dt>
                    <dd>{row.why}</dd>
                  </div>
                </div>
              ))}
            </dl>
          </PhoneSheet>,
          document.querySelector(".phone-shell") ?? document.body,
        )}
    </>
  );
}
