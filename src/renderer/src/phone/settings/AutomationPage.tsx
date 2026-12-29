import * as m from "@shared/i18n/messages.generated";
import { useState } from "react";
import { Button, StatusDot } from "../../design";
import type {
  PhoneAutomation,
  PhoneFact,
  PhoneRule,
  PhoneRuleAction,
} from "../../settings/phonePages";
import { CHEVRON } from "../icons";
import { Note, PageName, Problem } from "./parts";
import type { PhoneChanges } from "./usePhonePages";

function act(changes: PhoneChanges, id: string, action: PhoneRuleAction, onReview: () => void) {
  if (action.id === "review") {
    onReview();
    return;
  }
  const { automation } = window.infinitary;
  if (action.id === "apply") void changes.run(id, () => automation.apply(id, action.commit));
  else {
    const state = action.id;
    void changes.run(id, () => automation.setState(id, state));
  }
}

/** Each rule with its schedule, its next run and its one action; Pause all asks once. */
export function AutomationPage({
  page,
  changes,
  onOpen,
}: {
  page: PhoneAutomation;
  changes: PhoneChanges;
  onOpen: (id: string, review?: boolean) => void;
}) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Note>{page.lead}</Note>
      {page.unreadable && <Note tone="warn">{page.unreadable}</Note>}
      {page.empty && <Note>{page.empty}</Note>}
      {page.rules.length > 0 && (
        <>
          <ul className="phone-list">
            {page.rules.map((rule) => {
              const action = rule.action;
              return (
                <li key={rule.id} className="phone-rule" data-phone-rule={rule.id}>
                  <button
                    type="button"
                    className="phone-row"
                    data-phone-open={rule.id}
                    onClick={() => onOpen(rule.id)}
                  >
                    <StatusDot tone={rule.tone} label="" />
                    <span className="phone-row-words">
                      <span>{rule.title}</span>
                      <small>{rule.when}</small>
                      <small>
                        {rule.next.term ? `${rule.next.term} ${rule.next.value}` : rule.next.value}
                      </small>
                    </span>
                    <span className="phone-row-chevron">{CHEVRON}</span>
                  </button>
                  {action && (
                    <Button
                      variant={action.id === "review" ? "primary" : "secondary"}
                      aria-description={rule.title}
                      disabled={changes.off && action.id !== "review"}
                      onClick={() => act(changes, rule.id, action, () => onOpen(rule.id, true))}
                    >
                      {action.label}
                    </Button>
                  )}
                  {changes.problem?.id === rule.id && <Problem words={changes.problem.words} />}
                </li>
              );
            })}
          </ul>
          {asking ? (
            <div className="phone-group" data-phone-pause-ask="">
              <p className="phone-ask">{page.pauseAll.ask}</p>
              <div className="phone-choices">
                <Button variant="secondary" autoFocus onClick={() => setAsking(false)}>
                  {m.recordDropCancel()}
                </Button>
                <Button
                  variant="primary"
                  disabled={changes.off}
                  onClick={() =>
                    void changes
                      .run("pause-all", () => window.infinitary.automation.pauseAll())
                      .then(() => setAsking(false))
                  }
                >
                  {page.pauseAll.label}
                </Button>
              </div>
            </div>
          ) : (
            <div className="phone-choices">
              <Button
                variant="secondary"
                disabled={changes.off || !page.pauseAll.enabled}
                data-phone-pause-all=""
                onClick={() => setAsking(true)}
              >
                {page.pauseAll.label}
              </Button>
            </div>
          )}
          <Problem
            words={changes.problem?.id === "pause-all" ? changes.problem.words : undefined}
          />
        </>
      )}
      <Note>{page.foot}</Note>
    </>
  );
}

function Facts({ facts }: { facts: readonly PhoneFact[] }) {
  return (
    <dl className="phone-facts">
      {facts.map((fact) => (
        <div key={`${fact.term} ${fact.value}`}>
          <dt>{fact.term}</dt>
          {fact.prompt ? (
            <dd className="phone-prompt">{fact.value}</dd>
          ) : fact.lines ? (
            fact.lines.map((line) => <dd key={line}>{line}</dd>)
          ) : (
            <dd>{fact.value}</dd>
          )}
        </div>
      ))}
    </dl>
  );
}

/** What a rule is, its one action and what it ran. */
export function RulePage({
  page,
  changes,
  onReview,
}: {
  page: PhoneRule;
  changes: PhoneChanges;
  onReview: () => void;
}) {
  const { action, history } = page;
  return (
    <>
      <div className="phone-group">
        <PageName>{page.title}</PageName>
        <p className="phone-state">
          <StatusDot tone={page.tone} label="" />
          {page.state}
        </p>
        {page.notes.map((note) => (
          <Note key={note}>{note}</Note>
        ))}
      </div>
      <Facts facts={page.facts} />
      {action && (
        <div className="phone-choices">
          <Button
            variant={action.id === "pause" ? "secondary" : "primary"}
            disabled={changes.off && action.id !== "review"}
            onClick={() => act(changes, page.id, action, onReview)}
          >
            {action.label}
          </Button>
        </div>
      )}
      <Problem words={changes.problem?.id === page.id ? changes.problem.words : null} />
      <section className="phone-group">
        <h2 className="phone-label">{history.title}</h2>
        {history.read && history.runs.length === 0 && <Note>{history.empty}</Note>}
        {history.runs.length > 0 && (
          <ul className="phone-list">
            {history.runs.map((run) => (
              <li key={run.id} className="phone-run">
                <p className="phone-state">
                  <StatusDot tone={run.tone} label="" />
                  {run.state}
                </p>
                <small>{run.line}</small>
                {run.note && <Note>{run.note}</Note>}
                {run.led.length > 0 && (
                  <>
                    <small>{history.ledTo}</small>
                    {run.led.map((led) => (
                      <p key={led}>{led}</p>
                    ))}
                  </>
                )}
                <details>
                  <summary>{run.promptTitle}</summary>
                  <div className="phone-prompt">{run.prompt}</div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </section>
      <Note>{page.foot}</Note>
    </>
  );
}

/** A draft's review: nothing turns on before this page. */
export function ReviewPage({
  page,
  review,
  changes,
  onBack,
}: {
  page: PhoneRule;
  review: NonNullable<PhoneRule["review"]>;
  changes: PhoneChanges;
  onBack: () => void;
}) {
  return (
    <>
      <div className="phone-group">
        <PageName>{review.title}</PageName>
        <Note>{page.title}</Note>
      </div>
      <Facts facts={review.facts} />
      <div className="phone-choices">
        <Button variant="secondary" onClick={onBack}>
          {review.back}
        </Button>
        <Button
          variant="primary"
          disabled={changes.off || !review.canTurnOn}
          onClick={() =>
            void changes
              .run(page.id, () => window.infinitary.automation.save(review.save))
              .then((saved) => {
                if (saved) onBack();
              })
          }
        >
          {review.turnOn}
        </Button>
      </div>
      <Problem words={changes.problem?.id === page.id ? changes.problem.words : null} />
    </>
  );
}
