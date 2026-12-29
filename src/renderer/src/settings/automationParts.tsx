import { automationEventWords } from "@shared/automationWords";
import * as m from "@shared/i18n/messages.generated";
import type { IntegrationEventView, IntegrationsView } from "@shared/integrations";
import type React from "react";
import { useEffect, useState } from "react";
import { useShellStore } from "../app/store";
import { isView, waitsForUpdate } from "../devices/viewWords";
import { ANSWER_CHANGED, type ReviewFact } from "./automationWords";

/**
 * What the parts of an automation's page in Settings → Automation share
 * (docs/automation.md, "The automation's page"): their field styles, the
 * events a rule may listen for, and the prompt and facts as the first mate
 * gets them.
 */

export const LABEL_STYLE = {
  fontSize: "var(--text-sm)",
  color: "var(--fg-2)",
  fontWeight: 500,
} as const;
export const FIELD_STYLE = { display: "flex", flexDirection: "column", gap: 4 } as const;
export const NOTE_STYLE = { fontSize: "var(--text-xs)", color: "var(--fg-3)" } as const;
export const SELECT_STYLE: React.CSSProperties = {
  fontFamily: "var(--font-ui)",
  fontSize: "var(--text-base)",
  color: "var(--fg-1)",
  background: "var(--surface-input)",
  border: "1px solid var(--field-line, var(--line-1))",
  borderRadius: "var(--radius-m)",
  padding: "9px 10px",
  minWidth: 0,
};
export const TEXTAREA_STYLE: React.CSSProperties = {
  fontFamily: "var(--font-ui)",
  fontSize: "var(--text-base)",
  color: "var(--fg-1)",
  background: "var(--surface-input)",
  border: "1px solid var(--field-line, var(--line-1))",
  borderRadius: "var(--radius-m)",
  padding: "9px 14px",
  resize: "vertical",
};

/**
 * The computer Firstmate lives on, by its name, when this one controls it:
 * the automations run there (docs/view.md). Null on that computer itself.
 */
export function useWhere(): string | null {
  return useShellStore((s) => (isView(s.thisMac) ? s.thisMac.name : null));
}

/** One event a rule may listen for, as the When choice lists it. */
export type Listenable = {
  /** `integration/event`, as the form keeps it. */
  value: string;
  /** "When an item arrives in Stand-in". */
  when: string;
  /** "An item arrives in Stand-in". */
  label: string;
  every: number;
  filters?: {
    name: string;
    label: string;
    defaultValue?: string;
    /** The only values the field takes, each in the person's words, drawn as a choice. */
    choices?: { value: string; label: string }[];
  }[];
};

/**
 * The events each connected integration can tell (docs/automation.md,
 * "Events"), for the When choice; none where the integrations cannot be read.
 */
export function useListenable(): Listenable[] {
  const [view, setView] = useState<IntegrationsView | null>(null);
  const waits = useShellStore((s) => waitsForUpdate(s.thisMac));
  useEffect(() => {
    let live = true;
    if (!waits)
      window.infinitary.integrations
        .list()
        .then((next) => live && setView(next))
        .catch(() => {});
    const off = window.infinitary.integrations.onChange((next) => setView(next));
    return () => {
      live = false;
      off();
    };
  }, [waits]);
  // The integrations' events, then the app's own, which need nothing connected.
  return listenableOf([...(view?.integrations ?? []), ...(view?.appEvents ?? [])]);
}

/** Each row's events as the When choice lists them, labels in the person's language where the catalog holds them. */
export function listenableOf(
  rows: readonly {
    id: string;
    kind?: string;
    name: string;
    events?: readonly IntegrationEventView[];
  }[],
): Listenable[] {
  return rows.flatMap((integration) => {
    const labels = labelsOf(integration);
    return (integration.events ?? []).map((event) => ({
      value: `${integration.id}/${event.name}`,
      when: automationEventWords(event.label, integration.name),
      label: m.settingsAutomationEventIn({
        event: integrationEventLabel(integration, event),
        integration: integration.name,
      }),
      every: event.every,
      filters: event.filters?.map((field) => {
        const choices = event.name === ANSWER_CHANGED ? WATCH_CHOICES[field.name]?.() : undefined;
        return {
          ...field,
          label:
            FILTER_LABELS[`${labels}/${event.name}/${field.name}`]?.() ??
            (event.name === ANSWER_CHANGED ? WATCH_FILTER_LABELS[field.name]?.() : undefined) ??
            field.label,
          ...(choices ? { choices } : {}),
        };
      }),
    }));
  });
}

