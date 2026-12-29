import { waitsInQueue } from "@shared/checkSnapshot";
import type { LoadRun } from "@shared/load";
import type { QuotaProviderView } from "@shared/quota";
import { formatDurationShort } from "@shared/quotaSignals";
import type { AllowanceAt } from "../quota/allowanceAt";
import { effectiveFromProvider, limitingResetOf, modelGroupRooms } from "../quota/catalog";
import type { TaskRecord } from "../storage/taskRecords";
import type { TaskService } from "../tasks/taskService";
import { keyOrId } from "../tasks/taskWriter";
import { servedTaskTitle } from "./readerData";
import type { StandingRepos } from "./standingWork";

/** One computer that runs work, with the runs that asked its line for room. */
export type WorkComputer = {
  /** Its device id; null for the computer the first mate lives on. */
  id: string | null;
  name: string;
  inReach: boolean;
  takesNewWork: boolean;
  /** Undefined while its line has not answered. */
  runs?: readonly LoadRun[];
};

/** What the app already holds about where work can run, read when a beat asks. */
export type WorkCapacityHost = {
  /** Each computer's accounts, as the first mate's allowance line reads them. */
  plans(): readonly AllowanceAt[];
  computers(): readonly WorkComputer[];
};

/** A release or promotion closed this recently is worth naming beside a wait for one. */
const RECENT_RELEASE_MS = 7 * 24 * 60 * 60_000;
/** The most releases and queued checks named. */
const LISTED = 5;

const iso = (at: number) => new Date(at).toISOString();

/** What the allowance line calls an account, so a row and the table name it alike. */
export function planName(provider: QuotaProviderView, where?: string): string {
  const name = provider.accountLabel
    ? `${provider.provider}/${provider.accountLabel}`
    : provider.provider;
  return where ? `${name} ${where}` : name;
}

function creditWords(provider: QuotaProviderView): string {
  const { credits } = provider;
  if (!credits) return "unknown";
  // i18n-exempt: served to the first mate in English
  const amount =
    credits.state !== "available"
      ? ""
      : credits.unlimited
        ? " (no limit)"
        : credits.balance !== undefined
          ? ` (${credits.balance})`
          : credits.usedPercent !== undefined
            ? ` (${Math.round(credits.usedPercent)}% of the monthly limit used)`
            : "";
  return `${credits.state}${amount}`;
}

function planRows(plans: readonly AllowanceAt[], now: number) {
  return plans.flatMap(({ allowance, where }) =>
    (allowance?.providers ?? []).map((provider) => {
      const left = effectiveFromProvider(provider, now).effectivePercentRemaining;
      const reset = limitingResetOf(provider, now);
      const groups = left === undefined ? modelGroupRooms(provider, now) : [];
      return {
        plan: planName(provider, where),
        left:
          left !== undefined
            ? `${Math.round(left)}%`
            : groups.length > 0
              ? groups.map(({ group, percent }) => `${group} ${Math.round(percent)}%`).join(", ")
              : provider.status === "ok"
                ? "unknown"
                : provider.status,
        resets: reset === undefined ? "" : iso(reset),
        credits: creditWords(provider),
        keep_going_on_credits: provider.keepGoingOnCredits === true,
      };
    }),
  );
}

function computerRows(computers: readonly WorkComputer[]) {
  return computers.map(({ name, inReach, takesNewWork, runs }) => {
    const waiting = (runs ?? []).filter((run) => run.state === "waiting");
    const longest = Math.max(0, ...waiting.map((run) => run.ageMs ?? 0));
    return {
      computer: name,
      in_reach: inReach,
      takes_new_work: takesNewWork,
      running: runs ? runs.length - waiting.length : "unknown",
      in_line: runs ? waiting.length : "unknown",
      longest_wait: waiting.length > 0 ? formatDurationShort(longest) : "",
    };
  });
}

function batchRows(repos: StandingRepos) {
  return repos.list().flatMap(({ name, batch }) => {
    if (!batch || (batch.line.length === 0 && !batch.open && batch.formed === undefined)) return [];
    return [
      {
        project: name,
        in_line: batch.line.length,
        newest_batch_formed: batch.formed === undefined ? "" : iso(batch.formed),
        open_batch: batch.open ? batch.open.members.length : 0,
        held_for: batch.open?.hold?.reason ?? "",
        paused: batch.paused !== undefined,
      },
    ];
  });
}

/** Tasks whose newest reading holds checks their CI has not started. */
function queuedChecks(tasks: TaskService, live: readonly TaskRecord[], now: number) {
  const waiting = live.flatMap((record) => {
    const queued = (record.delivery?.checks?.items ?? []).filter(waitsInQueue);
    if (queued.length === 0) return [];
    const since = Math.min(...queued.map((item) => item.queuedAt ?? now));
    return [{ task: keyOrId(record), checks: queued.length, since }];
  });
  waiting.sort((a, b) => a.since - b.since);
  return {
    tasks: waiting.length,
    longest: waiting
      .slice(0, LISTED)
      .map(({ since, ...row }) => ({ ...row, waited: formatDurationShort(now - since) })),
  };
}

/** The operations, a release or a promotion among them, that finished lately. */
function releases(tasks: TaskService, now: number) {
  return tasks.operationsDoneSince(now - RECENT_RELEASE_MS, LISTED).map((task) => ({
    task: keyOrId(task),
    title: servedTaskTitle({ id: task.id, title: task.title }, tasks.graph, "line"),
    done_at: iso(task.closedAt ?? now),
  }));
}

/** The one table of what work can run on now, beside every beat's rows. */
export function canRunNow(
  host: { tasks: TaskService; repos: StandingRepos; capacity: WorkCapacityHost },
  now: number,
) {
  return {
    plans: planRows(host.capacity.plans(), now),
    computers: computerRows(host.capacity.computers()),
    batches: batchRows(host.repos),
    queued_checks: queuedChecks(host.tasks, host.tasks.listLive(), now),
    finished_operations: releases(host.tasks, now),
  };
}
