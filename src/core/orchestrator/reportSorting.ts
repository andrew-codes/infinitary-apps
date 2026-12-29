import { isRepairAssessment } from "@shared/checkRepair";
import { isPlanCritique } from "@shared/planCritique";
import { recoveryWay, waitStall } from "@shared/recovery";
import { capWithOverflow } from "../overflow";
import { startedProgramBranches } from "../program/programRunner";
import type { ReportEntry } from "../tasks/reportEntry";
import { builtOnRows } from "../tasks/taskQuery";
import { TaskService } from "../tasks/taskService";
import { boundedRecoveryOf, type ReportDeclaration } from "../tasks/taskTurns";
import { routineRepairReviewDeferred } from "./carefulRepair";
import { ciFactOf } from "./ciFact";
import type { CrewCore } from "./crewCore";
import { leavesTaskAsItWas } from "./crewFacts";
import type { RelayWoken, TaskRuntime } from "./crewRuntime";
import {
  type IdleRule,
  type ReportSortFacts,
  type ReportSortResult,
  type ReportSortRule,
  sortReport,
  workStillRuns,
} from "./reportSort";
import { type ReviewReturn, type WakeFiled, wakeBuiltOn } from "./reportWakes";
import { earlierPassOf } from "./reviewCarry";
import { renderWake, type TypedWake } from "./wakes";

/** What a turn did that its report wake names beside the report. */
export type TurnActs = {
  filed: TaskRuntime["filedThisTurn"];
  withdrawn: TaskRuntime["withdrawnThisTurn"];
  /** The relay this turn already woke the first mate for (`TaskRuntime.relayWoken`). */
  relayed?: RelayWoken;
  /**
   * The review verdict the crewmate knew when it wrote the report (`Reviews.verdictHeard`). A
   * relay sent mid-turn names none: its report call just kept it (`TaskRuntime.explicitHeard`).
   */
  heard?: number | undefined;
  /**
   * The number of the report call it carries (`TaskTurns.reportCallsMade`); none for a turn's
   * closing words. A call made while the report's sort waits is a later one's to name.
   */
  call?: number;
  /**
   * The report is the turn's closing text: the crewmate made no report
   * call this turn (INF-4667's finding 2).
   */
  closingText?: boolean;
};

/**
 * The wait and recovery facts a relay's wake carried, as one comparable
 * key: the bounded facts the record keeps. Facts past their band are
 * undefined, since the relay cannot carry their full text, which the
 * record's overflow file holds, so the turn's end sends it.
 */
export function relayRecovery(declared: ReportDeclaration | undefined): string | undefined {
  const { overflowed, ...facts } = boundedRecoveryOf(declared);
  return overflowed ? undefined : JSON.stringify(facts);
}

/**
 * The inbox once-name recorded on a task when its answer-up wake (row 1f)
 * goes out: a later report reads it as `answerHeard`, so a finished answer
 * wakes the first mate once per task, across restarts (INF-731, INF-8358).
 */
export const ANSWER_UP_ONCE = "answer-up";

/** The report wake of a crewmate that stopped with nothing for the sort to act on. */
function stoppedWake(wake: TypedWake): TypedWake {
  return wake.facts.kind === "report" ? { ...wake, facts: { ...wake.facts, stopped: true } } : wake;
}

/** The report wake of a program's part that answered its call while something else holds it open. */
function heldPartWake(wake: TypedWake): TypedWake {
  return wake.facts.kind === "report"
    ? { ...wake, facts: { ...wake.facts, heldPart: true } }
    : wake;
}

/**
 * The filings of a turn that wake the first mate: each one they read
 * unasked, and a program it started. A normal filing alone never does.
 */
export function wakingFilings(filed: TurnActs["filed"]): TurnActs["filed"] {
  return filed.filter((entry) => entry.read || entry.program);
}

/**
 * What can start or cut a turn and leave no row on the lane once it has: a report
 * older than one of these is not the part's last word (`replayProgramPart`).
 */
const MOVES_A_PART = ["steered", "interrupted", "failed"] as const;

/** The task a report wake and its sort speak of: its runtime, or its record's names after a quit. */
type ReportSubject = Pick<TaskRuntime, "id" | "title" | "crewmate"> & Partial<TaskRuntime>;

