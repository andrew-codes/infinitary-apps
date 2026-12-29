import type { RepoPolicyPatch } from "@shared/repos";
import { Fragment, useState } from "react";
import { Button, Switch } from "../../design";
import type { PhoneProject, PhoneProjects } from "../../settings/phonePages";
import { INFO } from "../icons";
import { ChoiceList, Heading, Note, OpenRow, PageName, Problem, Segments } from "./parts";
import type { PhoneChanges, PhonePages } from "./usePhonePages";

/** The lists the page draws: a project of several repositories in one of its own, the personal workspace last. */
export function projectLists(projects: readonly PhoneProject[]): PhoneProject[][] {
  const lists: PhoneProject[][] = [];
  for (const project of projects) {
    if (project.personal) continue;
    const last = lists.at(-1);
    if (last && last[0]?.group?.id === project.group?.id) last.push(project);
    else lists.push([project]);
  }
  return [...lists, projects.filter((project) => project.personal)].filter((list) => list.length);
}

export function ProjectsPage({
  page,
  onOpen,
}: {
  page: PhoneProjects;
  onOpen: (id: string) => void;
}) {
  return (
    <>
      {page.empty && <Note>{page.empty}</Note>}
      {projectLists(page.projects).map((list) => {
        const group = list[0]?.group;
        return (
          <Fragment key={list[0]?.id}>
            {group && <Heading title={group.name}>{group.line}</Heading>}
            <div className="phone-list">
              {list.map((project) => (
                <OpenRow
                  key={project.id}
                  id={project.id}
                  title={project.name}
                  line={project.line}
                  onOpen={() => onOpen(project.id)}
                />
              ))}
            </div>
          </Fragment>
        );
      })}
      <Note>{page.foot}</Note>
    </>
  );
}

/** One project's standing choices, each saved through the computer's own project settings as it is made. */
export function ProjectPage({
  project,
  changes,
  refresh,
}: {
  project: PhoneProject;
  changes: PhoneChanges;
  refresh: PhonePages["refresh"]["projects"];
}) {
  // The words of a project's choices are the shared rules' own, so each value goes back as it came.
  const save = (patch: Record<string, unknown>) =>
    void changes.run(project.id, () =>
      window.infinitary.repos.configure(project.id, patch as RepoPolicyPatch).then(refresh),
    );
  const { delivery, asks, mergeNotes, decisionCards, rigor, cost } = project;
  return (
    <>
      <div className="phone-group">
        <PageName>{project.name}</PageName>
        {project.path && <p className="phone-path">{project.path}</p>}
      </div>
      <section className="phone-group">
        <Heading title={delivery.title}>{delivery.description}</Heading>
        {delivery.fixed ? (
          <Note>{delivery.fixed}</Note>
        ) : (
          <ChoiceList
            name={delivery.title}
            id="delivery"
            value={delivery.value}
            choices={delivery.choices}
            off={changes.off}
            onChoose={(value) => save({ delivery: value })}
          />
        )}
        {project.notes.map((note) => (
          <Note key={note.text} {...(note.warn ? { tone: "warn" as const } : {})}>
            {note.text}
          </Note>
        ))}
      </section>
      <section className="phone-group phone-switch-row">
        <div className="phone-heading">
          <h3>{asks.title}</h3>
          <strong>{asks.label}</strong>
          <p>{asks.description}</p>
        </div>
        {!asks.fixed && (
          <Switch
            checked={asks.asksFirst}
            aria-label={asks.title}
            disabled={changes.off}
            onChange={(first) => save({ autonomy: !first })}
          />
        )}
      </section>
      {mergeNotes && (
        <MergeNotes
          notes={mergeNotes}
          off={changes.off}
          onChange={(on) => save({ mergeNotes: on })}
        />
      )}
      {decisionCards && (
        <section className="phone-group">
          <Heading title={decisionCards.title}>{decisionCards.description}</Heading>
          <Segments
            name={decisionCards.title}
            id="decision-cards"
            value={decisionCards.value}
            choices={decisionCards.choices}
            off={changes.off}
            onChoose={(value) => save({ decisionCards: value })}
          />
          <Note>{decisionCards.consents}</Note>
        </section>
      )}
      <section className="phone-group">
        <Heading title={rigor.title}>{rigor.description}</Heading>
        {rigor.fixed ? (
          <Note>{rigor.fixed}</Note>
        ) : (
          <Segments
            name={rigor.title}
            id="rigor"
            value={rigor.value}
            choices={rigor.choices}
            off={changes.off}
            onChoose={(value) => save({ rigor: value })}
          />
        )}
      </section>
      {cost && (
        <section className="phone-group">
          <Heading title={cost.title}>{cost.description}</Heading>
          <Segments
            name={cost.title}
            id="cost"
            value={cost.value}
            choices={cost.choices as { value: typeof cost.value; label: string }[]}
            off={changes.off}
            onChoose={(value) =>
              save({
                costLimit:
                  value === "follow" ? null : value === "none" ? { none: true } : { usd: cost.usd },
              })
            }
          />
          {cost.value === "amount" && (
            <Amount
              key={cost.usd}
              cost={cost}
              off={changes.off}
              onSave={(usd) => save({ costLimit: { usd } })}
            />
          )}
        </section>
      )}
      <Problem words={changes.problem?.id === project.id ? changes.problem.words : null} />
    </>
  );
}

/** What on and off do opens under the row: a finger never rests on a mark, so the window's own label cannot say it. */
function MergeNotes({
  notes,
  off,
  onChange,
}: {
  notes: NonNullable<PhoneProject["mergeNotes"]>;
  off: boolean;
  onChange: (on: boolean) => void;
}) {
  const [explained, setExplained] = useState(false);
  return (
    <section className="phone-group">
      <div className="phone-switch-row">
        <div className="phone-heading phone-heading-info">
          <h3>{notes.title}</h3>
          <button
            type="button"
            className="phone-info"
            aria-label={notes.info}
            aria-expanded={explained}
            data-phone-info=""
            onClick={() => setExplained(!explained)}
          >
            {INFO}
          </button>
        </div>
        <Switch checked={notes.on} aria-label={notes.title} disabled={off} onChange={onChange} />
      </div>
      {explained && <Note>{notes.info}</Note>}
    </section>
  );
}

/** The limit's own amount, with its own Save: a phone's number pad has no Return. */
function Amount({
  cost,
  off,
  onSave,
}: {
  cost: NonNullable<PhoneProject["cost"]>;
  off: boolean;
  onSave: (usd: number) => void;
}) {
  const [typed, setTyped] = useState(String(cost.usd));
  const usd = Number(typed.replace(",", "."));
  const ready = Number.isFinite(usd) && usd > 0 && usd !== cost.usd;
  return (
    <form
      className="phone-amount"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !off) onSave(usd);
      }}
    >
      <span aria-hidden="true">$</span>
      <input
        inputMode="decimal"
        aria-label={cost.amountLabel}
        value={typed}
        disabled={off}
        onChange={(event) => setTyped(event.target.value)}
      />
      <Button type="submit" variant="secondary" disabled={off || !ready}>
        {cost.save}
      </Button>
    </form>
  );
}
