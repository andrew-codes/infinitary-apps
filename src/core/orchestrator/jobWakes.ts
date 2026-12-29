import { liveGates } from "../tasks/taskHolds";
/**
 * A background job's wakes: one running past its bound, its exit, a turn
 * that ended while it ran, a timed wait that came due, and a heavy run that
 * stayed quiet while others waited, outgrew its ask or filled the graphics chip.
 *
 * The wake envelope, `renderWake` and `WAKE_WORDS`, the map of every
 * kind's words, are in `wakes.ts`.
 */

import { CAPTURE_DEVICES } from "@shared/captureDevices";
import { englishOf } from "@shared/i18n/said";
import { LOAD_COMMAND, type LoadRun } from "@shared/load";
import { isMacosQuestion, MACOS_QUESTIONS } from "@shared/macosQuestions";
import { formatDurationShort } from "@shared/quotaSignals";
import { JOB_ID } from "../jobs/jobManager";
import { capWithOverflow } from "../overflow";
import type { CaptureStopFacts } from "../placed/captureStopNotices";
import type { CrewMemoryFacts } from "../placed/crewMemoryNotices";
import type { GraphicsRunFacts } from "../placed/graphicsRunNotice";
import { ASK_TIMES, overMemoryBytes } from "../placed/overAsk";
import type { OverAskFacts } from "../placed/overAskNotice";
import type { QuestionEndedFacts } from "../placed/privacyWaitNotices";
import type { QuietRunFacts } from "../placed/quietRun";
import type { TaskGate, TaskRecord } from "../storage/taskRecords";
import type { KindWords, TypedWake, WakeFacts, WakeLane, WakeTask } from "./wakes";

export type JobFacts =
  /**
   * The crewmate's running heavy run used almost no processor for ten minutes
   * while other runs waited in its line (INF-11418); nothing stopped it.
   */
  | QuietRunFacts
  /**
   * The crewmate's running heavy run used far more memory or processors than it
   * asked for (INF-17878); nothing stopped it.
   */
  | OverAskFacts
  /**
   * The crewmate's running heavy run filled the graphics chip of a computer
   * someone uses (INF-17878); nothing stopped it.
   */
  | GraphicsRunFacts
  /**
   * The kernel held the crewmate's programs at the crew's memory ceiling, or
   * stopped one of them, on a Linux computer (#480); the app stopped nothing.
   */
  | CrewMemoryFacts
  | CaptureStopFacts
  | QuestionEndedFacts
  | {
      /** A background job ran past its bound and no longer counts as the task moving. */
      kind: "job-bound";
      task: WakeTask;
      jobId: string;
      /** The job's command, already capped for a wake. */
      command: string;
      runMs: number;
      lineState?: "waiting" | "running";
    }
  | {
      /**
       * A check-back its crewmate set with nothing running stood past the
       * bound a job has (INF-7775 part B): it no longer counts as the task
       * moving, so the ladder climbs, and its time wakes the crewmate only
       * if no turn started first.
       */
      kind: "check-back-bound";
      task: WakeTask;
      /** What the crewmate said it waits for, already capped for a wake. */
      waitingFor: string;
      /** How long ago the crewmate set it. */
      setMs: number;
      /** How long until its time. */
      dueMs: number;
    }
  | {
      /** A timed wait on an active task is over: its steer. */
      kind: "timed-wait-over";
      reason?: string;
      /**
       * The hold ended sooner because the event it waited for came
       * (INF-5145 part 2): what arrived, one line each with its fenced
       * outside words, as an Automation event rule's run lists them.
       */
      event?: string;
      /**
       * The task's oldest background job, still running when the wait ended
       * (INF-1244): its command, already capped, and how long it has run.
       */
      job?: { command: string; runMs: number; jobId?: string; waiting?: RunWaitFacts };
      /**
       * A check-back that came due under a captain gate (#1318): the card
       * that still waits on the captain, by its title when it is up.
       */
      captainCard?: { title?: string };
    }
  | {
      /**
       * Its crewmate's turn ended with a background job running and no
       * check-back named (INF-1244): the one ask for a time, once per job.
       */
      kind: "check-back-ask";
      /** The job's command, already capped. */
      command: string;
      runMs: number;
      /** How long a job counts as the task moving (`JOB_BOUND_MS`). */
      boundMs: number;
      /** The heavy run the job wraps has not left its line (#516). */
      waiting?: RunWaitFacts;
    }
  | {
      /** A background job finished (R2): its owner's next wake or turn. */
      kind: "job-exit";
      to: WakeLane;
      jobId: string;
      /** The command, already cut to its excerpt. */
      command: string;
      exitCode: number | null;
      durationMs: number;
      /** The output's tail, already capped; absent when there was none. */
      tail?: string;
      /** It never exited: its computer's run, or its Claude client, ended first (`JobExit.interrupted`). */
      interrupted?: "quit" | "crash" | "client";
      /** With `quit`: a stop signal nobody asked for ended Infinitary (`JobExit.unasked`). */
      unasked?: true;
      /** Its owner stopped it by its id (`JobExit.stopped`). */
      stopped?: "owner";
      /** The file its output is in, on the computer that ran it (`JobExit.output`). */
      output?: { path: string; transcript?: true };
      /** How a Claude client's task that ran to its end came out (`JobExit.outcome`). */
      outcome?: "completed" | "failed" | "stopped";
      /** Nobody saw how it ended (`JobExit.unseen`). */
      unseen?: true;
      /** Infinitary's pause for an update stopped it (`JobExit.paused`). */
      paused?: true;
    };