/**
 * Where a row's event and filter labels are kept in the catalog: a GitHub
 * Enterprise row tells GitHub's events under its own id, and every MCP
 * server row, Slack's among them, and each Discord bot after the first
 * has an id of its own, so those kinds' events are kept under the kind.
 */
function labelsOf(integration: { id: string; kind?: string }): string {
  if (integration.kind === "github-enterprise") return "github";
  if (integration.kind === "mcp" || integration.kind === "discord") return integration.kind;
  return integration.id;
}

/** An integration's event in the person's language, where the catalog holds it. */
export function integrationEventLabel(
  integration: { id: string; kind?: string },
  event: { name: string; label: string },
): string {
  return (
    APP_EVENT_LABELS[`${labelsOf(integration)}/${event.name}`]?.() ??
    (event.name === ANSWER_CHANGED ? m.settingsAutomationEventAnswerChanged() : undefined) ??
    event.label
  );
}

/** A watch's filter labels, by field: a forge's path and fields, another kind's read and input. */
const WATCH_FILTER_LABELS: Record<string, (() => string) | undefined> = {
  path: m.settingsAutomationFilterWatchPath,
  fields: m.settingsAutomationFilterWatchFields,
  read: m.settingsAutomationFilterWatchRead,
  input: m.settingsAutomationFilterWatchInput,
  tell: m.settingsAutomationFilterWatchTell,
  burst: m.settingsAutomationFilterWatchBurst,
};

/** The values a watch's tell and burst take, in the order the core declares them (`answerWatch.ts`). */
const WATCH_CHOICES: Record<string, (() => { value: string; label: string }[]) | undefined> = {
  tell: () => [
    { value: "any", label: m.settingsAutomationWatchTellAny() },
    { value: "new", label: m.settingsAutomationWatchTellNew() },
  ],
  burst: () => [
    { value: "wait-15", label: m.settingsAutomationWatchBurstWait() },
    { value: "every", label: m.settingsAutomationWatchBurstEvery() },
  ],
};

/**
 * The app's own events, and an integration's where the catalog holds them,
 * in the person's language; the core keeps each label in English for the
 * agents (src/core/integrations/appEvents.ts).
 */
const APP_EVENT_LABELS: Record<string, (() => string) | undefined> = {
  "tasks/task_closed": m.settingsAutomationEventTaskClosed,
  "github/release_published": m.settingsAutomationEventReleasePublished,
  "github/workflow_run_failed": m.settingsAutomationEventWorkflowRunFailed,
  "github/workflow_run_finished": m.settingsAutomationEventWorkflowRunFinished,
  "github/workflow_run_succeeded": m.settingsAutomationEventWorkflowRunSucceeded,
  "tasks/task_tagged": m.settingsAutomationEventTaskTagged,
  "mcp/thread_replied": m.settingsAutomationEventSlackThreadReplied,
  "mcp/message_posted": m.settingsAutomationEventSlackMessagePosted,
  "mcp/mentioned": m.settingsAutomationEventSlackMentioned,
  "discord/message_posted": m.settingsAutomationEventDiscordMessagePosted,
  "discord/thread_opened": m.settingsAutomationEventDiscordThreadOpened,
  "discord/mentioned": m.settingsAutomationEventDiscordMentioned,
  "discord/direct_message": m.settingsAutomationEventDiscordDirectMessage,
};

/**
 * An integration's filter fields in the person's language, where the catalog
 * holds them; the core keeps each label in English for the agents.
 */
