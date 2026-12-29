import { AUTOMATION_UNREADABLE, type AutomationRule } from "@shared/automation";
import type { CoreInvokeChannel, InvokeRequest, InvokeResponse } from "@shared/ipc";
import {
  automationApplyOf,
  automationFilesOf,
  automationNotesOf,
  automationRuleOf,
  automationRulesOf,
} from "../automationViews";
import type { CoreServices } from "../coreServices";
import {
  ANSWER_CHANGED,
  isGoneItem,
  NO_ANSWER_CURSOR,
  WATCH_PREVIEW_LINES,
} from "../integrations/answerWatch";
import { automationHistoryOf } from "./automationHistory";

type AutomationHandlers = {
  [C in Extract<CoreInvokeChannel, `inf:automation:${string}`>]: (
    ...args: InvokeRequest<C>
  ) => Promise<InvokeResponse<C>> | InvokeResponse<C>;
};

/**
 * Settings → Automation's channels (docs/automation.md, "One owner"). The
 * core dispatcher validates requests and authority before these calls;
 * `say` takes the Scheduler's words for the trail of a catalog change.
 */
export function automationHandlers(
  services: CoreServices,
  say: (text: string) => void,
): AutomationHandlers {
  /** The automation rules as last read: what an unreadable list answers with (docs/automation.md). */
  let lastRules: AutomationRule[] = [];
  return {
    "inf:automation:list": () => {
      try {
        lastRules = automationRulesOf(services);
        return { state: "ready" as const, rules: lastRules, ...automationFilesOf(services) };
      } catch {
        // Unreadable is never empty: the rules last read stay, marked so.
        return { state: "unavailable" as const, reason: AUTOMATION_UNREADABLE, rules: lastRules };
      }
    },
    "inf:automation:history": (id) => automationHistoryOf(services, id),
    "inf:automation:apply": (id, commit) => automationApplyOf(services, id, commit),
    "inf:automation:preview": (spec, options) => ({
      dates: services.scheduler.preview(spec, options),
    }),
    // The captain's Preview of a watch (docs/automation.md, "Watches"): its
    // read made once, as a look from an answer with no lines, so the same
    // Use on, paused and Off checks hold. Unfenced: its lines reach no model.
    "inf:automation:watch-preview": async (spec, options) => {
      // i18n-exempt: a refusal Settings never sends, since it offers this only on a watch
      if (spec.kind !== "event" || spec.event !== ANSWER_CHANGED) throw new Error("Not a watch.");
      const found = services.integrations.listenable(spec.integration, spec.event);
      // i18n-exempt: the integration's own refusal words, in English as every look's are
      if (!found) throw new Error(`${spec.integration} tells nothing called "${spec.event}".`);
      const look = await services.integrations.look(
        found.integration,
        spec.event,
        NO_ANSWER_CURSOR,
        spec.filter,
        found.connection,
        { kind: "firstmate" },
        options?.projectId ?? null,
        undefined,
        true,
      );
      const lines = look.items.filter((item) => !isGoneItem(item.id)).map((item) => item.summary);
      return { lines: lines.slice(0, WATCH_PREVIEW_LINES), total: lines.length };
    },
    // A new rule is a draft until the review's Turn on (`enable`).
    // A linked rule taking its place in an event again answers once its
    // first look did, as it stands then (docs/automation.md, "A rule that
    // ends a hold"); every other save answers at once.
    "inf:automation:save": async (rule) => {
      const record = rule.id
        ? services.scheduler.update(
            rule.id,
            {
              name: rule.name,
              spec: rule.spec,
              prompt: rule.prompt,
              projectId: rule.projectId ?? null,
              ...(rule.reconnect === true ? { reconnect: true } : {}),
              ...(rule.standingStarts ? { standingStarts: rule.standingStarts } : {}),
            },
            { enable: rule.enable === true, say },
          )
        : services.scheduler.create(rule.spec, rule.prompt, true, rule.name, rule.projectId, {
            draft: rule.enable !== true,
            by: "captain",
            ...(rule.standingStarts ? { standingStarts: rule.standingStarts } : {}),
            say,
          });
      return automationRuleOf(services, await services.scheduler.armed(record));
    },
    "inf:automation:state": async (id, change) =>
      automationRuleOf(
        services,
        change === "pause"
          ? services.scheduler.pause(id, { say })
          : await services.scheduler.armed(services.scheduler.resume(id, { say })),
      ),
    "inf:automation:notes": (id, versions) =>
      (versions === "all"
        ? services.scheduler.notesHistory(id)
        : [services.scheduler.notes(id)].filter((notes) => notes !== undefined)
      ).map((notes) => automationNotesOf(services, notes)),
    // The captain's own edit or clear; a notes save makes no new revision.
    "inf:automation:notes-save": (id, text) => {
      const saved = services.scheduler.saveNotes(id, text, { by: "captain" }, { say });
      return saved ? automationNotesOf(services, saved) : null;
    },
    "inf:automation:pause-all": () => ({ paused: services.scheduler.pauseAll({ say }) }),
    "inf:automation:delete": (id) => {
      services.scheduler.cancel(id, { say });
      return { id };
    },
    "inf:automation:kept": () => services.keptRunning.list(),
    "inf:automation:kept-check": (id) => services.keptRunning.check(id),
    "inf:automation:kept-remove": (id) => services.keptRunning.remove(id, { say }),
    // Its own feed line: after Forget it is the one place still naming a job that may run.
    "inf:automation:kept-forget": (id) =>
      services.keptRunning.forget(id, {
        say: (text) => services.broadcastEvent({ type: "personalized", actor: "captain", text }),
      }),
  };
}
