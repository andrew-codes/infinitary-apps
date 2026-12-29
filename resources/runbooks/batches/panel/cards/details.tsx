import type { PanelBatchRepo, PanelBatchTask, PanelProps, PanelTaskRow } from "@infinitary/contracts";
import {
  Button,
  CheckList,
  ChecksCounts,
  checksCountList,
  ChecksLead,
  Fold,
  focusWithRing,
  type RedChecks,
  redChecks,
  ShowMore,
  StatusDot,
  type StatusDotTone,
  useMinute,
  useOverflowTitle,
} from "@infinitary/ui";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { ChecksBar, checksTotal } from "../checksBar";
import { HoldLine, type Stop } from "../holdLine";
import * as m from "../messages.generated";
import styles from "../panel.css";
import {
  batchFocusOf,
  batchName,
  clock,
  fixRunLine,
  fixRunOf,
  holdOf,
  type HoldState,
  leftOutWhy,
  namesRepair,
  nextOf,
  nextSentence,
  nextTone,
  practiceSummary,
  showsAny,
  startFailedLine,
  stateFull,
  stateOf,
  stateShort,
  taskName,
  toneOf,
  took,
  waitCells,
} from "../words";

/** A list longer than this shows its first rows and a Show more button. */
const ROWS = 5;

type Open = NonNullable<PanelBatchRepo["open"]>;
type Finished = PanelBatchRepo["finished"][number];

/**
 * The Batches panel's details card (docs/forge.md, "The Batches panel"). It opens on what a
 * person came for: the open batch's name and state, the check that failed first, who is fixing
 * it and their latest line. Everything longer is a count first: the checks and the batch's
 * changes each fold, and the changes waiting and left out and the last day's batches show five
 * rows. Like the panel it only points: a task opens its task, Open in Settings opens the held
 * batch in Settings → Projects, which it offers for every hold, even while a
 * repair has it. Every fold and Show more is a Tab stop; the tasks are one more
 * with the arrows inside, and Enter on a task opens it. Put up from a batch's row
 * in the panel, the card opens on that batch: in view, marked and its roving
 * stop. A card's page takes the window's focus only from the person's own key
 * or click, so the batch holds focus once the keyboard comes into the card.
 */
