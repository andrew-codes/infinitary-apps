import { automationEventFilterSchema } from "@shared/automation";
import { Type } from "typebox";
import { seatTool } from "../axi/appToolWords";
import { localTimeZone } from "../orchestrator/calendar";
import { scheduleText } from "../orchestrator/scheduler";
import { SCHEDULE_SOONER } from "../prompts/scheduleWords";
import { boundTool, parseWithZodRefusal, stringEnum } from "../session/tools";
import {
  MIN_INTERVAL_MINUTES,
  type ScheduleRecord,
  type ScheduleSpec,
} from "../storage/scheduleStore";

/**
 * The Firstmate agent's scheduling tools (R3). The agent may create
 * schedules from a user ask or on its own judgment (captain decision Q4);
 * the guardrails are structural - a frequency floor, one feed line per
 * creation and cancellation, the active list riding the context block so
 * it never double-schedules, and a recurring schedule nobody directed
 * saved as a draft for the captain to turn on (docs/automation.md).
 */

export type ScheduleDelegate = {
  /**
   * `project` is a project key (backlog, or tasks with projects); unknown is refused.
   * A draft waits for the captain to turn it on, and so does a recurring
   * schedule made outside a captain's turn. `runbook` ties the rule to an on
   * runbook, by id or name, which removes it when it stops serving.
   */
  create(
    spec: ScheduleSpec,
    prompt: string,
    extra: { name?: string; project?: string; draft?: boolean; runbook?: string },
  ): ScheduleRecord;
  /** Settings → Automation's Delete, by the catalog's automation-delete. */
  cancel(id: string): Promise<boolean>;
};

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

export function createScheduleTools(delegate: ScheduleDelegate) {
  const schedule = boundTool({
    name: "schedule_prompt",
    label: "Schedule prompt",
    // When a clock is the wrong rule, what each way of timing takes, and what a run does, are the
    // schedules guide's.
    description: "Schedule [fm-op]: exactly one of every_minutes, daily_at, at_time or on_event.",
    parameters: Type.Object({
      prompt: Type.String(),
      every_minutes: Type.Optional(Type.Number()),
      daily_at: Type.Optional(Type.String()),
      days: Type.Optional(Type.Array(stringEnum(WEEKDAYS))),
      time_zone: Type.Optional(Type.String()),
      at_time: Type.Optional(Type.String()),
      on_event: Type.Optional(Type.String()),
      // Like result_schema: a bare object is supported by both tool runtimes;
      // the binding declares its fields on discovery, not in standing context.
      event_filter: Type.Optional(Type.Unsafe<Record<string, string>>({ type: "object" })),
      event_waits_for: Type.Optional(
        Type.String({
          description: "With on_event: the rule's Only if, in plain words.",
        }),
      ),
      name: Type.Optional(Type.String()),
      project: Type.Optional(Type.String({ description: "Project key" })),
      draft: Type.Optional(Type.Boolean()),
      runbook: Type.Optional(
        Type.String({ description: "Id of the on runbook whose guide asked for this rule." }),
      ),
    }),
    run: async (params) => {
      const spec = specFrom(params);
      const record = delegate.create(spec, params.prompt, {
        ...(params.name ? { name: params.name } : {}),
        ...(params.project ? { project: params.project } : {}),
        ...(params.draft ? { draft: true } : {}),
        ...(params.runbook ? { runbook: params.runbook } : {}),
      });
      return {
        text:
          record.state === "draft"
            ? `Saved ${record.id} as a draft - ${scheduleText(record.spec)}. It runs only once turned on, which needs the captain: in Settings → Automation, or ${seatTool("app_change")} automation-edit enable when asked. Cancel with ${seatTool("cancel_schedule")}.`
            : `Scheduled ${record.id} - ${scheduleText(record.spec)}. Cancel with ${seatTool("cancel_schedule")}.`,
      };
    },
  });

  const cancel = boundTool({
    name: "cancel_schedule",
    label: "Cancel schedule",
    description: "Cancel a schedule by id (listed in context).",
    parameters: Type.Object({
      schedule_id: Type.String(),
    }),
    run: async (params) => {
      const cancelled = await delegate.cancel(params.schedule_id);
      return {
        text: cancelled
          ? `Cancelled schedule ${params.schedule_id}.`
          : `No schedule "${params.schedule_id}" exists; it may already be done or cancelled.`,
      };
    },
  });

  return [schedule, cancel];
}