/** What the sort reads of a turn's filings. */
export function filedFacts(
  filed: TurnActs["filed"],
): Pick<ReportSortFacts, "filedFollowups" | "filedToRead"> {
  return {
    filedFollowups: wakingFilings(filed).length > 0,
    filedToRead: filed.some((entry) => entry.read),
  };
}

/** A turn's filings as its report's wake names them. */
export function filedOnWake(filed: TurnActs["filed"]): WakeFiled[] {
  return filed.map(({ key, title, blocks, priority, program }) => ({
    key,
    title,
    blocks,
    priority,
    ...(program ? { program } : {}),
  }));
}

/**
 * Whether the program reads this report, which closes its part. Follow-ups it
 * filed wake the first mate and the program still reads its answer, unless
 * what they outranked holds the part open.
 */
function programReads(facts: ReportSortFacts, sort: ReportSortResult): boolean {
  return (
    facts.programPart === true &&
    (sort.rule === "program-part" || (sort.rule === "filed-followups" && !sort.outranked))
  );
}

/** The idle ladder's rule ids: its wakes are the host's own, never a report's. */
const IDLE_RULES: ReadonlySet<string> = new Set<IdleRule>([
  "idle-nudge",
  "idle-wake",
  "idle-repeat",
  "idle-card",
  "job-bound",
  "provider-cut-off",
  "provider-back",
  "next-move-wake",
  "next-move-card",
  "last-part-card",
]);

/**
 * A crewmate's report sorted: whose turn it is next, the wake the first
 * mate hears when it is nobody's, and the ledger row that records each sort
 * (docs/report-sort.md). Shares the crew's state through `CrewCore`.
 */
export class ReportSorting {
  constructor(private readonly core: CrewCore) {}

  /**
   * Whose turn is it now (S7c, captain call C7 A; the restated rule at the
   * end of the scout report's R4.8)? The decision itself is `sortReport`
   * (`reportSort.ts`), pure and table-tested; this reads the witnesses the
   * idle ladder gathers for both readers (`IdleLadder.witnesses`), records
   * the sort, and wakes the
   * Firstmate only when the answer is "nobody's". No word of the report is
   * read - the retired supervision session was the only thing that ever
   * did that, and 103 of its last 120 wakes went to a task whose card was
   * already on the captain's screen.
   *
   * Routine review returns use the existing review's durable lane before
   * the sort. A report declaring a decision, recovery or other work still
   * goes through the ordinary sorter, and a failed handoff asks for recovery.
   */
  async sortReport(
    task: TaskRuntime,
    report: string,
    turn: TurnActs,
    declared: ReportDeclaration | undefined,
  ): Promise<void> {
    const builder = this.core.options.tasks.get(task.id);
    // Keep ordinary reports synchronous: their sort must precede draining
    // pending guidance at this idle boundary.
    let returned: ReviewReturn = "none";
    // A report naming a check-back, or a turn's closing words while its work
    // still moves, says its work still runs: it returns nothing to the
    // reviewer, even at a new head, and the next report that answers returns
    // the newest version (REVIEW_HANDOFF_NEXT.fix). On Dec 10 a rebuild's
    // reviewer read 6 versions while every builder report named a
    // check-back, and 27 of its 42 rounds read no new code.
    const runs = this.noteWorkRuns(task, declared, turn.closingText === true);
    const open = builder !== undefined && this.core.openReviewOf(builder.id) !== undefined;
    const hands = open && !runs;
    if (builder && open && !hands) {
      const held = this.core.reviews.answerReturn(builder, false, turn.heard);
      if (held === "held" || held === "backlog") returned = held;
    }
    if (builder && hands) {
      try {
        returned = await this.core.reviews.returnToReview(builder, report, turn.heard);
        if (
          returned === "returned" &&
          !declared?.needsFirstmate &&
          !declared?.finished &&
          !declared?.wait &&
          !declared?.workWait &&
          !declared?.recoveryWays &&
          !declared?.waitsOn?.length &&
          !declared?.files?.length &&
          !declared?.result &&
          wakingFilings(turn.filed).length === 0 &&
          turn.withdrawn.length === 0
        )
          return;
      } catch (caught) {
        // The builder's computer went mid-read: the return waits for it and
        // goes again by itself, the whole report with it (INF-5142).
        const lost = this.core.reviews.waitForLostReturn(builder, caught, () =>
          this.sortReport(task, report, turn, declared),
        );
        if (lost?.kind === "waiting") return;
        const problem =
          lost?.kind === "twice"
            ? lost.words
            : caught instanceof Error
              ? caught.message
              : String(caught);
        declared = {
          ...declared,
          needsFirstmate: `The host could not return the fix to its reviewer: ${problem}`,
        };
      }
    }
    this.core.options.tasks.readProjection(() =>
      this.sortReportInProjection(task, report, turn, declared, returned),
    );
  }