export default function BatchesDetails({ reads, point, view, card }: PanelProps) {
  // The revision it answered and the batch it marked ride `card.keep`, so a
  // page born again when the person pages back neither moves focus again nor
  // loses the mark, and a marked Last day row stays its roving stop.
  const kept = keptOf(card?.kept);
  const [repos, setRepos] = useState<PanelBatchRepo[] | null>(null);
  const [stop, setStop] = useState<string | null>(
    kept.marked?.startsWith("done:") ? kept.marked : null,
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const now = useMinute();
  const answered = useRef(kept.answered);
  const [marked, setMarked] = useState<string | null>(kept.marked);
  const [reveal, setReveal] = useState<{ mark: string; stop: string | null } | null>(null);

  const [rows, setRows] = useState<PanelTaskRow[] | null>(null);
  // What the person opened or closed, by name; a fold they left alone keeps its default. The
  // marked batch of the last day is open and in its list by default.
  const [opened, setOpened] = useState<Readonly<Record<string, boolean>>>({});
  const isOpen = (id: string) => opened[id] ?? id === marked;
  const toggle = (id: string) => (open: boolean) => setOpened((now) => ({ ...now, [id]: open }));

  useEffect(() => reads.subscribe("batches.list", (value) => setRepos(value.repos)), [reads]);
  useEffect(
    () => reads.subscribe("tasks.board", { closed: false }, (value) => setRows(value.tasks)),
    [reads],
  );

  const focused = view.focusedProjectId;
  const shown = (repos ?? []).filter(
    (repo) => showsAny(repo) && (focused === null || repo.projectId === focused),
  );

  // The last day's batches, newest first: the one that just ended is the one asked about.
  const daysOf = (repo: PanelBatchRepo) => {
    const all = [...repo.finished].sort((a, b) => b.ended - a.ended);
    const at = all.findIndex((batch) => doneId(repo, batch) === marked);
    const more = `more-done:${repo.repoId}`;
    const open = opened[more] ?? at >= ROWS;
    return { all, more, open, shown: open ? all : all.slice(0, ROWS) };
  };
  const rowsOf = <T,>(id: string, list: readonly T[]) => (isOpen(id) ? list : list.slice(0, ROWS));
  const stops: string[] = [];
  for (const repo of shown) {
    const id = repo.repoId;
    if (repo.open) {
      const hold = holdOf(repo.open, rows);
      if (hold && repo.open.repair && namesRepair(hold)) stops.push(`repair:${id}`);
      if (repo.open.hold?.checks.length) stops.push(`checks:${id}`);
      stops.push(`changes:${id}`);
      if (isOpen(`changes:${id}`))
        for (const member of repo.open.members) stops.push(`member:${member.taskId}`);
    }
    for (const change of rowsOf(`more-line:${id}`, repo.line)) stops.push(`line:${change.taskId}`);
    for (const entry of rowsOf(`more-left:${id}`, repo.leftOut)) stops.push(`left:${entry.taskId}`);
    for (const batch of daysOf(repo).shown) {
      const done = doneId(repo, batch);
      stops.push(done);
      if (isOpen(done)) for (const member of batch.members) stops.push(`${done}:${member.taskId}`);
    }
  }
  const current = stops.includes(stop ?? "") ? stop : (stops[0] ?? null);
  // A fold is a Tab stop of its own, so while one is current the tasks' stop is the first task.
  const chips = stops.filter((id) => !FOLD_STOP.test(id));
  const chip = current !== null && chips.includes(current) ? current : (chips[0] ?? null);

  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const revision = card?.revision ?? 0;
  const data = card?.data ?? null;
  const keep = card?.keep;
  useEffect(() => {
    if (repos === null || revision <= answered.current) return;
    answered.current = revision;
    const focus = batchFocusOf(data);
    const repo = focus ? repos.find((each) => each.repoId === focus.repoId) : undefined;
    let mark: string | null = null;
    let to: string | null = null;
    if (focus && repo?.open && (focus.batch === "open" || focus.batch === repo.open.number)) {
      mark = `open:${repo.repoId}`;
      // The first control of its group: its repair, else the first fold.
      const hold = holdOf(repo.open, rowsRef.current);
      to =
        hold && repo.open.repair && namesRepair(hold)
          ? `repair:${repo.repoId}`
          : repo.open.hold?.checks.length
            ? `checks:${repo.repoId}`
            : `changes:${repo.repoId}`;
    } else if (focus && repo?.finished.some((batch) => batch.number === focus.batch)) {
      mark = `done:${repo.repoId}:${focus.batch}`;
      to = mark;
    }
    setMarked(mark);
    // The batch pressed again shows again, whatever was folded since.
    if (mark)
      setOpened(({ [mark]: _mark, [`more-done:${focus?.repoId}`]: _more, ...rest }) => rest);
    if (to) setStop(to);
    if (mark) setReveal({ mark, stop: to });
    void keep?.({ answered: revision, marked: mark }).catch(() => undefined);
  }, [repos, revision, data, keep]);
  useEffect(() => {
    const root = rootRef.current;
    const page = root?.ownerDocument.defaultView;
    if (!reveal || !root || !page) return;
    const show = () => {
      // The open batch leads the card, which opens at its top.
      if (reveal.mark.startsWith("done:"))
        scrollWhenSized(root.querySelector<HTMLElement>('[aria-current="true"]'));
      const target = reveal.stop
        ? root.querySelector<HTMLElement>(`[data-batches-stop="${CSS.escape(reveal.stop)}"]`)
        : null;
      if (target && target.ownerDocument.activeElement !== target)
        focusWithRing(target, { preventScroll: true });
    };
    // The host sizes the card's frame to its page only after the first draw: each
    // resize shows the batch again until the person's own pointer, key or wheel
    // takes over.
    const done = () => {
      page.removeEventListener("resize", show);
      for (const type of ["pointerdown", "keydown", "wheel"])
        page.removeEventListener(type, done, true);
    };
    show();
    page.addEventListener("resize", show);
    for (const type of ["pointerdown", "keydown", "wheel"]) page.addEventListener(type, done, true);
    return done;
  }, [reveal]);
  // F6 gives the card's page the keyboard with nothing focused in it: the roving
  // stop takes it, the marked batch when the card opened on one. A press's focus
  // stays where the press put it.
  const currentRef = useRef(current);
  currentRef.current = current;
  useEffect(() => {
    let pressing = false;
    const down = () => {
      pressing = true;
    };
    const up = () => {
      pressing = false;
    };
    const land = () => {
      if (pressing) return;
      if (document.activeElement !== document.body && document.activeElement !== null) return;
      const id = currentRef.current;
      const target = id
        ? rootRef.current?.querySelector<HTMLElement>(`[data-batches-stop="${CSS.escape(id)}"]`)
        : null;
      // The stage focuses a card's page as it arrives, while the card still
      // grows: a scroll then would leave the card's body scrolled past its top.
      if (target) focusWithRing(target, { preventScroll: true });
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    window.addEventListener("focus", land);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      window.removeEventListener("focus", land);
    };
  }, []);
  function onKey(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const at = stops.indexOf(current ?? "");
    const next =
      event.key === "ArrowDown" || event.key === "ArrowRight"
        ? Math.min(stops.length - 1, at + 1)
        : event.key === "ArrowUp" || event.key === "ArrowLeft"
          ? Math.max(0, at - 1)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? stops.length - 1
              : -1;
    if (next < 0) return;
    event.preventDefault();
    const id = stops[next];
    if (!id) return;
    setStop(id);
    const target = rootRef.current?.querySelector<HTMLElement>(
      `[data-batches-stop="${CSS.escape(id)}"]`,
    );
    if (target) focusWithRing(target);
  }
  const openTask = (taskId: string) => void point.openTask(taskId).catch(() => false);
  const chipStop = (id: string): Stop => ({
    "data-batches-stop": id,
    tabIndex: id === chip ? 0 : -1,
    onFocus: () => setStop(id),
    onKeyDown: onKey,
  });
  const foldStop = (id: string): Stop => ({ ...chipStop(id), tabIndex: 0 });
  const taskButton = (id: string, task: PanelBatchTask) => (
    <button
      type="button"
      className="fm-batches-panel-chip"
      title={task.title}
      {...chipStop(id)}
      onClick={() => openTask(task.taskId)}
    >
      {taskName(task)}
    </button>
  );
  const taskList = (tasks: readonly PanelBatchTask[], id: (task: PanelBatchTask) => string) => (
    <ul className="fm-batches-details-tasks" aria-label={m.batchesPanelMembersLabel()}>
      {tasks.map((task) => (
        <li key={task.taskId}>
          {taskButton(id(task), task)}
          <span>{task.title}</span>
        </li>
      ))}
    </ul>
  );
  const showMore = (id: string, all: number) => (
    <ShowMore
      more={all - ROWS}
      open={isOpen(id)}
      onToggle={toggle(id)}
      button={{ "data-batches-details-more": id }}
    />
  );

  if (repos !== null && shown.length === 0)
    return (
      <div className="fm-batches-details">
        <style>{styles}</style>
        <p className="fm-batches-details-said">{m.batchesPanelEmpty()}</p>
      </div>
    );

  return (
    <div ref={rootRef} className="fm-batches-details" data-batches-details="">
      <style>{styles}</style>
      {shown.map((repo) => (
        <section key={repo.repoId} className="fm-batches-details-repo" aria-label={repo.name}>
          {shown.length > 1 && <h2 className="fm-batches-details-repo-name">{repo.name}</h2>}
          {repo.open && (() => {
            const open = repo.open;
            const hold = holdOf(open, rows);
            const repairRow = open.repair
              ? rows?.find((task) => task.id === open.repair?.taskId)
              : undefined;
            const repairCardId =
              hold === "approve" || hold === "card" ? (repairRow?.waitingCardId ?? null) : null;
            const red = open.hold?.checks.length
              ? redChecks(open.hold.checks, open.hold.cancelled, open.hold.firstFailed)
              : null;
            // A reading at another commit is the early run's with the fix, never the held version's.
            const atRun =
              open.checks && open.head !== undefined && open.checks.head !== open.head
                ? open.checks
                : null;
            const atHeld = atRun ? null : open.checks;
            const run = fixRunOf(open);
            // A fix the lines above name already is not named again.
            const named = [
              ...(hold && open.repair && namesRepair(hold) ? [taskName(open.repair)] : []),
              ...(run ? [taskName(run.fix)] : []),
            ];
            const fixes = open.fixKeys.filter((key) => !named.includes(key));
            return (
            <div
              className="fm-batches-details-group"
              data-batches-details-open=""
              aria-current={marked === `open:${repo.repoId}` ? "true" : undefined}
            >
              <div className="fm-batches-details-head">
                <h3>
                  <StatusDot tone={toneOf(open, hold)} label={stateFull(open)} />{" "}
                  {batchName(open.number)}
                </h3>
                <span className="fm-batches-details-mono" data-batches-details-state-short="">
                  {stateShort(open, now, hold)}
                </span>
              </div>
              <Lead open={open} hold={hold} red={red} running={atHeld?.running ?? 0} />
              {atHeld && atHeld.running > 0 && (
                <p className="fm-batches-details-checks" data-batches-details-checks="">
                  <ChecksBar
                    checks={atHeld}
                    now={now}
                    place="details"
                    counts={red ? "queue" : "all"}
                  />
                </p>
              )}
              {!open.hold && !open.checks && stateOf(open) === "checking" && (
                <p className="fm-batches-details-said">{m.batchesPanelChecksUnread()}</p>
              )}
              {hold && (
                <HoldLine
                  open={open}
                  hold={hold}
                  place="details"
                  report={repairRow?.outcomeSummary ?? null}
                  stop={
                    open.repair && namesRepair(hold) ? chipStop(`repair:${repo.repoId}`) : null
                  }
                  onOpen={openTask}
                />
              )}
              {fixes.length > 0 && <p>{m.batchesPanelFix({ keys: fixes.join(", ") })}</p>}
              {fixRunLine(open) && (
                <p data-batches-details-trial="" data-batches-details-trial-phase={run?.phase}>
                  {fixRunLine(open)}
                </p>
              )}
              {atRun && atRun.running > 0 && checksTotal(atRun) > 0 && (
                <p className="fm-batches-details-checks" data-batches-details-run-checks="">
                  <ChecksBar checks={atRun} now={now} place="details" />
                </p>
              )}
              <div className="fm-batches-details-folds">
                {red && (
                  <Fold
                    label={m.batchesPanelChecks()}
                    trailing={
                      <ChecksCounts
                        counts={checksCountList({
                          failed: hold === "passed" ? 0 : red.failed.length,
                          cancelled: hold === "passed" ? 0 : red.cancelled.length,
                          unknown: hold === "passed" ? 0 : red.unknown.length,
                          ...(atHeld ? { passed: atHeld.passed, running: atHeld.running } : {}),
                        })}
                      />
                    }
                    open={isOpen(`checks:${repo.repoId}`)}
                    onToggle={toggle(`checks:${repo.repoId}`)}
                    button={{ ...foldStop(`checks:${repo.repoId}`), "data-batches-details-fold": "checks" }}
                  >
                    <CheckList red={red} rerun={hold === "passed"} />
                  </Fold>
                )}
                <Fold
                  label={m.batchesPanelColumnChanges()}
                  trailing={String(open.members.length)}
                  open={isOpen(`changes:${repo.repoId}`)}
                  onToggle={toggle(`changes:${repo.repoId}`)}
                  button={{
                    ...foldStop(`changes:${repo.repoId}`),
                    "data-batches-details-fold": "changes",
                  }}
                >
                  {taskList(open.members, (task) => `member:${task.taskId}`)}
                </Fold>
              </div>
              {(repairCardId || open.hold) && (
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                  {repairCardId && (
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => void point.showCard(repairCardId).catch(() => false)}
                    >
                      {hold === "approve" ? m.batchesPanelReviewFix() : m.batchesPanelOpenCard()}
                    </Button>
                  )}
                  {open.hold && (
                    <Button
                      size="sm"
                      onClick={() =>
                        void point.openSettings("projects", `batch:${repo.repoId}`).catch(() => false)
                      }
                    >
                      {m.batchesPanelOpenSettings()}
                    </Button>
                  )}
                </div>
              )}
            </div>
            );
          })()}
          {(repo.starting !== undefined || repo.startFailed) && (
            <div className="fm-batches-details-group" data-batches-details-start="">
              {repo.starting !== undefined && (
                <p>{m.batchesPanelStartingLine({ time: clock(repo.starting) })}</p>
              )}
              {repo.startFailed && <p>{startFailedLine(repo.startFailed)}</p>}
            </div>
          )}
          {repo.paused != null && (
            <div className="fm-batches-details-group" data-batches-details-paused="">
              <h3>
                <StatusDot tone="captain" label={m.batchesPanelPausedHeading()} />{" "}
                {m.batchesPanelPausedHeading()}
              </h3>
              <p>{m.batchesPanelPausedLine({ time: clock(repo.paused) })}</p>
            </div>
          )}
          {repo.line.length > 0 && (
            <div className="fm-batches-details-group" data-batches-details-line="">
              <div className="fm-batches-details-head">
                <h3 id={`batches-line-${repo.repoId}`}>
                  {m.batchesPanelWaiting({ count: repo.line.length })}
                </h3>
                <span className="fm-batches-details-said" data-batches-details-line-practice="">
                  {practiceSummary(repo, false, now).join(" · ")}
                </span>
              </div>
              {repo.practiceOnTrial && repo.open?.number != null && (
                <p className="fm-batches-details-said" data-batches-details-trial-practice="">
                  {m.batchesPanelPracticeTrialNote({ number: String(repo.open.number) })}
                </p>
              )}
              {!repo.practiceOnTrial && repo.practiceOnHeld && repo.open?.number != null && (
                <p className="fm-batches-details-said" data-batches-details-held-practice="">
                  {m.batchesPanelPracticeHeldNote({ number: String(repo.open.number) })}
                </p>
              )}
              <table
                className="fm-batches-details-changes"
                aria-labelledby={`batches-line-${repo.repoId}`}
              >
                <thead>
                  <tr>
                    <th scope="col" colSpan={2}>
                      {m.batchesPanelColumnChange()}
                    </th>
                    <th scope="col">{m.batchesPanelColumnState()}</th>
                    <th scope="col">{m.batchesPanelColumnJoins()}</th>
                  </tr>
                </thead>
                <tbody>
                  {rowsOf(`more-line:${repo.repoId}`, repo.line).map((change) => {
                    const cells = waitCells(repo, change);
                    return (
                      <tr
                        key={change.taskId}
                        data-batches-details-change={change.taskId}
                        data-batches-details-state={cells.kind}
                      >
                        <td className="fm-batches-details-key">
                          {taskButton(`line:${change.taskId}`, change)}
                        </td>
                        <td className="fm-batches-details-title">{change.title}</td>
                        <td
                          className={
                            cells.kind === "refused"
                              ? "fm-batches-details-state fm-batches-details-sentence"
                              : "fm-batches-details-state"
                          }
                        >
                          <StateMark tone={cells.tone} words={cells.state} />
                          {keepWhole(cells.state, change)}
                        </td>
                        <td className="fm-batches-details-joins">{keepWhole(cells.joins, change)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {showMore(`more-line:${repo.repoId}`, repo.line.length)}
            </div>
          )}
          {repo.leftOut.length > 0 && (
            <div className="fm-batches-details-group" data-batches-details-left-out="">
              <h3 id={`batches-left-out-${repo.repoId}`}>
                {m.batchesPanelLeftOutCount({ count: repo.leftOut.length })}
              </h3>
              <ul
                className="fm-batches-details-out"
                aria-labelledby={`batches-left-out-${repo.repoId}`}
              >
                {rowsOf(`more-left:${repo.repoId}`, repo.leftOut).map((entry) => {
                  const next = nextOf(entry, rows);
                  const sentence = nextSentence(entry, next);
                  return (
                    <li key={entry.taskId} data-batches-details-change={entry.taskId}>
                      {taskButton(`left:${entry.taskId}`, entry)}
                      <span className="fm-batches-details-title">{entry.title}</span>
                      <span className="fm-batches-details-out-next">
                        <StateMark tone={nextTone(next)} words={sentence} />
                        <span data-batches-details-next={entry.taskId}>{sentence}</span>
                      </span>
                      <Reason
                        words={leftOutWhy(entry)}
                        taskId={entry.taskId}
                        open={isOpen(`why:${entry.taskId}`)}
                        onToggle={toggle(`why:${entry.taskId}`)}
                      />
                    </li>
                  );
                })}
              </ul>
              {showMore(`more-left:${repo.repoId}`, repo.leftOut.length)}
            </div>
          )}
          {repo.finished.length > 0 && (
            <div className="fm-batches-details-group" data-batches-details-last-day="">
              <h3>{m.batchesPanelLastDay()}</h3>
              <div className="fm-batches-details-folds">
                {daysOf(repo).shown.map((batch) => {
                  const id = doneId(repo, batch);
                  return (
                    <Fold
                      key={batch.number}
                      align="end"
                      label={doneWords(batch)}
                      trailing={m.batchesPanelChangesCount({ count: batch.members.length })}
                      open={isOpen(id)}
                      onToggle={toggle(id)}
                      button={{
                        ...foldStop(id),
                        "data-batches-finished-row": batch.number,
                        "aria-current": marked === id ? "true" : undefined,
                      }}
                    >
                      <dl className="fm-batches-details-times" data-batches-finished-times={batch.number}>
                        {[
                          [m.batchesPanelColumnFormed(), clock(batch.formed)],
                          [m.batchesPanelColumnEnded(), clock(batch.ended)],
                          [m.batchesPanelColumnTook(), took(batch.ended - batch.formed)],
                          [m.batchesPanelColumnHeld(), String(batch.holds)],
                        ].map(([name, value]) => (
                          <div key={name}>
                            <dt>{name}</dt>
                            <dd>{value}</dd>
                          </div>
                        ))}
                      </dl>
                      {taskList(batch.members, (task) => `${id}:${task.taskId}`)}
                    </Fold>
                  );
                })}
              </div>
              <ShowMore
                more={repo.finished.length - ROWS}
                open={daysOf(repo).open}
                onToggle={toggle(daysOf(repo).more)}
                button={{ "data-batches-details-more": daysOf(repo).more }}
              />
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

/** A stop that is a fold's own button rather than a task's. */
const FOLD_STOP = /^(?:checks|changes):|^done:[^:]*:\d+$/;

/** A last day batch's name among the card's folds and stops, and the mark a pressed row leaves. */
function doneId(repo: PanelBatchRepo, batch: Finished): string {
  return `done:${repo.repoId}:${batch.number}`;
}

function doneWords(batch: Finished): string {
  const number = String(batch.number);
  if (batch.outcome === "merged") return m.batchesPanelMergedNumber({ number });
  return batch.stopped
    ? m.batchesPanelStoppedNumber({ number })
    : m.batchesPanelClosedNumber({ number });
}

/**
 * The one line that says why the batch stands where it does: the check that failed first, or how
 * many did not pass where the host does not say which, never a cause it cannot name. Any other
 * state says itself; a plain check run is said by its state and its bar.
 */
function Lead({
  open,
  hold,
  red,
  running,
}: {
  open: Open;
  hold: HoldState | null;
  red: RedChecks | null;
  running: number;
}) {
  // The rerun that passed is the hold's own sentence, and nothing is red any more.
  if (hold === "passed") return null;
  if (red)
    return (
      <p className="fm-batches-details-lead" data-batches-details-lead="">
        <ChecksLead red={red} running={running > 0} />
      </p>
    );
  if (stateOf(open) === "checking" && !open.waits?.length) return null;
  return <p data-batches-details-lead="">{stateFull(open)}</p>;
}

/** Why a change was left out: two lines, and the rest where a reason has more. */
function Reason({
  words,
  taskId,
  open,
  onToggle,
}: {
  words: string;
  taskId: string;
  open: boolean;
  onToggle: (open: boolean) => void;
}) {
  const fit = useOverflowTitle(words);
  return (
    <span className="fm-batches-details-why">
      <span
        ref={fit.ref}
        className={open ? undefined : "fm-batches-details-clamp"}
        data-batches-details-why={taskId}
      >
        {words}
      </span>
      <ShowMore
        more={open || fit.hidden ? 1 : 0}
        open={open}
        onToggle={onToggle}
        words={{ more: m.batchesPanelWhyWhole(), fewer: m.batchesPanelWhyShort() }}
        button={{ "data-batches-details-why-more": taskId }}
      />
    </span>
  );
}

/**
 * A change row's dot beside the words it stands for: those words are its name already, so the dot
 * stays out of assistive technology, and of the Tab order (docs/keyboard.md, "Facts shown on rest").
 */
function StateMark({ tone, words }: { tone: StatusDotTone; words: string }) {
  return (
    <span className="fm-batches-details-dot" aria-hidden="true">
      <StatusDot tone={tone} label={words} nativeTitle={false} />
    </span>
  );
}

/** A clock time's digits, in any numbering system: `9:25`, `21.25`, `٩:٢٥`. */
const CLOCK_DIGITS = /\p{Nd}+(?:[:.]\p{Nd}+)+/gu;

/**
 * `words` with the change key it names and each clock time's digits kept on one line: a column
 * that wraps on a narrow card would otherwise break a key after its hyphen, which then no longer
 * reads as one key, and the iPhone's WebKit breaks a time after its colon under the narrow card's
 * `word-break: keep-all` (9: / 25 م), where Chromium keeps it whole.
 */
function keepWhole(words: string, change: PanelBatchRepo["line"][number]): ReactNode {
  const key = [
    change.practiceAheadKey,
    change.practiceWaitsKey,
    change.practiceClashesKey,
    change.afterKey,
  ].find((each): each is string => typeof each === "string" && each !== "" && words.includes(each));
  const pieces = [
    ...(key ? [{ at: words.indexOf(key), text: key }] : []),
    ...[...words.matchAll(CLOCK_DIGITS)].map((match) => ({ at: match.index, text: match[0] })),
  ].sort((a, b) => a.at - b.at);
  if (pieces.length === 0) return words;
  const parts: ReactNode[] = [];
  let from = 0;
  for (const piece of pieces) {
    if (piece.at < from) continue;
    parts.push(words.slice(from, piece.at));
    parts.push(
      <span key={piece.at} className="fm-batches-details-whole">
        {piece.text}
      </span>,
    );
    from = piece.at + piece.text.length;
  }
  parts.push(words.slice(from));
  return <>{parts}</>;
}

/** What `card.keep` holds: the revision the card answered and the batch it marked. */
function keptOf(value: unknown): { answered: number; marked: string | null } {
  const kept = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  return {
    answered: typeof kept.answered === "number" ? kept.answered : 0,
    marked: typeof kept.marked === "string" ? kept.marked : null,
  };
}

/**
 * Brings `element` into the card's view. The card's frame grows to its page,
 * so the scroll goes to the card around it; from a page the host has not yet
 * sized to its height it would scroll the window's own stage instead, so it
 * waits for that size, and every focus here takes `preventScroll`.
 */
function scrollWhenSized(element: HTMLElement | null): void {
  if (!element) return;
  const doc = element.ownerDocument;
  const page = doc.defaultView;
  if (!page || page.innerHeight < doc.documentElement.scrollHeight - 1) return;
  element.scrollIntoView({ block: "nearest" });
}
