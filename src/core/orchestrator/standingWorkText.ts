import { formatDurationShort } from "@shared/quotaSignals";
import { cutText } from "@shared/textCut";
import { encode } from "@toon-format/toon";
import { oldestFirst, type TaskRecord } from "../storage/taskRecords";
import { liveFirstmateTask } from "../tasks/firstmateTasks";
import { failedStartOf } from "../tasks/roomRetry";
import { liveGates } from "../tasks/taskHolds";
import { TaskService } from "../tasks/taskService";
import { keyOrId } from "../tasks/taskWriter";
import { latestCaptainAnswer } from "./captainAnswers";
import { keptMergeStop } from "./keptMergeStop";
import { readerSavedLine, servedTaskTitle, withReaderDataReminder } from "./readerData";
import type { RowAnswers } from "./standingAnswers";
import {
  batchPlaces,
  begun,
  checkFacts,
  type SharedLine,
  type Standing,
  type StandingRow,
  type StandingWork,
  type StandingWorkHost,
  standingSince,
} from "./standingWork";
import { canRunNow, planName } from "./workCapacity";

/** A row shown on a beat, when it was last shown, and the tasks behind it that it names. */
export type ShownRow = { row: StandingRow; last: number | undefined; behind: Standing[] };

/** What a row carries of the newest report; the record holds it whole. */
const REPORT_CHARS = 500;
const REASON_CHARS = 400;
/** The most parts, requests and check names a row lists. */
const LISTED = 6;

/** The host's own words on a row, one table so what a row can say is read in one place. */
// i18n-exempt: served to the first mate in English
const SAID = {
  hold: "a hold",
  gate: "a gate on the captain",
  crewmate: "its crewmate",
  asking: "its crewmate, asking you",
  refused: "the app, refusing its start",
  noEnd: "nothing it named",
  reviewUnstarted: "not started",
  reviewCutOff: "on a computer out of reach",
  card: "the captain: a card is up or put aside",
  starts: "the app's queue of starts",
  batch: (project: string) => `the batch line of ${project}`,
  checks: (project: string) => `the checks of ${project} to start, queued where the project lives`,
  plan: (name: string) => `the plan ${name}`,
  spentPlan: "a plan that ran out",
  computer: "a computer that runs work",
  outOfReach: (computer: string) => `${computer}, which is out of reach`,
  room: (computer: string) => `room in the line of ${computer}`,
};

const iso = (at: number) => new Date(at).toISOString();
const flat = (text: string, max: number) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length <= max ? line : `${cutText(line, max - 1)}…`;
};
const some = <T>(key: string, list: readonly T[]) => (list.length > 0 ? { [key]: list } : {});

/**
 * The due rows and what work can run on now, in the first mate's context format (TOON), for the
 * first mate to judge: it names no cause and proposes nothing. Words someone wrote ride between
 * reader-data marks where they may quote what anyone can write.
 */