export type RunningJob = { jobId: string; command: string; startedAt: number };
/** Where and why a task's heavy run waits in its computer's line (`LoadRun`). */
export type RunWait = {
  /** The computer whose line it is, as the first mate names it. */
  computer: string;
  ahead: number;
  reason?: LoadRun["reason"];
  /** Its line holds it for the disk holding its task's work (`diskFreeBytes`). */
  disk?: true;
};
export type BoundJob = RunningJob & {
  lineState?: "waiting" | "running";
  /** Present while `lineState` is waiting. */
  waits?: RunWait;
};
/** A job as its crewmate's words name it, with its heavy run's wait while that run waits. */
export type CrewJob = RunningJob & { waiting?: RunWait & { since: number } };
/** A waiting run's facts in a wake: how long it has waited, read on the line's own clock. */
export type RunWaitFacts = RunWait & { waitedMs: number };

/**
 * The job a crewmate hears about: its oldest shell or client job, whose id
 * and command it knows. While the heavy run that job declared still waits in
 * its line, the job runs but its program has not started, so the words carry
 * the run's wait (#516). A line run with no shell or client job is named by
 * no crewmate words, as before.
 */
export function crewJob(
  shell: RunningJob | undefined,
  line: BoundJob | undefined,
): CrewJob | undefined {
  if (!shell) return undefined;
  return line?.lineState === "waiting" && line.waits
    ? { ...shell, waiting: { ...line.waits, since: line.startedAt } }
    : shell;
}

function runWaitFacts(job: CrewJob, now: number): { waiting?: RunWaitFacts } {
  if (!job.waiting) return {};
  const { since, ...wait } = job.waiting;
  return { waiting: { ...wait, waitedMs: Math.max(0, now - since) } };
}

/**
 * The job a task's bound counts: its heavy run in a line when it has one,
 * since the shell or client job that declared the run wraps it and is older,
 * and otherwise its oldest shell job (docs/report-sort.md).
 */
export function boundJob(
  shell: RunningJob | undefined,
  line: BoundJob | undefined,
): BoundJob | undefined {
  return line ?? shell;
}

/**
 * The steer a timed wait on an active task ends with (the sweep's active
 * branch), naming the task's oldest job when one still runs (INF-1244).
 */
export function timedWaitOver(
  gate: TaskGate,
  job?: CrewJob,
  now?: number,
  event?: string,
  captainCard?: { title?: string },
): TypedWake {
  return {
    facts: {
      kind: "timed-wait-over",
      ...(gate.reason ? { reason: gate.reason } : {}),
      ...(event !== undefined ? { event } : {}),
      ...(captainCard ? { captainCard } : {}),
      ...(job && now !== undefined
        ? {
            job: {
              command: capWithOverflow(job.command, "timed-wait-command"),
              runMs: now - job.startedAt,
              jobId: job.jobId,
              ...runWaitFacts(job, now),
            },
          }
        : {}),
    },
  };
}