  /**
   * Wakes the first mate for the filings they read from a report the app
   * takes itself, which never reaches the sort. The wake names the task the
   * report was for: its own closes with the report, and a wake naming a
   * closed task goes with it.
   */
  wakeForFilings(
    task: Pick<TaskRuntime, "id" | "title" | "crewmate">,
    report: string,
    filed: TurnActs["filed"],
  ): void {
    if (!filedFacts(filed).filedToRead) return;
    const { tasks } = this.core.options;
    const own = tasks.get(task.id);
    const about = own?.parentId ? tasks.get(own.parentId) : undefined;
    const { id, title } = about ?? task;
    this.core.hooks().notifyOp(
      {
        facts: {
          kind: "report",
          task: { id, title },
          crewmate: task.crewmate,
          excerpt: capWithOverflow(report, "task-report"),
          filed: filedOnWake(filed),
          filedOnly: true,
          cards: [],
        },
      },
      "crewmate-report",
      id,
    );
  }

  /**
   * Keeps on the runtime whether the newest report says its work still
   * runs (`TaskRuntime.workRuns`), and returns it: at its report call,
   * which is never closing text, and again at its turn's end.
   */
  noteWorkRuns(
    task: TaskRuntime,
    declared: ReportDeclaration | undefined,
    closingText: boolean,
  ): boolean {
    task.workRuns = !this.answers(task.id, declared, closingText);
    return task.workRuns;
  }

  /**
   * Whether a report hands its version to its open review: every report but
   * one whose work still runs (`workStillRuns`), so the report row 0c would
   * wake the first mate about goes to the reviewer instead (INF-9867). A
   * check-back sets the task's at-time gate, a moving witness, so a report
   * naming one never returns, at any version.
   */
  private answers(
    taskId: string,
    declared: ReportDeclaration | undefined,
    closingText: boolean,
  ): boolean {
    const checkBack = declared?.checkBack !== undefined;
    if (!checkBack && !closingText) return true;
    return !this.core.options.tasks.readProjection(() =>
      workStillRuns({
        ...this.core.ladder.witnesses(taskId, this.core.now()),
        checkBack,
        closingText,
      }),
    );
  }

