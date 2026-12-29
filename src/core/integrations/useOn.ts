import { savedUseOn, usedOn } from "@shared/accountUseOn";
import type { IntegrationKind, IntegrationView } from "@shared/integrations";
import { integrationTakesUseOn } from "@shared/integrations";
import type { IntegrationAnswer, IntegrationCaller } from "./binding";
import type { IntegrationRow as Row } from "./connectionNames";
import { type IntegrationListen, IntegrationRefusal } from "./serviceTypes";
import type { IntegrationSettingsStore, SavedUseOn } from "./store";

/**
 * Use on for a connection (docs/integrations.md, "Use on"; INF-14501's
 * approved plan, part 4): the projects whose work may reach it, kept by
 * connection id in `use-on.json`, as its pause and action switches are, so a
 * new command or sign-in on the same row keeps its limit. Absent is All projects, as on every
 * connection saved before the setting; a list is Selected projects. The one
 * rule is `usedOn` (`src/shared/accountUseOn.ts`), the same one AI accounts
 * follow.
 */

/**
 * Who a caller is for Use on: a task's project, null for work tied to no
 * project (the first mate's own seat, a task with no row), and `panel` for a
 * panel, which reaches only what the captain allowed on its own card
 * (docs/personal-panels.md) and keeps that Allow.
 */
export type UseOnCaller = string | null | "panel";

/**
 * The connection's Use on as it holds now: `unread` while `use-on.json`
 * cannot be read, which serves no work at all, since a limit it held could
 * be any.
 */
export type ConnectionUseOn = readonly string[] | undefined | "unread";

/** Whether work from `caller` may reach a connection of `kind` whose Use on is `useOn`. */
export function servedUnderUseOn(
  kind: IntegrationKind,
  useOn: ConnectionUseOn,
  caller: UseOnCaller,
): boolean {
  // A code host's connection is where its projects live: Use on never cuts a project off from it.
  if (!integrationTakesUseOn(kind)) return true;
  if (caller === "panel") return true;
  if (useOn === "unread") return false;
  return usedOn(useOn, caller);
}

/** The caller's project, read once per check (`IntegrationsServiceOptions.projectOf`). */
export function callerForUseOn(
  caller: IntegrationCaller,
  projectOf: ((taskId: string) => string | null) | undefined,
): UseOnCaller {
  if (caller.kind === "panel") return "panel";
  if (caller.kind === "firstmate") return null;
  return projectOf?.(caller.taskId) ?? null;
}

/**
 * The refusal a call outside the connection's Use on gets, naming the
 * setting and where the captain changes it, before any rule or yes is read.
 */
export function refusalUnderUseOn(
  name: string,
  caller: UseOnCaller,
  unread: boolean,
): IntegrationAnswer {
  return {
    // i18n-exempt: words served to the first mate and the crew, which stay English
    text: unread
      ? `Not run: the app could not read which projects may use ${name}, so it serves no work until the captain sets its Use on again in Settings → Integrations.`
      : caller === null
        ? `Not run: ${name}'s Use on lists only some projects, and work tied to no project, such as the first mate's own chat or a task with no project, reaches only connections on All projects. The captain changes Use on in Settings → Integrations.`
        : `Not run: ${name}'s Use on leaves out this task's project, so no rule or approval lets this task reach it. The captain changes Use on in Settings → Integrations.`,
    refused: "refused",
  };
}

/**
 * The roster's words on a connection limited by Use on, which the first
 * mate and a crewmate in a listed project both read: said once in the first
 * mate's roster line, and on each limited row's entry.
 */
export const USE_ON_ROSTER_WORDS =
  // i18n-exempt: words served to the first mate and the crew, which stay English
  "A connection limited by Use on lists only some projects: work in one of them reaches it, and other work, the first mate's own chat and a rule with no project included, is refused.";

/**
 * Use on as the integrations service reads and saves it, one connection at a
 * time; `IntegrationsService` is still the file's one writer, through here.
 */
export class ConnectionUseOnGate {
  constructor(
    private readonly options: {
      store: IntegrationSettingsStore;
      projectOf?: (taskId: string) => string | null;
      rowName: (row: Row) => string;
      rows: () => Row[];
    },
  ) {}

  /** The connection's Use on as saved now (`IntegrationSettingsStore.readUseOn`). */
  of(row: Row): ConnectionUseOn {
    const all = this.options.store.readUseOn();
    return all === undefined ? "unread" : all[row.connection.id];
  }

  /**
   * Why this caller's work may not reach the connection, read fresh at each
   * step; undefined when it may. `project` stands in for the caller's own
   * when a rule's project speaks for the first mate.
   */
  refused(
    caller: IntegrationCaller,
    row: Row,
    project?: string | null,
  ): IntegrationAnswer | undefined {
    const who = project !== undefined ? project : callerForUseOn(caller, this.options.projectOf);
    const useOn = this.of(row);
    if (servedUnderUseOn(row.binding.kind, useOn, who)) return undefined;
    return refusalUnderUseOn(this.options.rowName(row), who, useOn === "unread");
  }

  /** What a row's view carries of its Use on. */
  view(row: Row): Pick<IntegrationView, "takesUseOn" | "useOn" | "useOnUnread"> {
    if (!integrationTakesUseOn(row.binding.kind)) return {};
    const useOn = this.of(row);
    if (useOn === "unread") return { takesUseOn: true, useOnUnread: true };
    return useOn ? { takesUseOn: true, useOn: [...useOn] } : { takesUseOn: true };
  }

  /** A connection's Use on as a rule's save and look read it; nothing while every project may use it. */
  listen(row: Row): Pick<IntegrationListen, "useOn"> {
    const useOn = this.of(row);
    return useOn === undefined || !integrationTakesUseOn(row.binding.kind) ? {} : { useOn };
  }

  /**
   * Save a connection's Use on: null is All projects. A code host's
   * connection and the inbox take none. While the saved record cannot be read, saving
   * starts it again with every other connection that takes Use on marked
   * `unread`, so each stays refused until it is saved too.
   */
  save(row: Row, projects: readonly string[] | null): void {
    if (!integrationTakesUseOn(row.binding.kind))
      throw new IntegrationRefusal(
        // i18n-exempt: a refusal the first mate reads, which stays English
        row.binding.kind === "inbox"
          ? `${this.options.rowName(row)} takes no Use on: its rule belongs to no project, so a limit would stop it.`
          : `${this.options.rowName(row)} is where projects live, so every project on it keeps reaching it; it takes no Use on.`,
      );
    const all: Record<string, SavedUseOn> =
      this.options.store.readUseOn() ??
      Object.fromEntries(
        this.options
          .rows()
          .filter((other) => integrationTakesUseOn(other.binding.kind))
          .map((other) => [other.connection.id, "unread" as const]),
      );
    const saved = savedUseOn(projects);
    if (saved) all[row.connection.id] = saved;
    else delete all[row.connection.id];
    this.options.store.writeUseOn(all);
  }

  /** A removed connection's Use on goes with it; one added later is on All projects until set. */
  forget(id: string): void {
    const useOn = this.options.store.readUseOn();
    if (!useOn?.[id]) return;
    delete useOn[id];
    this.options.store.writeUseOn(useOn);
  }
}