/** The name a check-back's steer goes out once for, whatever gate stands at its time: the check-back. */
export function checkBackOnce(taskId: string, back: { at: number }): string {
  return `check-back:${taskId}:${back.at}`;
}

/** The name the job bound's wake goes out once for: the job. */
export function jobBoundOnce(job: Pick<BoundJob, "jobId" | "startedAt" | "lineState">): string {
  // A remote sample supplies elapsed age, not a stable timestamp on this clock.
  return job.lineState ? `job-bound:${job.jobId}` : `job-bound:${job.jobId}:${job.startedAt}`;
}

/**
 * A check-back its crewmate set with nothing of its running is its own look
 * again, which the app's timer wakes (INF-7775 part B): it counts as a timed
 * wait for `boundMs` from when it was set, as a sleep counts as a job, and no
 * longer. Past that the ladder climbs and one wake names it; its time steers
 * the crewmate unless a turn, such as the ladder's nudge, cleared it first.
 * A due one is never past its bound: the ladder's reconcile runs before the
 * gate sweep on each tick, and a nudge there would take the place of the one
 * steer its time sends. With a job running, the job's own bound is the
 * backstop.
 */
export function checkBackPastBound(
  record: Pick<TaskRecord, "gate" | "delivery" | "status">,
  running: boolean,
  now: number,
  boundMs: number,
): boolean {
  const back = record.delivery?.checkBack;
  return (
    back !== undefined &&
    liveGates(record).continuation?.until === back.until &&
    !running &&
    now - back.at >= boundMs &&
    back.until > now
  );
}

/** The sort's reason for the check-back bound's wake. */
// i18n-exempt: a decision ledger summary, never shown to a person
export const CHECK_BACK_BOUND = "its crewmate's own check-back stood past the bound a job has.";

/** The name the check-back bound's wake goes out once for: the check-back. */
export function checkBackBoundOnce(taskId: string, back: { at: number }): string {
  return `check-back-bound:${taskId}:${back.at}`;
}

export function checkBackBoundWake(
  task: WakeTask,
  back: { at: number; until: number; waitingFor: string },
  now: number,
): TypedWake {
  return {
    facts: {
      kind: "check-back-bound",
      task: { id: task.id, title: task.title },
      waitingFor: capWithOverflow(back.waitingFor, "check-back-bound-reason"),
      setMs: now - back.at,
      dueMs: back.until - now,
    },
    once: checkBackBoundOnce(task.id, back),
  };
}

/**
 * The reply a report naming `check_back` gets about when its crewmate is
 * woken. With nothing running the app's own timer wakes it (INF-7775 part
 * B), so a crewmate never keeps a background sleep, and with it its client,
 * alive only to be woken.
 */
export function checkBackReceipt(minutes: number, running: boolean): string {
  const after = formatDurationShort(minutes * 60_000);
  // i18n-exempt: a reply served to the crewmate, never shown to a person
  return running
    ? `When this turn ends, the app wakes you in ${after} with your running job's facts, unless a turn starts before then.`
    : `When this turn ends, the app wakes you in ${after}, unless a turn starts before then. Nothing needs to run meanwhile: start no background sleep to wait.`;
}

/**
 * Background work no one named, as the words about a job call it: by where
 * it runs - a Claude client here, or the computer that runs the task's work,
 * whatever its backend there (INF-1536).
 */
export function unnamedBackgroundWork(computer?: string): string {
  return computer ? `background work on ${computer}` : "background work in the Claude client";
}

/**
 * A timed wait's words about its running job. The id is named only where
 * the steer names the cancel (`JOB_ID`): no cancel takes a Claude client's
 * id, whether its client's own for a named task or a host-internal key the
 * crewmate never saw for unnamed work.
 */