  /**
   * The report wake's typed facts, and the witnesses the sort reads beside
   * them: one builder for the turn's end and for a relay sent when it is
   * made (`relayNow`), so both say the same.
   */
  reportWake(
    task: ReportSubject,
    report: string,
    { filed, withdrawn, closingText, call }: TurnActs,
    declared: ReportDeclaration | undefined,
    pending = false,
    returned?: ReviewReturn,
  ) {
    const finished = declared?.finished === true;
    const needsFirstmate = declared?.needsFirstmate;
    // Read what the report owner normalized and kept, never the uncapped
    // declaration. A relay sent as it is made (`pending`) is not on the
    // record yet: its own words stand, and its wait and recovery facts are
    // bounded by the same owner the record uses (`boundedRecoveryOf`), so
    // the relay carries them and the turn's end has nothing new to send.
    const reports = this.core.options.tasks.lastReportEntries(task.id);
    const kept = !pending && report ? reports.at(-1) : undefined;
    const previous = pending ? reports.at(-1) : reports.at(-2);
    const bounded = pending ? boundedRecoveryOf(declared) : undefined;
    const workWait = bounded ? bounded.workWait : kept?.declared.workWait;
    const record = this.core.options.tasks.get(task.id);
    const stall = workWait ? waitStall(workWait, previous?.declared.workWait) : undefined;
    const recoveryWays = bounded
      ? bounded.recoveryWays?.map(recoveryWay)
      : kept?.declared.recoveryWays;
    const refused = record?.delivery?.cardRefusal;
    const ci = ciFactOf(record?.delivery, this.core.now());
    const waits = (record ? this.core.ladder.unstartedWaits(record) : []).map((wait) => ({
      key: wait.key || wait.id,
      title: wait.title,
      state: wait.status === "dropped" ? ("dropped" as const) : ("not-started" as const),
    }));
    // A hold on this task's finding ends when it reports, not when it
    // closes (INF-735): the work held on it is named on every wake.
    const waiting = (record ? this.core.ladder.heldOn(record) : []).map((held) => ({
      id: held.id,
      key: held.key || held.id,
      title: held.title,
    }));
    // A pass that does not cover the version now on offer is named, so an
    // earlier review never reads as covering later work (INF-3141).
    const earlierPass = earlierPassOf(record?.delivery);
    const head =
      task.committed?.head ?? record?.delivery?.validationHead ?? record?.delivery?.headSha;
    const reread = record ? this.core.reviewToReread(record, head) : undefined;
    // What the host did with this report for that review: a relay made
    // mid-turn says what the turn's end will do (`Reviews.answerReturn`).
    const review = reread && {
      ...reread,
      returned:
        returned ??
        (pending && record
          ? (this.core.reviews.answerReturn(
              record,
              this.answers(task.id, declared, closingText === true),
              task.explicitHeard,
            ) ?? "none")
          : "none"),
    };
    const repairWithoutRoutineReview =
      record && head && routineRepairReviewDeferred(record, head) ? head : undefined;
    const builtOn = wakeBuiltOn(builtOnRows(this.core.options.tasks, task.id));
    const programBranches = startedProgramBranches(this.core.options.tasks, task.id);
    const wait = pending ? declared?.wait : record?.delivery?.captainWait;
    const witnesses = this.core.ladder.witnesses(
      task.id,
      this.core.now(),
      Boolean(wait),
      task.committed,
    );
    // A report whose work still runs starts no review (row 0e), and when
    // another row wakes on it, its words say so rather than "start its review".
    // Unread proof keeps the plain words: row 0d wakes on such a report too
    // and asks for the review that reads the proof, so holding here would
    // give the first mate both orders in one wake.
    const carefulUnreviewed =
      witnesses.carefulUnreviewed &&
      (!witnesses.proofUnread &&
      workStillRuns({
        ...witnesses,
        checkBack: declared?.checkBack !== undefined,
        closingText: closingText === true,
      })
        ? { ...witnesses.carefulUnreviewed, held: true as const }
        : witnesses.carefulUnreviewed);
    const rule = this.core.ruleNotes()?.pointer(task.id);
    // A wait it declared with nothing on the captain's screen to answer is
    // the card the Firstmate owes (INF-11): the wake says what he must decide.
    const unseenWait = witnesses.decisionCardOpen ? undefined : wait;
    // A finished answer still on the captain's screen is named as such, so
    // the wake never reads as "nothing is left" while their Done is to come.
    const answerUp = witnesses.decisionCardOpen
      ? undefined
      : witnesses.answerReady
        ? ("saved" as const)
        : finished && witnesses.finishedCardUp
          ? witnesses.captainAside
            ? ("aside" as const)
            : ("card" as const)
          : undefined;
    const heldMerge = needsFirstmate ? this.core.ladder.heldMerge(record) : undefined;
    const cardFacts = this.core.cards.threads.wakeCards(task.id);
    const { turns } = this.core.options.tasks;
    const unheard = turns.unheardReports(task.id, call, report);
    const endedHold = record?.delivery?.endedHold;
    const wake: TypedWake = {
      facts: {
        kind: "report",
        task: { id: task.id, title: task.title },
        crewmate: task.crewmate,
        excerpt: capWithOverflow(kept?.text ?? report, "task-report"),
        ...(rule ? { rule } : {}),
        filed: filedOnWake(filed),
        ...(waits.length > 0 ? { waits } : {}),
        ...(waiting.length > 0 ? { waiting } : {}),
        ...cardFacts,
        ...(heldMerge
          ? { heldMerge, cards: cardFacts.cards.filter((card) => card.id !== heldMerge.heldNote) }
          : {}),
        ...(refused ? { refused } : {}),
        ...(withdrawn.length > 0 ? { withdrawn } : {}),
        ...(unseenWait ? { captainWait: unseenWait.reason } : {}),
        ...(finished ? { finished: true } : {}),
        ...(answerUp ? { answerUp } : {}),
        reportCall: call ?? turns.reportCallsMade(task.id),
        ...(unheard ? { unheard: { ...unheard, key: record?.key || task.id } } : {}),
        ...(endedHold ? { endedHold } : {}),
        ...(needsFirstmate ? { needsFirstmate } : {}),
        ...(needsFirstmate && record?.shape?.unsafe_data_reader === true
          ? { readerAsk: true as const }
          : {}),
        ...(pending ? { midTurn: true as const } : {}),
        ...(declared?.captainWords
          ? {
              captainWords: {
                text: declared.captainWords.text,
                at: declared.captainWords.at,
                ...(declared.captainWords.line !== undefined
                  ? { line: declared.captainWords.line }
                  : {}),
              },
            }
          : {}),
        ...(stall ? { stall } : {}),
        ...(recoveryWays ? { recoveryWays } : {}),
        ...(workWait ? { workWait } : {}),
        ...(builtOn ? { builtOn } : {}),
        ...(programBranches.length > 0 ? { programBranches } : {}),
        ...(declared?.result ? { result: declared.result } : {}),
        ...(ci ? { ci } : {}),
        ...(review ? { review } : {}),
        ...(earlierPass ? { earlierPass } : {}),
        ...(repairWithoutRoutineReview ? { repairWithoutRoutineReview } : {}),
        ...(witnesses.proofUnread ? { proofUnread: witnesses.proofUnread } : {}),
        ...(carefulUnreviewed ? { carefulUnreviewed } : {}),
        ...(witnesses.unstartedReview ? { unstartedReview: witnesses.unstartedReview } : {}),
        ...(record?.shape?.internal_step === true ? { step: true } : {}),
        ...(witnesses.captainGateOwed ? { cardOwed: true } : {}),
      },
    };
    return { wake, record, witnesses, stall, recoveryWays, waiting, review };
  }