const FILTER_LABELS: Record<string, (() => string) | undefined> = {
  "google/message_received/search": m.settingsAutomationFilterGmailSearch,
  "github/release_published/repository": m.settingsAutomationFilterRepository,
  "github/release_published/at_least": m.settingsAutomationFilterReleaseAtLeast,
  "github/workflow_run_failed/repository": m.settingsAutomationFilterRepository,
  "github/workflow_run_failed/workflow": m.settingsAutomationFilterRunWorkflow,
  "github/workflow_run_failed/branch": m.settingsAutomationFilterRunBranch,
  "github/workflow_run_finished/repository": m.settingsAutomationFilterRepository,
  "github/workflow_run_finished/workflow": m.settingsAutomationFilterRunWorkflow,
  "github/workflow_run_finished/branch": m.settingsAutomationFilterRunBranch,
  "github/workflow_run_succeeded/repository": m.settingsAutomationFilterRepository,
  "github/workflow_run_succeeded/workflow": m.settingsAutomationFilterRunWorkflow,
  "github/workflow_run_succeeded/branch": m.settingsAutomationFilterRunBranch,
  "tasks/task_tagged/tasks": m.settingsAutomationFilterTaggedTasks,
  "tasks/task_tagged/tag": m.settingsAutomationFilterTaggedTag,
  "mcp/thread_replied/thread": m.settingsAutomationFilterSlackThread,
  "mcp/message_posted/channel": m.settingsAutomationFilterSlackChannel,
  "mcp/mentioned/channel": m.settingsAutomationFilterSlackMentionChannel,
  "mcp/thread_replied/from": m.settingsAutomationFilterSlackFrom,
  "mcp/message_posted/from": m.settingsAutomationFilterSlackFrom,
  // Only an X row's mention event takes from; Slack's takes channel.
  "mcp/mentioned/from": m.settingsAutomationFilterXFrom,
  "discord/message_posted/channel": m.settingsAutomationFilterDiscordChannel,
  "discord/message_posted/from": m.settingsAutomationFilterDiscordFrom,
  "discord/thread_opened/channel": m.settingsAutomationFilterDiscordThreadChannel,
  "discord/mentioned/server": m.settingsAutomationFilterDiscordServer,
};

/** The prompt exactly as Firstmate gets it. */
export function PromptBox({ prompt, preview = false }: { prompt: string; preview?: boolean }) {
  return (
    <div
      {...(preview ? { "data-automation-preview-prompt": "" } : {})}
      style={{
        color: "var(--fg-2)",
        whiteSpace: "pre-wrap",
        padding: "8px 10px",
        background: "var(--bg-2)",
        border: "1px solid var(--line-1)",
        borderRadius: "var(--radius-s)",
      }}
    >
      {prompt}
    </div>
  );
}

/**
 * What a rule will do, as Preview and the Turn on step both show it: one
 * term a row, a list value one entry a line, the prompt in its box.
 */
export function Facts({ facts, preview = false }: { facts: ReviewFact[]; preview?: boolean }) {
  return (
    <dl
      style={{
        display: "grid",
        gridTemplateColumns: "140px minmax(0, 1fr)",
        gap: "var(--space-2) var(--space-3)",
        margin: 0,
        fontSize: "var(--text-sm)",
      }}
    >
      {facts.map((fact) => (
        <div key={fact.term} style={{ display: "contents" }}>
          <dt style={{ color: "var(--fg-3)" }}>{fact.term}</dt>
          <dd style={{ margin: 0, color: "var(--fg-1)", minWidth: 0 }}>
            {fact.prompt ? (
              <PromptBox prompt={fact.value} preview={preview} />
            ) : fact.lines ? (
              fact.lines.map((line) => <div key={line}>{line}</div>)
            ) : (
              fact.value
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function messageOf(caught: unknown): string {
  const text = caught instanceof Error ? caught.message : String(caught);
  return text.replace(/^Error invoking remote method '[^']*': (Error: )?/, "");
}