function jobWords(job: {
  command: string;
  runMs: number;
  jobId?: string;
  waiting?: RunWaitFacts;
}): string {
  const id = job.jobId && JOB_ID.test(job.jobId) ? `${job.jobId} ` : "";
  if (job.waiting) {
    const { waitedMs, computer, ahead } = job.waiting;
    // i18n-exempt: a wake served to the crewmate's model, never shown to a person
    return `background job ${id}has not started yet: its heavy run "${job.command}" has waited ${formatDurationShort(waitedMs)} in ${computer}'s heavy-run line, with ${ahead === 0 ? "no" : ahead} run${ahead === 1 ? "" : "s"} ahead, and starts once ${startsOnce(job.waiting)}.`;
  }
  // i18n-exempt: a wake served to the crewmate's model, never shown to a person
  return `background job ${id}is still running after ${formatDurationShort(job.runMs)}: "${job.command}".`;
}

/** What a waiting run's line waits for, by the reason its line gave (`LoadRun.reason`). */
function startsOnce(wait: RunWait): string {
  // i18n-exempt: words served to the crewmate's model, never shown to a person
  if (wait.disk) return "the disk holding its work has free space again";
  // i18n-exempt: words served to the crewmate's model, never shown to a person
  if (wait.reason === "pressure") return "the computer's memory pressure eases";
  // i18n-exempt: words served to the crewmate's model, never shown to a person
  if (wait.reason === "unavailable") return "the computer's readings come back";
  if (wait.reason === "capacity")
    // i18n-exempt: words served to the crewmate's model, never shown to a person
    return "the computer has room for the processors and memory it declared";
  // i18n-exempt: words served to the crewmate's model, never shown to a person
  return "the runs ahead of it have started";
}

/**
 * How a timed wait's steer says to stop a stuck job. Only the job manager's
 * own jobs take the load command's cancel, and only they carry its id's
 * form (`JOB_ID`); a Claude client's background task, named by its client's
 * id or none, stops with the client's own tools.
 */
function stopWords(jobId: string | undefined): string {
  return jobId && JOB_ID.test(jobId)
    ? // i18n-exempt: a wake served to the crewmate's model, never shown to a person
      `stop it with \`${LOAD_COMMAND} cancel ${jobId}\` and say so`
    : // i18n-exempt: a wake served to the crewmate's model, never shown to a person
      "stop it and say so";
}

/** The check-back ask's once-name: one ask per job (INF-1244). */
export function checkBackAskOnce(job: { jobId: string; startedAt: number }): string {
  return `check-back-ask:${job.jobId}:${job.startedAt}`;
}

/** The one ask for a check-back time while a job runs (INF-1244). */
export function checkBackAsk(job: CrewJob, now: number, boundMs: number): TypedWake {
  return {
    facts: {
      kind: "check-back-ask",
      command: job.command,
      runMs: now - job.startedAt,
      boundMs,
      ...runWaitFacts(job, now),
    },
    once: checkBackAskOnce(job),
  };
}

export function jobBoundWake(task: WakeTask, job: BoundJob, now: number): TypedWake {
  return {
    facts: {
      kind: "job-bound",
      task: { id: task.id, title: task.title },
      jobId: job.jobId,
      command: capWithOverflow(job.command, "job-bound-command"),
      runMs: now - job.startedAt,
      ...(job.lineState ? { lineState: job.lineState } : {}),
    },
    once: jobBoundOnce(job),
  };
}

/**
 * A job's end as its owner hears it: its exit, or that it never exited
 * because the run of the computer it ran on, or the Claude client it ran
 * in, ended first - and so no exit will come, which is what the owner may
 * have been waiting for.
 */