  /**
   * What this turn's end will do with the wait the newest report call
   * declared, should no card be up by then: the sort's own answer over the
   * facts as they stand, so the receipt promises a wake only where the sort
   * sends one (#2004). `own` is a report its review, plan check or repair
   * assessment settles, which this sort never reads.
   */
  waitSorted(task: TaskRuntime): ReportSortResult | "own" {
    const shape = this.core.options.tasks.get(task.id)?.shape;
    if (shape?.kind === "review" || isRepairAssessment(shape) || isPlanCritique(shape))
      return "own";
    const declared = task.explicitDeclared;
    const turn = { filed: [...task.filedThisTurn], withdrawn: [...task.withdrawnThisTurn] };
    return this.core.options.tasks.readProjection(() => {
      const parts = this.reportWake(task, task.explicitReport ?? "", turn, declared, true);
      const facts = this.sortFacts(task, turn, declared, parts, "none");
      // The wait reaches the record, and its gate, only as the turn ends.
      const captainGateOwed = !facts.decisionCardOpen && !facts.answerReady;
      return sortReport({ ...facts, captainGateOwed });
    });
  }

  /** Whether a relay this task's crewmate makes now wakes the first mate at once (`relayNow`). */
  relayWakesNow(task: TaskRuntime): boolean {
    if (this.core.cards.threadAwaitingAuthor(task.id)) return false;
    const record = this.core.options.tasks.get(task.id);
    if (!record || TaskService.isClosed(record)) return false;
    // A reviewer's or a repair assessment's report settles at the turn's
    // end through its own owner, which carries its request on.
    return record.shape?.kind !== "review" && !isRepairAssessment(record.shape);
  }

