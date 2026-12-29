import { automationEventWords } from "@shared/automationWords";
import { HEARTBEAT_RULE_ID } from "@shared/heartbeat";
import { rulePaths } from "@shared/projectFiles";
import type { CoreServices } from "./coreServices";
import type { EventFinder, Scheduler } from "./orchestrator/scheduler";
import type { RuleNotesVersion, ScheduleRecord } from "./storage/scheduleStore";

/**
 * A saved rule and its notes as Settings → Automation and the Automation
 * panel read them (`automation.list`, `automation.notes`; src/shared/automation.ts).
 */

/** A version of a rule's notes as Automation shows it, naming its task as it is now. */
export function automationNotesOf(services: CoreServices, notes: RuleNotesVersion) {
  const task = notes.taskId ? services.tasks.get(notes.taskId) : undefined;
  return {
    version: notes.version,
    text: notes.text,
    at: notes.at,
    revision: notes.revision,
    by: notes.by,
    ...(task ? { task: { id: task.id, key: task.key, title: task.title } } : {}),
  };
}

/** What a rule's view reads: the scheduler, and where file rules come from when the home has them. */
type RuleReads = Pick<CoreServices, "scheduler"> &
  Partial<Pick<CoreServices, "projectFiles" | "repos">>;

/**
 * Every saved rule as Automation lists them, the read a connected window
 * repeats every 30 seconds. One reading of what is connected serves every
 * rule, so the read does not grow by a read of every connection per rule.
 */
export function automationRulesOf(services: RuleReads) {
  const events = services.scheduler.eventsNow();
  return services.scheduler.rules().map((record) => automationRuleOf(services, record, events));
}

export function automationRuleOf(
  services: RuleReads,
  record: ScheduleRecord,
  events: EventFinder | undefined = services.scheduler.eventsNow(),
) {
  const scheduler = services.scheduler;
  const listened = scheduler.listening(record, events);
  const stopped = scheduler.stopReason(record, events);
  const failing = scheduler.lookingFails(record);
  return {
    id: record.id,
    ...(record.name ? { name: record.name } : {}),
    state: record.state,
    spec: record.spec,
    prompt: record.prompt,
    ...(record.projectId ? { projectId: record.projectId } : {}),
    ...(record.standingStarts ? { standingStarts: record.standingStarts } : {}),
    revision: record.revision,
    // An event rule has no next time: it runs when its event arrives.
    nextFire: record.state === "enabled" && record.spec.kind !== "event" ? record.nextFire : null,
    lastFired: scheduler.lastFiredAt(record.id) ?? null,
    captainRequested: record.captainRequested === true,
    ...(listened ? { when: automationEventWords(listened.label, listened.name) } : {}),
    ...(stopped ? { stopped: stopped.words, stoppedBy: stopped.by } : {}),
    ...(failing ? { failing } : {}),
    ...runbookOf(scheduler, record),
    ...fileSourceOf(services, record),
  };
}

/** The runbook a rule comes with, and the older field the Heartbeat runbook's rule keeps. */
function runbookOf(
  scheduler: Pick<Scheduler, "runbookName" | "runbookIsBuiltin">,
  record: ScheduleRecord,
) {
  const runbook = record.runbook;
  if (!runbook) return {};
  const brought = runbook.key !== undefined;
  return {
    ...(brought && record.id === HEARTBEAT_RULE_ID ? { brought: "heartbeat" as const } : {}),
    runbook: {
      id: runbook.id,
      name: scheduler.runbookName(record) ?? runbook.id,
      brought,
      ...(scheduler.runbookIsBuiltin(record) ? { builtin: true } : {}),
    },
  };
}

/** Where a file rule comes from, and the change to its file that waits for Apply. */
function fileSourceOf(services: RuleReads, record: ScheduleRecord) {
  const source = record.source;
  if (!source) return {};
  const [json, md] = rulePaths(source.key);
  const waiting = services.projectFiles?.pending(record);
  const repository = services.repos?.get(source.repoId)?.name ?? source.repoId;
  return {
    source: { repoId: source.repoId, repository, json, md, commit: source.commit },
    ...(waiting
      ? {
          pending:
            "removed" in waiting
              ? { commit: waiting.commit, removed: true as const }
              : {
                  commit: waiting.commit,
                  name: waiting.rule.name,
                  spec: waiting.rule.spec,
                  prompt: waiting.rule.prompt,
                },
        }
      : {}),
  };
}

/** Faults in project files, by repository, for the automation list; nothing when none. */
export function automationFilesOf(services: Pick<CoreServices, "projectFiles">) {
  const files = services.projectFiles.faults();
  return files.length > 0 ? { files } : {};
}

/**
 * The captain's Apply of a file rule's waiting change (`inf:automation:apply`):
 * the rule as it stands after, or none once the change removed it.
 */
export async function automationApplyOf(
  services: RuleReads & Pick<CoreServices, "projectFiles">,
  id: string,
  commit: string,
) {
  const outcome = await services.projectFiles.apply(services.scheduler.rule(id), commit);
  return outcome === "retired" ? null : automationRuleOf(services, services.scheduler.rule(id));
}