function specFrom(params: {
  every_minutes?: number;
  daily_at?: string;
  days?: readonly (typeof WEEKDAYS)[number][];
  time_zone?: string;
  at_time?: string;
  on_event?: string;
  event_filter?: Record<string, string>;
  event_waits_for?: string;
}): ScheduleSpec {
  const set = [params.every_minutes, params.daily_at, params.at_time, params.on_event].filter(
    (value) => value !== undefined,
  );
  if (set.length !== 1) {
    throw new Error("Pass exactly one of every_minutes, daily_at, at_time, on_event.");
  }
  if (params.every_minutes !== undefined && params.every_minutes < MIN_INTERVAL_MINUTES) {
    throw new Error(
      `every_minutes is at least ${MIN_INTERVAL_MINUTES}: each run is a turn of yours even when nothing changed. ${SCHEDULE_SOONER} Keep a clock for a job that needs judgment each run.`,
    );
  }
  if ((params.days !== undefined || params.time_zone !== undefined) && !params.daily_at) {
    throw new Error("days and time_zone go with daily_at.");
  }
  if (params.event_filter && !params.on_event) throw new Error("event_filter goes with on_event.");
  if (params.event_waits_for !== undefined && !params.on_event)
    throw new Error("event_waits_for goes with on_event.");
  if (params.on_event !== undefined) {
    const at = params.on_event.lastIndexOf("/");
    const integration = params.on_event.slice(0, at).trim();
    const event = params.on_event.slice(at + 1).trim();
    if (at < 0 || !integration || !event) {
      throw new Error(
        `on_event "${params.on_event}" is not integration/event, such as google/message_received.`,
      );
    }
    return {
      kind: "event",
      integration,
      event,
      ...(params.event_filter
        ? {
            filter: parseWithZodRefusal(automationEventFilterSchema, params.event_filter, {
              prefix: "event_filter",
            }),
          }
        : {}),
      ...(params.event_waits_for?.trim() ? { waitsFor: params.event_waits_for.trim() } : {}),
    };
  }
  if (params.every_minutes !== undefined) {
    return { kind: "every", minutes: Math.round(params.every_minutes) };
  }
  if (params.daily_at !== undefined) {
    const [first, ...rest] = params.daily_at.split(",").map((clock) => {
      const match = /^(\d{1,2}):(\d{2})$/.exec(clock.trim());
      if (!match) throw new Error(`daily_at "${clock.trim()}" is not HH:MM.`);
      return {
        hour: Number.parseInt(match[1] as string, 10),
        minute: Number.parseInt(match[2] as string, 10),
      };
    });
    const { hour, minute } = first as { hour: number; minute: number };
    const alsoAt = rest.length ? { alsoAt: rest } : {};
    const timeZone = params.time_zone?.trim() || localTimeZone();
    if (params.days !== undefined) {
      const days = params.days.map((day) => WEEKDAYS.indexOf(day));
      if (days.length === 0 || days.some((day) => day < 0)) {
        throw new Error(`days must name weekdays as ${WEEKDAYS.join(", ")}.`);
      }
      return { kind: "weekly", days, hour, minute, ...alsoAt, timeZone };
    }
    return { kind: "daily", hour, minute, ...alsoAt, timeZone };
  }
  const at = Date.parse(params.at_time ?? "");
  if (Number.isNaN(at)) {
    throw new Error(`at_time "${params.at_time}" is not a valid ISO 8601 date-time.`);
  }
  return { kind: "once", at };
}