  /**
   * A relay wakes the first mate when it is made (INF-3926's finding 2):
   * a report that declares `needs_firstmate` carries a captain decision
   * only the first mate can carry out, and its crewmate's turn may go on
   * for an hour after it. So the report call itself sorts it at row 0a
   * and wakes the first mate, with the same words the turn's end would
   * send. A captain reply still waiting for this crewmate's answer holds
   * it (row 0), and the turn's end decides as before. The same request
   * twice in one turn wakes once. A relay the turn's end would not sort
   * (a review's verdict, a repair assessment) waits for it as before.
   */
  relayNow(task: TaskRuntime): void {
    const report = task.explicitReport;
    const declared = task.explicitDeclared;
    const request = declared?.needsFirstmate;
    if (report === undefined || !request) return;
    if (task.relayWoken?.request === request) return;
    if (!this.relayWakesNow(task)) return;
    task.relayWoken = {
      request,
      report,
      at: this.core.now(),
      filed: wakingFilings(task.filedThisTurn).length,
      withdrawn: task.withdrawnThisTurn.length,
      recovery: relayRecovery(declared),
    };
    const turn = {
      filed: [...task.filedThisTurn],
      withdrawn: [...task.withdrawnThisTurn],
      ...(task.explicitCall === undefined ? {} : { call: task.explicitCall }),
    };
    this.core.options.tasks.readProjection(() => {
      const { wake, stall, recoveryWays } = this.reportWake(task, report, turn, declared, true);
      if (this.core.bypassesSupervision(task.id)) {
        this.core.hooks().notifyOp(wake, "crewmate-report", task.id);
        return;
      }
      const sort = sortReport({
        ...this.core.ladder.witnesses(task.id, this.core.now()),
        ...filedFacts(turn.filed),
        finished: declared?.finished === true,
        needsFirstmate: true,
        recovery: stall !== undefined || recoveryWays !== undefined,
        workObservable: task.session?.controlProfile.backgroundWork === "host",
      });
      this.recordSort(task.id, task.title, wake, sort.verdict, sort.reason, sort.rule, () => {
        if (sort.wake) this.core.hooks().notifyOp(wake, "crewmate-report", task.id);
      });
    });
  }

  private sortReportInProjection(
    task: TaskRuntime,
    report: string,
    turn: TurnActs,
    declared: ReportDeclaration | undefined,
    returned: ReviewReturn,
  ): void {
    const { filed, relayed } = turn;
    const needsFirstmate = declared?.needsFirstmate;
    // The relay already woke the first mate when it was made (INF-3926's
    // finding 2): the same report with nothing new since sends no second
    // wake. Its wait and recovery facts rode that wake (INF-4497's finding
    // 5), so only facts the relay did not carry wake again.
    if (
      relayed &&
      needsFirstmate === relayed.request &&
      report === relayed.report &&
      wakingFilings(filed).length === relayed.filed &&
      turn.withdrawn.length === relayed.withdrawn &&
      relayed.recovery !== undefined &&
      relayRecovery(declared) === relayed.recovery &&
      !declared?.checkBack
    )
      return;
    const parts = this.reportWake(task, report, turn, declared, false, returned);
    const facts = this.sortFacts(task, turn, declared, parts, returned);
    const { programPart } = facts;
    if (this.core.bypassesSupervision(task.id) && !programPart) {
      this.core.hooks().notifyOp(parts.wake, "crewmate-report", task.id);
      return;
    }
    const sort = sortReport(facts);
    const reads = programReads(facts, sort);
    const wake = sort.nothingElse
      ? stoppedWake(parts.wake)
      : programPart && !reads
        ? heldPartWake(parts.wake)
        : parts.wake;
    this.recordSort(task.id, task.title, wake, sort.verdict, sort.reason, sort.rule, () => {
      if (sort.rule === "answer-up") this.core.options.inbox.recordOnce(task.id, ANSWER_UP_ONCE);
      if (sort.wake) this.core.hooks().notifyOp(wake, "crewmate-report", task.id);
    });
    if (reads) void this.core.crewPrograms.closeProgramPart(task.id);
  }

  /**
   * Closes a part the program waits on again after a quit when its last
   * report settled it (docs/programs.md, "The journal and replay"). A report
   * the running app sorted and held stays held, whatever became of what held
   * it; any other takes the running app's own sort, over the facts as they
   * stand now. Either way nothing may have reached the part since. It wakes
   * nobody: a part it leaves open is still its crewmate's, its card's or the
   * first mate's.
   */
  async replayProgramPart(partId: string): Promise<void> {
    const { tasks } = this.core.options;
    const report = tasks.lastReportEntries(partId).at(-1);
    const record = tasks.get(partId);
    if (!report || !record || this.movedSince(partId, report)) return;
    if (this.core.options.heldPartSince?.(partId, report.at)) return;
    const subject: ReportSubject = {
      ...(this.core.tasks.get(partId) ?? {}),
      id: partId,
      title: record.title,
      crewmate: record.assignee ?? "",
    };
    await this.core.reportIntake.noteCommittedVersion(subject, report.at);
    if (this.core.disposed() || this.movedSince(partId, report)) return;
    const { waitingOnCaptain: wait, checkBack, finished, needsFirstmate } = report.declared;
    const declared: ReportDeclaration = {
      ...(report.result ? { result: report.result } : {}),
      ...(wait ? { wait } : {}),
      ...(finished ? { finished } : {}),
      ...(needsFirstmate ? { needsFirstmate } : {}),
      ...(checkBack ? { checkBack: { minutes: 0, waitingFor: checkBack.waitingFor } } : {}),
    };
    const turn: TurnActs = { filed: [], withdrawn: [] };
    const reads = tasks.readProjection(() => {
      const parts = this.reportWake(subject, report.text, turn, declared);
      const facts = this.sortFacts(subject, turn, declared, parts, "none");
      return programReads(facts, sortReport(facts));
    });
    if (reads) await this.core.crewPrograms.closeProgramPart(partId);
  }