function renderJobExit(facts: Extract<WakeFacts, { kind: "job-exit" }>): string {
  const job = `${facts.to === "firstmate" ? "[fm-op]" : "[job]"} background job ${facts.jobId}`;
  const ran = formatJobDuration(facts.durationMs);
  const strayStop = facts.interrupted === "quit" && facts.unasked;
  // i18n-exempt: a wake served to the owner's model, never shown to a person
  const checkFirst = `This command may have sent that signal, as one that stops every process on a port does: check that it stops only its own processes before you run it again${leftWords(facts) ? `; ${leftWords(facts)}` : "."}`;
  if (facts.unseen && strayStop)
    // i18n-exempt: a wake served to the crewmate's model, never shown to a person
    return `${job} did not report an end: "${facts.command}" had run for ${ran} when a stop signal nobody asked for ended Infinitary on this computer, and nobody saw how it ended. It may have finished. No exit will come. ${checkFirst}`;
  if (facts.unseen && facts.interrupted !== "crash")
    // i18n-exempt: a wake served to the crewmate's model, never shown to a person
    return `${job} did not report an end: "${facts.command}" had run for ${ran} when ${facts.interrupted === "quit" ? "Infinitary stopped on the computer running it" : "the Claude Code process it ran in ended"}, and nobody saw how it ended. It may have finished. No exit will come; ${leftWords(facts) || "check what it left before you run it again."}`;
  if (strayStop)
    // i18n-exempt: a wake served to the owner's model, never shown to a person
    return `${job} did not finish: "${facts.command}" was stopped after ${ran}, when a stop signal nobody asked for ended Infinitary on this computer. No exit will come. ${checkFirst}`;
  if (facts.interrupted === "quit")
    // i18n-exempt: a wake served to the crewmate's model, never shown to a person
    return `${job} did not finish: "${facts.command}" was stopped after ${ran}, when Infinitary stopped on the computer running it. No exit will come; ${leftWords(facts) || "run it again if you still need its result."}`;
  if (facts.interrupted === "crash")
    return `${job} did not finish there: "${facts.command}" was still running when Infinitary ended unexpectedly on the computer running it, and it may have kept running, even to the end. No exit will come; check what it left before you run it again.`;
  if (facts.interrupted === "client")
    // i18n-exempt: a wake served to the crewmate's model, never shown to a person
    return `${job} did not finish: "${facts.command}" was stopped after ${ran}, when ${facts.paused ? "Infinitary paused this task for an update" : "the Claude Code process it ran in ended"}. No exit will come; ${leftWords(facts) || "run it again if you still need its result."}`;
  if (facts.stopped === "owner")
    // i18n-exempt: a wake served to the crewmate's model, never shown to a person
    return `${job} stopped: you stopped "${facts.command}" after ${formatJobDuration(facts.durationMs)}, and it exited ${facts.exitCode ?? "by signal"}${facts.tail !== undefined ? `. Output tail:\n${facts.tail}` : " with no output"}`;
  if (facts.outcome === "stopped")
    // i18n-exempt: a wake served to the crewmate's model, never shown to a person
    return `${job} was stopped earlier: "${facts.command}" had run for ${ran} when it was stopped, perhaps by you. Run it again only if you still need it.${facts.output ? ` ${outputWords(facts.output)}.` : ""}`;
  if (facts.outcome)
    // i18n-exempt: a wake served to the crewmate's model, never shown to a person
    return `${job} ${facts.outcome === "completed" ? "finished" : "failed"}: "${facts.command}" ended after ${ran}.${facts.outcome === "completed" ? " If its result has not reached you yet, use it from here rather than running it again." : ""}${facts.output ? ` ${outputWords(facts.output)}.` : ""}${facts.tail !== undefined ? ` Its result:\n${facts.tail}` : ""}`;
  return `${job} finished: "${facts.command}" exited ${facts.exitCode ?? "by signal"} after ${formatJobDuration(facts.durationMs)}${facts.tail !== undefined ? `. Output tail:\n${facts.tail}` : " with no output"}`;
}

/** Where a job's output is, a subagent's being its transcript. */
function outputWords(output: { path: string; transcript?: true }): string {
  // i18n-exempt: a wake served to the crewmate's model, never shown to a person
  return output.transcript
    ? `The subagent's transcript is ${output.path}, on the computer that ran it: a long file, so read its end or search it`
    : `Its output is in ${output.path}, on the computer that ran it`;
}

/** What a job cut off left behind, to read before its work is done again; empty when nothing is known of it. */
function leftWords(facts: Extract<WakeFacts, { kind: "job-exit" }>): string {
  if (!facts.output && facts.tail === undefined) return "";
  // i18n-exempt: a wake served to the crewmate's model, never shown to a person
  return `use what it had already done, and run again only what is still missing.${facts.output ? ` ${outputWords(facts.output)}.` : ""}${facts.tail !== undefined ? ` Its output until then ended:\n${facts.tail}` : ""}`;
}