export function standingWorkText(
  host: StandingWorkHost,
  work: StandingWork,
  shown: readonly ShownRow[],
  more: number,
  now: number,
  answers: RowAnswers,
): string {
  const { tasks } = host;
  const places = batchPlaces(tasks, host.repos);
  const stood = (at: number) => formatDurationShort(now - at);
  const title = (task: TaskRecord) =>
    servedTaskTitle({ id: task.id, title: task.title }, tasks.graph, "line");
  const words = (task: TaskRecord, field: string, text: string) =>
    task.shape?.unsafe_data_reader ? readerSavedLine(`standing:${task.id}:${field}`, text) : text;
  const keyed = (id: string) => {
    const task = tasks.get(id);
    return task ? keyOrId(task) : id;
  };
  const named = (task: TaskRecord) => ({ task: keyOrId(task), title: title(task) });

  /** The newest reason someone gave for the wait, with who gave it and when. */
  const reasonOf = (record: TaskRecord) => {
    const given: { by: string; at: number; said: string; [fact: string]: unknown }[] = [];
    const { continuation, decision } = liveGates(record);
    if (continuation?.reason) {
      const set = tasks.turns.holdSetAt(record);
      given.push({
        by: set === undefined ? SAID.hold : "you",
        at: set ?? record.updatedAt,
        said: continuation.reason,
      });
    }
    if (decision?.reason)
      given.push({
        by: SAID.gate,
        at: record.idleSince ?? record.updatedAt,
        said: decision.reason,
      });
    const report = tasks.lastReportEntries(record.id).at(-1);
    const wait = report?.declared.workWait;
    if (report && wait)
      given.push({
        by: SAID.crewmate,
        at: report.at,
        said: wait.observation,
        ends_with: wait.end ?? SAID.noEnd,
        owner: wait.owner,
      });
    if (report?.declared.needsFirstmate)
      given.push({
        by: SAID.asking,
        at: report.at,
        said: report.declared.needsFirstmate,
      });
    const refused = failedStartOf(record);
    if (refused)
      given.push({
        by: SAID.refused,
        at: refused.at ?? record.updatedAt,
        said: refused.reason,
      });
    const newest = given.sort((a, b) => b.at - a.at)[0];
    if (!newest) return {};
    const { by, at, said, ...facts } = newest;
    const reason = readerSavedLine(`standing:${record.id}:reason`, flat(said, REASON_CHARS));
    return { reason: { by, at: iso(at), said: reason, ...facts } };
  };

  /** Where it stands now, from typed facts alone; a fact that does not hold is left out. */
  const stateOf = (record: TaskRecord) => {
    const held = host.waits.witnesses(record.id, now);
    const stopped = tasks.starts.stoppedByCaptain(record);
    const { continuation } = liveGates(record);
    const step = record.delivery?.firstmateStep;
    const place = places.get(record.id);
    const stop = keptMergeStop(record.delivery);
    const { red, pending, queued } = checkFacts(record);
    const parts = tasks.graph
      .openChildren(record.id)
      .filter((part) => !TaskService.isDeliveryChild(part) && !begun(tasks, part));
    const review = tasks.graph
      .openChildren(record.id)
      .find((child) => child.shape?.kind === "review");
    // Check names come from where the project lives, so they ride between reader-data marks.
    const names = (checks: readonly string[], field: string) =>
      readerSavedLine(`standing:${record.id}:${field}`, checks.slice(0, LISTED).join(", "));
    return {
      ...(begun(tasks, record) || stopped ? {} : { not_started: true }),
      ...(stopped ? { stopped_by_captain: iso(tasks.starts.latestStopAt(record.id) ?? now) } : {}),
      ...(record.delivery?.captainAction ? { step_for_the_captain: true } : {}),
      ...(liveFirstmateTask(record)
        ? {
            assigned_to_you: true,
            goal: readerSavedLine(
              `standing:${record.id}:goal`,
              flat(record.goal ?? "", REASON_CHARS),
            ),
            ...(step ? { after_merge_of: keyed(step.origin) } : {}),
          }
        : {}),
      ...(continuation?.until !== undefined ? { held_until: iso(continuation.until) } : {}),
      ...(record.activity === "interrupted" ? { interrupted: true } : {}),
      ...(held.finishedNoCard ? { finished_with_no_card_up: true } : {}),
      ...(held.askedFirstmate ? { asked_you: true } : {}),
      ...(held.captainGateOwed ? { waits_for_the_captain_with_no_card_up: true } : {}),
      ...(held.answerReady ? { captain_answer_not_sent: true } : {}),
      ...(review
        ? {
            review: {
              task: keyOrId(review),
              state:
                review.status === "open"
                  ? SAID.reviewUnstarted
                  : host.waits.witnesses(review.id, now).outOfReach
                    ? SAID.reviewCutOff
                    : review.activity,
              ...reasonOf(review),
            },
          }
        : {}),
      ...(stop && stop.on !== "queue"
        ? {
            approved_merge_stopped_on: stop.on,
            stopped_at: stop.head,
            ...(stop.red.length > 0 ? { red_checks: names(stop.red, "red-checks") } : {}),
          }
        : red.length > 0
          ? {
              red_checks: names(
                red.map(({ name }) => name),
                "red-checks",
              ),
            }
          : {}),
      ...(pending > 0 ? { checks_unfinished: pending, checks_queued: queued } : {}),
      ...(place
        ? {
            in_batch_line: {
              ...(place.formed !== undefined ? { newest_batch_formed: iso(place.formed) } : {}),
              formed_without_it: place.passedOver,
              ...(place.behind ? { behind: keyed(place.behind) } : {}),
            },
          }
        : {}),
      ...some(
        "parts_not_started",
        parts.slice(0, LISTED).map((part) => ({
          ...named(part),
          stopped_by_captain: tasks.starts.stoppedByCaptain(part),
          waits_on: tasks.graph.waitingOn(part.id).map(keyOrId).join(" "),
        })),
      ),
      ...(parts.length > LISTED ? { parts_not_started_total: parts.length } : {}),
    };
  };

  const projectName = (id: string) => host.repos.list().find((repo) => repo.id === id)?.name ?? id;
  const lineOf = (line: SharedLine) => {
    switch (line.kind) {
      case "your-captain":
        return { waits_for: SAID.card };
      case "starts":
        return { waits_for: SAID.starts };
      case "batch":
        return { waits_for: SAID.batch(projectName(line.repoId)) };
      case "check-queue":
        return {
          waits_for: SAID.checks(projectName(line.repoId)),
        };
      case "account": {
        for (const { allowance, where } of host.capacity.plans()) {
          const plan = allowance?.providers.find(({ accountId }) => accountId === line.accountId);
          if (plan) return { waits_for: SAID.plan(planName(plan, where)) };
        }
        return { waits_for: SAID.spentPlan };
      }
      case "computer":
      case "computer-line": {
        const computer = host.capacity.computers().find(({ id }) => id === line.computerId);
        const name = computer?.name ?? SAID.computer;
        return {
          waits_for: line.kind === "computer" ? SAID.outOfReach(name) : SAID.room(name),
        };
      }
    }
  };

  /** The first mate's own last answer on the row, so it weighs its words against today's facts. */
  const yourAnswer = (row: StandingRow) => {
    const { wait, steer, cards } = answers.last(row);
    const kept = (field: string, text: string) =>
      readerSavedLine(`standing:${row.id}:${field}`, flat(text, REASON_CHARS));
    return {
      ...(wait && !(steer && steer.at > wait.at)
        ? {
            you_let_it_wait: {
              at: iso(wait.at),
              weighed: kept("weighed", wait.weighed),
              why: kept("why", wait.why),
              ...(wait.again !== undefined ? { look_again: iso(wait.again) } : {}),
            },
          }
        : {}),
      ...(steer && !(wait && wait.at >= steer.at)
        ? { you_steered: { at: iso(steer.at), text: kept("steer", steer.text) } }
        : {}),
      ...(row.line?.kind === "your-captain" ? {} : some("asked_on_cards", cards.slice(0, LISTED))),
    };
  };

  const rowText = ({ row, last, behind }: ShownRow) => {
    const { task, line, ask } = row;
    const answer = task ? latestCaptainAnswer(tasks, task.id) : undefined;
    const report = task ? tasks.lastReportEntries(task.id).at(-1) : undefined;
    const own = task && row.clocks.find((clock) => clock.task.id === task.id);
    const named_behind = new Set(behind.map((one) => one.task.id));
    // Work nobody began stands behind it too, and its start is what the wait costs.
    // Oldest first: links made in the same moment come back in no kept order, and the list is cut.
    const unbegun = task
      ? oldestFirst(
          tasks.graph
            .liveWaiters(task.id)
            .filter((waiter) => !begun(tasks, waiter) && !named_behind.has(waiter.id)),
        )
      : [];
    return {
      ...(task ? named(task) : line ? lineOf(line) : {}),
      ...(ask ? { request: ask.id, no_live_work_or_answer: true } : {}),
      ...(task ? {} : { row: row.id }),
      standing_for: stood(standingSince(row)),
      ...(own ? { last_step: { what: own.step.what, at: iso(own.step.at) } } : {}),
      ...(row.released !== undefined ? { all_it_waited_for_closed: iso(row.released) } : {}),
      ...(task ? { ...stateOf(task), ...reasonOf(task) } : {}),
      ...(report && task
        ? {
            newest_report: {
              at: iso(report.at),
              text: words(task, "report", flat(report.text, REPORT_CHARS)),
            },
          }
        : {}),
      ...(answer && task
        ? {
            last_answer: {
              at: iso(answer.at),
              text: words(task, "answer", flat(answer.text, REASON_CHARS)),
            },
          }
        : {}),
      ...some(
        "behind",
        behind.map(({ task: waiter, step }) => ({
          ...named(waiter),
          standing_for: stood(step.at),
          last_step: step.what,
        })),
      ),
      ...(row.behind.length > behind.length ? { behind_total: row.behind.length } : {}),
      ...some("not_started_behind", unbegun.slice(0, LISTED).map(named)),
      ...some("open_asks", [...row.asks].sort().slice(0, LISTED)),
      ...(last !== undefined ? { last_looked_at: iso(last) } : {}),
      ...(answers.unanswered(row) ? { no_answer_since_that_look: true } : {}),
      ...yourAnswer(row),
    };
  };

  // i18n-exempt: served to the first mate in English
  const standing_work = {
    note: `Begun work that took no real step for 2 hours, listed again each time that standing time doubles, and on the next heartbeat until it has an answer; each wait at its end with what waits behind it. can_run_now is what the app holds this minute. Listing grants no permission.`,
    now: iso(now),
    rows: shown.map(rowText),
    ...(more > 0 ? { more } : {}),
    can_run_now: canRunNow(host, now),
    open_ask_count: work.openAsks,
    filed_for_later: {
      under_3_days: work.filedForLater.under3Days,
      "3_to_14_days": work.filedForLater.days3To14,
      over_14_days: work.filedForLater.over14Days,
    },
    saved_plans_not_built: {
      count: work.savedPlans.count,
      ...(work.savedPlans.oldest !== undefined ? { oldest: iso(work.savedPlans.oldest) } : {}),
    },
  };
  return withReaderDataReminder(encode({ standing_work }));
}