  /**
   * Whether a turn, or words that will start one, came to the task after this
   * report. The reporting turn's own rows leave the lane as its report is
   * recorded, so a row still there is one no report answers, however old. A
   * row stays in flight across a quit while its turn runs on another computer.
   */
  private movedSince(taskId: string, report: ReportEntry): boolean {
    const { inbox, tasks } = this.core.options;
    return (
      tasks.eventsOfKinds(taskId, MOVES_A_PART).some((event) => event.id > report.eventId) ||
      [...inbox.allFor(taskId), ...inbox.inFlight(taskId)].some((row) => !leavesTaskAsItWas(row))
    );
  }

  /** The facts a turn-end report is sorted on; its receipt reads the same ones (`waitSorted`). */
  private sortFacts(
    task: ReportSubject,
    turn: TurnActs,
    declared: ReportDeclaration | undefined,
    parts: ReturnType<ReportSorting["reportWake"]>,
    returned: ReviewReturn,
  ): ReportSortFacts {
    const { record, witnesses, stall, recoveryWays, waiting, review } = parts;
    // A program's part answering its call is the program's to read (INF-799);
    // one that names a check-back says its work still runs (INF-2037).
    const programPart =
      this.core.programs.awaits(task.id) &&
      !declared?.checkBack &&
      (declared?.result !== undefined ||
        (!record?.shape?.result_schema && !declared?.wait && !declared?.needsFirstmate));
    return {
      ...witnesses,
      ...filedFacts(turn.filed),
      internalStep: record?.shape?.internal_step === true,
      finished: declared?.finished === true,
      answerHeard: this.core.options.inbox.woken(task.id, ANSWER_UP_ONCE),
      needsFirstmate: declared?.needsFirstmate !== undefined,
      recovery: stall !== undefined || recoveryWays !== undefined,
      declaresWait: declared?.wait !== undefined,
      waitedOn: waiting.length > 0,
      closingText: turn.closingText === true,
      checkBack: declared?.checkBack !== undefined,
      // A builder waiting on its reviewer's question card waits on the
      // captain (INF-5004); a plain report is still re-read.
      reviewReread:
        review !== undefined &&
        returned !== "returned" &&
        !(declared?.wait !== undefined && witnesses.decisionCardOpen),
      programPart,
      // A session that is gone cannot prove anything either; the record
      // keeps that the host could not tell, and the report still wakes.
      workObservable: task.session?.controlProfile.backgroundWork === "host",
    };
  }

  /**
   * One row per sort, with the rule that sorted it (R4.4) and the wake's
   * typed facts beside its served text (P6), so `flag_missed_escalation`,
   * the miss deriver, the supervision extractor and the replay scorer keep
   * reading one ledger. The wake rides the store's own transaction: the
   * record of a decision and its effect still commit together.
   */
  recordSort(
    taskId: string,
    title: string,
    wake: string | TypedWake,
    verdict: "routine" | "captain",
    reason: string,
    rule: ReportSortRule | IdleRule,
    effect: () => void,
  ): void {
    const record = this.core.options.recordSort;
    if (!record) {
      effect();
      return;
    }
    record({
      taskId,
      ...(typeof wake === "string" ? { wake } : { wake: renderWake(wake), facts: wake.facts }),
      verdict,
      summary: `"${title}": ${reason}`,
      rule,
      wakeKind: IDLE_RULES.has(rule) ? "agent" : "crewmate-report",
      effect,
    });
  }
}