/** A job's run time in the words its exit wake has always used. */
function formatJobDuration(ms: number): string {
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))}s`;
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}m ${Math.round((ms % 60_000) / 1000)}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export const JOB_WORDS: KindWords<JobFacts> = {
  "job-bound": (facts) =>
    facts.lineState
      ? // i18n-exempt: a wake served to the first mate, never shown to a person
        `[fm-op] Task ${facts.task.id} "${facts.task.title}": ${facts.command} is ${facts.lineState === "waiting" ? "still waiting" : "running"} after ${formatDurationShort(facts.runMs)} in its line. It no longer counts as the task moving, so the idle ladder now watches the task. Nothing stopped the run.`
      : `[fm-op] task ${facts.task.id} "${facts.task.title}" has had a background job running for ${Math.round((facts.runMs / 3_600_000) * 10) / 10} hours: "${facts.command}". It no longer counts as the task moving, so the idle ladder now watches the task; the job itself keeps running.`,
  // i18n-exempt: a wake served to the first mate, never shown to a person
  "check-back-bound": (facts) =>
    `[fm-op] task ${facts.task.id} "${facts.task.title}" has waited ${Math.round((facts.setMs / 3_600_000) * 10) / 10} hours on its crewmate's own check-back, with nothing of its running: "${facts.waitingFor}", due in ${formatDurationShort(facts.dueMs)}. It no longer counts as the task moving, so the idle ladder now watches the task.`,
  "timed-wait-over": (facts) =>
    // i18n-exempt: a wake served to the crewmate's model, never shown to a person
    facts.event !== undefined
      ? `The event this task was waiting for came${facts.reason ? ` (${facts.reason})` : ""}:\n${facts.event}\nCarry on from where you stopped.`
      : `The time this task was waiting for has come${facts.reason ? ` (${facts.reason})` : ""}.${facts.job ? ` Your ${jobWords(facts.job)} ${facts.job.waiting ? `If you no longer need it, ${stopWords(facts.job.jobId)}; otherwise report again with check_back for your next look.` : `Read its output so far: if it is stuck or waiting on something that will not come, ${stopWords(facts.job.jobId)}; if it is still making progress, report again with check_back for your next look.`}` : ""}${facts.captainCard ? ` ${captainCardWords(facts.captainCard)}` : ""} Carry on from where you stopped.`,
  "check-back-ask": (facts) =>
    // i18n-exempt: a wake served to the crewmate's model, never shown to a person
    `Your turn ended while your ${jobWords(facts)} ${facts.waiting ? "Nothing tells you when it starts." : `Nothing tells you if it stalls until it ends or runs for ${formatDurationShort(facts.boundMs)}.`} Report again with check_back: how many minutes until you look at it again, and what you wait for. The app wakes you then with the job's facts. If you are not waiting on it, say so in that report.`,
  "job-exit": (facts) => renderJobExit(facts),
  "heavy-run-quiet": (facts) => renderQuietRun(facts),
  "heavy-run-over-ask": (facts) => renderOverAsk(facts),
  "heavy-run-graphics": (facts) => renderGraphicsRun(facts),
  "crew-memory": (facts) => renderCrewMemory(facts),
  "capture-stopped": (facts) => renderCaptureStop(facts),
  "question-ended": (facts) => renderQuestionEnded(facts),
};

/** A check-back's steer under a captain gate: what still waits on them, and that this time asks them nothing. */
function captainCardWords(card: { title?: string }): string {
  // i18n-exempt: a wake served to the crewmate's model, never shown to a person
  const waits = card.title
    ? `The card "${card.title}" is still up and waits on the captain`
    : "The task still waits on the captain";
  // i18n-exempt: a wake served to the crewmate's model, never shown to a person
  return `${waits}: this wake is your own check-back, not their answer, and asks nothing of them, so put no new question to them about what still waits.`;
}

