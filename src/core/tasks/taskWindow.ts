import { type ReviewWindow, reviewWindowWords } from "@shared/reviewWindow";
import { readerResolvedEvent } from "../orchestrator/readerData";
import type { TaskEvent, TaskEventActor } from "../storage/taskEventStore";
import type { TaskRecord } from "../storage/taskRecords";
import {
  addTokens,
  heaviest,
  noTokens,
  type WindowModelTokens,
  type WindowTokens,
  type WindowTotals,
  type WindowUsageRow,
} from "../storage/windowUsage";
import type { TaskService } from "./taskService";

export type { WindowTokens };

/**
 * A review window's read of the task record (docs/axi-commands.md, "Reading
 * a review window"): each task updated inside the window with what happened
 * to it there, and the window's token use from the usage ledger. Decisions
 * and token use count only what is dated inside the window, so a page's
 * rows and the summary add up to the ledger's own rows for that window.
 */

/** What a window row adds to a task's list row. */
export type TaskWindowFields = {
  /** Each card about the task the captain or its author closed inside the window. */
  decisions: {
    event_id: number;
    at: string;
    text: string;
    by: TaskEventActor;
    /** The choice (`action`), how it ended, the answers to the card's questions and what the field sent. */
    data: Record<string, unknown> | null;
  }[];
  /** The automation rule its work came from. */
  rule?: { id: string; name?: string };
  /** Its token use inside the window, by model. */
  usage?: WindowTokens & { models: WindowModelTokens[] };
};

/** The first page's account of the window's token use, over the tasks updated inside it. */
export type TaskWindowSummary = { since: string; until: string; tasks: number } & WindowTotals;

export function windowSummary(
  window: ReviewWindow,
  tasks: number,
  totals: WindowTotals,
): TaskWindowSummary {
  return { ...reviewWindowWords(window), tasks, ...totals };
}

/** The rule a task's work came from, a program part's through its program, in one origin read. */
export function windowRuleOf(tasks: TaskService, taskId: string): TaskWindowFields["rule"] {
  const run = tasks.capture.automationRunKept(taskId)?.run;
  if (!run) return undefined;
  return { id: run.ruleId, ...(run.name ? { name: run.name } : {}) };
}

/**
 * A closed card as every task read serves it: a reader's card words marked
 * as a reader's, and without the card evidence alias a newer event carries
 * (`observation`), which is the unified timeline's, not the reader's.
 */
export function servedDecision(
  record: TaskRecord,
  resolved: TaskEvent,
): Omit<TaskWindowFields["decisions"][number], "at"> {
  const event =
    record.shape?.unsafe_data_reader === true ? readerResolvedEvent(record.id, resolved) : resolved;
  return { event_id: event.id, text: event.text, by: event.actor, data: decisionData(event.data) };
}

function decisionData(data: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!data || !("observation" in data)) return data;
  const { observation: _alias, ...rest } = data;
  return rest;
}

/** The task's decisions dated inside the window, read by its kind and time index. */
export function windowDecisions(
  tasks: TaskService,
  record: TaskRecord,
  window: ReviewWindow,
): TaskWindowFields["decisions"] {
  return tasks
    .eventsOfKindBetween(record.id, "card_resolved", window.since, window.until)
    .map((event) => ({ ...servedDecision(record, event), at: new Date(event.at).toISOString() }));
}

/** Each task's token use by model, from its ledger rows inside the window. */
export function windowUsageByTask(
  rows: readonly WindowUsageRow[],
): Map<string, NonNullable<TaskWindowFields["usage"]>> {
  const out = new Map<string, NonNullable<TaskWindowFields["usage"]>>();
  for (const row of rows) {
    let task = out.get(row.taskId);
    if (!task) {
      task = { ...noTokens(), models: [] };
      out.set(row.taskId, task);
    }
    addTokens(task, row);
    const model: WindowModelTokens = { provider: row.provider, model: row.model, ...noTokens() };
    addTokens(model, row);
    task.models.push(model);
  }
  for (const task of out.values()) task.models = heaviest(task.models);
  return out;
}
