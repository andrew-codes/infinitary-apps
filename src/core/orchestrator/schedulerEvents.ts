import type { AutomationEventItem } from "@shared/automation";
import type { HostReading } from "../integrations/answerWatch";
import type { ListenedWatch } from "./watchRules";

/**
 * The integrations as the Scheduler's event rules reach them
 * (docs/automation.md, "Events"), re-exported from `scheduler.ts`.
 */

/** An event a rule listens for, as the integrations find it by id or name. */
export type ListenedEvent = {
  /** The integration's id, which the rule keeps. */
  integration: string;
  /** Which connection the id stands for now, which the rule keeps beside it. */
  connection: string;
  /** Its name as the person reads it. */
  name: string;
  event: string;
  label: string;
  /** How often to look, in ticks. */
  every: number;
  /** The turned-on rules on this event that look share `every`: n of them each look every `every` times n ticks. */
  shared?: boolean;
  /** A `required` one must be named, since the integration cannot look without it. */
  filters?: readonly { name: string; label: string; defaultValue?: string; required?: true }[];
  /** The integration says when something arrives, so a rule finds its place as soon as it listens. */
  atOnce?: boolean;
  /** The event happens once for a rule: a rule that delivered it completes and looks no more. */
  once?: true;
  /** The person paused the integration: it answers no look, and its rules wait without looking. */
  paused?: boolean;
  /** Why a filter's value could never match, refused when the rule is saved; undefined when it can. */
  checkFilter?: (filter: Record<string, string> | undefined) => string | undefined;
  /**
   * The connection's Use on, which the rule's project must be on
   * (docs/integrations.md, "Use on"): absent while every project may use
   * it, `unread` while the app cannot read it.
   */
  useOn?: readonly string[] | "unread";
  /** The event watches a read's answer: the sign-in it reads through and the read's rule (`watchRules.ts`). */
  watch?: ListenedWatch;
};

/** One look's answer: where to look from next and what arrived. */
export type EventLook = {
  cursor: string;
  items: AutomationEventItem[];
  resynced?: boolean;
  /** What a watch's host said of its limits beside the answer. */
  reading?: HostReading;
};

export type EventFinder = Pick<SchedulerEvents, "find">;

/** One reading of what is connected that finds and looks as the integrations do. */
export type EventReading = Pick<SchedulerEvents, "find" | "look">;

/**
 * The integrations as an event rule reaches them (docs/automation.md,
 * "Events"): find the event a rule names, and look at it from a cursor.
 */
export type SchedulerEvents = {
  find(integration: string, event: string): ListenedEvent | undefined;
  /**
   * Why a name reaches no connection, when that is why `find` found
   * nothing: the integrations' own refusal, which lists what passes, such
   * as each connection of a service with several (docs/integrations.md,
   * "Several accounts"). Undefined when the name reaches one.
   */
  refused?(integration: string): string | undefined;
  /**
   * One reading of what is connected that finds and looks as `find` and
   * `look` do, for a caller asking about many rules at once (the Automation
   * list, the tick); without it, each lookup and each look reads again.
   */
  snapshot?(): EventReading;
  /**
   * Look from a cursor, only while the id stands for `connection`; throws
   * when it cannot look now (paused, gone, replaced), and the rule waits.
   * `task` names the task a hold's rule hands what arrived to, which then
   * holds the outside words (docs/automation.md, "A rule that ends a hold");
   * absent, they reach the first mate.
   */
  look(
    integration: string,
    event: string,
    cursor: string | null,
    filter: Record<string, string> | undefined,
    connection: string,
    task?: string,
    /** The rule's project, which the connection's Use on must list; a hold's rule reads its task's. */
    project?: string | null,
  ): Promise<EventLook>;
};