const gigabytes = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(2)} GB`;

/** What the system did with a crewmate's programs, the program, its memory and the ceiling. */
function renderCrewMemory(facts: CrewMemoryFacts): string {
  // i18n-exempt: a wake served to the crewmate, never shown to a person
  const ceiling = `${gigabytes(facts.ceilingBytes)} memory ceiling that every task's programs share there`;
  if (facts.refused) {
    // i18n-exempt: a wake served to the crewmate, never shown to a person
    const which =
      facts.program === undefined ? "One of your programs" : `Your program \`${facts.program}\``;
    // i18n-exempt: a wake served to the crewmate, never shown to a person
    return `${which} asked for more memory on ${facts.label} than the system allows your task's programs: together they use ${gigabytes(facts.memoryBytes)}, at the ${ceiling}. The system refused the request instead of letting it starve the app, so a program may now fail or end with an out-of-memory error. Your other programs and the app keep running. If a program is running away, end it; if the work needs this much memory, run less at once or wait for other programs to end, and say what you did in your next report. The app stopped nothing.`;
  }
  if (facts.event === "held") {
    // i18n-exempt: a wake served to the crewmate, never shown to a person
    const most = facts.program === undefined ? "" : ` The largest is \`${facts.program}\`.`;
    // i18n-exempt: a wake served to the crewmate, never shown to a person
    return `The system is slowing your task's programs on ${facts.label}: together they use ${gigabytes(facts.memoryBytes)}, at the ${ceiling}.${most} While they stay there the system slows them rather than stopping one, so they may seem stuck. If a program is running away, end it; if the work needs this much memory, run less at once or wait for other programs to end. The app stopped nothing.`;
  }
  // i18n-exempt: a wake served to the crewmate, never shown to a person
  const which =
    facts.program === undefined ? "one of your programs" : `your program \`${facts.program}\``;
  // i18n-exempt: a wake served to the crewmate, never shown to a person
  return `The system stopped ${which} on ${facts.label} when memory ran out: it last used ${gigabytes(facts.memoryBytes)}, under the ${ceiling}. Your other programs and the app keep running, and whatever started it sees it killed by a signal (status 137 in a shell). Decide whether to run it again with less running beside it or with a smaller job, and say what you did in your next report. The app stopped nothing itself.`;
}

/** A program the app stopped for opening a device or asking macOS for it, as its crewmate hears it. */
function renderCaptureStop(facts: CaptureStopFacts): string {
  const { words } = CAPTURE_DEVICES[facts.device];
  // i18n-exempt: a wake served to the crewmate, never shown to a person
  const which = facts.program ? `your program \`${facts.program}\`` : "one of your programs";
  // i18n-exempt: a wake served to the crewmate, never shown to a person
  return `The app stopped ${which} on ${facts.label} because it opened the ${words} or asked macOS for it. A person allowed the app itself to use the ${words}, never a task's program, and macOS cannot tell the two apart. Whatever started it sees it killed by a signal (status 137 in a shell). Do not run it again as it is: the app stops it each time. Use a recorded file instead, or in Chromium its made-up ${words} (\`--use-fake-device-for-media-stream\`), which the app lets go on, and if the work truly needs the ${words}, say so in your report. Say what was stopped in your next report.`;
}

/** A program the app ended because macOS asked about it on a Mac where nobody answered. */
function renderQuestionEnded({ label, question, program }: QuestionEndedFacts): string {
  const place = isMacosQuestion(question)
    ? englishOf({ m: MACOS_QUESTIONS[question].place })
    : undefined;
  // i18n-exempt: a wake served to the crewmate, never shown to a person
  const which = program ? `your program \`${program}\`` : "one of your programs";
  // i18n-exempt: a wake served to the crewmate, never shown to a person
  const asked = place ? `may read ${place}` : "may have a permission that program needs";
  // i18n-exempt: a wake served to the crewmate, never shown to a person
  const needs = place ? `needs ${place}` : "needs that permission";
  // i18n-exempt: a wake served to the crewmate, never shown to a person
  return `The app ended ${which} on ${label}: macOS asked on that Mac's own screen whether Infinitary ${asked}, held the program until someone answers, and got no answer for 2 minutes with nobody seen using that Mac. Whatever started it sees it killed by a signal (status 137 in a shell). Do not run it again as it is: the question still stands there, and a program that meets it is held and ended again. A wide search is what usually meets it, so read a folder you can name instead. If the work ${needs}, put up one card that names ${label} and ${place ?? "the permission"} and asks for macOS's question to be answered on that Mac, and run the program again once macOS has its answer there. Say what was ended in your next report.`;
}

/** A run past its ask as its crewmate hears it: what it uses beside what it declared, and the two ways on. */
function renderOverAsk(facts: OverAskFacts): string {
  const { demand, use } = facts;
  // i18n-exempt: a wake served to the crewmate, never shown to a person
  const stop = `stop it with \`${LOAD_COMMAND} cancel ${facts.hold}\` and start it again with a limit of its own`;
  const words =
    use.resource === "memory"
      ? // i18n-exempt: a wake served to the crewmate, never shown to a person
        `has held at least ${gigabytes(overMemoryBytes(demand, use.times))} for ${formatDurationShort(use.overMs)} and holds ${gigabytes(use.heldBytes)} now${use.footprint ? ", graphics and compressed memory included" : ""}. You declared ${gigabytes(demand.memoryBytes)}. That is at least ${ASK_TIMES * use.times} times your ask, so other work there can run short of memory. If the run was not meant to grow this far, such as a cache with no limit or more workers than you planned, ${stop}${use.footprint ? "; on a Mac, `taskpolicy -m <MiB>` before the program ends that program if it passes the limit" : ""}. If the work needs this much`
      : // i18n-exempt: a wake served to the crewmate, never shown to a person
        `has used ${use.used.toFixed(1)} processors on average over the last ${formatDurationShort(use.overMs)}. You declared ${demand.cpu}. That is at least ${ASK_TIMES * use.times} times your ask, so other work there slows. If the run was not meant to spread this far, such as more workers than you planned, ${stop}. If the work needs this many`;
  // i18n-exempt: a wake served to the crewmate, never shown to a person
  return `Your heavy run ${facts.hold} on ${facts.label} ${words}, leave it running and declare that next time. Say which in your next report. The app stopped nothing.${movedWords(facts)}`;
}

/** Said when the app moved the command its crewmate waited on, to reach it (`moveWaitingCommands`). */
function movedWords(facts: { moved?: true }): string {
  // i18n-exempt: a wake served to the crewmate, never shown to a person
  return facts.moved
    ? " To reach you now, the app moved the command you were waiting on to the background: it keeps running, and your client tells you when it ends."
    : "";
}

/** A run that fills the graphics chip as its crewmate hears it: how full, how much of that is the run, and the two ways on. */
function renderGraphicsRun(facts: GraphicsRunFacts): string {
  const percent = (part: number) => `${Math.round(part * 100)}%`;
  // i18n-exempt: a wake served to the crewmate, never shown to a person
  return `Your heavy run ${facts.hold} on ${facts.label} has kept the graphics chip ${percent(facts.busyFraction)} busy for ${formatDurationShort(facts.overMs)} while someone uses that computer, so its screen may lag for them. Its programs made up ${percent(facts.runPart)} of that use. If this work can wait, stop it with \`${LOAD_COMMAND} cancel ${facts.hold}\` where it loses little, and set a check-back for a time they are likely away. If the person asked for it now, keep going. Say which in your next report. The app stopped nothing.${movedWords(facts)}`;
}

/** A quiet heavy run as its crewmate hears it: what it holds, how long, and how many wait. */
function renderQuietRun(facts: QuietRunFacts): string {
  const processors = `${facts.demand.cpu} ${facts.demand.cpu === 1 ? "processor" : "processors"}`;
  const memory = `${(facts.demand.memoryBytes / 1024 ** 3).toFixed(2)} GB`;
  // i18n-exempt: a wake served to the crewmate, never shown to a person
  const ran =
    facts.runningMs === undefined ? "" : ` and has run ${formatDurationShort(facts.runningMs)}`;
  // i18n-exempt: a wake served to the crewmate, never shown to a person
  const waits = facts.waiting === 1 ? "1 other run waits" : `${facts.waiting} other runs wait`;
  // i18n-exempt: a wake served to the crewmate, never shown to a person
  return `Your heavy run ${facts.hold} on ${facts.label} has used almost no processor for ${formatDurationShort(facts.quietMs)} while ${waits} in its line. It holds ${processors} and ${memory} declared${ran}. If its program is stuck or waiting on something that will not come, end it with \`${LOAD_COMMAND} cancel ${facts.hold}\` and say so in your next report; if it is still making progress, leave it running. The app stopped nothing.`;
}
