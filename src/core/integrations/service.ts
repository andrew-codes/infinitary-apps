import type { ReviewVerdict } from "@shared/actionGate";
import type { ApprovalMode } from "@shared/approvalMode";
import * as m from "@shared/i18n/messages.generated";
import {
  INTEGRATION_KIND_NAMES,
  INTEGRATION_NOTICES,
  type IntegrationAppChoice,
  type IntegrationApprovalChoice,
  type IntegrationEffect,
  type IntegrationKind,
  type IntegrationPlacesView,
  type IntegrationRule,
  type IntegrationSettingsPatch,
  type IntegrationSignInConsent,
  type IntegrationSignInTarget,
  type IntegrationsView,
  type IntegrationView,
  integrationIdSchema,
  integrationKindSchema,
  integrationNoticeRefusal,
  integrationRenameWords,
  integrationRule,
} from "@shared/integrations";
import { type McpPolicy, NO_MCP_POLICY } from "@shared/mcpPolicy";
import {
  type Fence,
  fenced,
  fencedAnswer,
  fencedListReminder,
  spansLeftOut,
} from "@shared/outsideData";
import type { KeptOutsideData } from "@shared/savedOutsideData";
import type { WriteAskOutcome } from "@shared/writeAsk";
import { zodRefusal } from "@shared/zodRefusal";
import type { LegacyCalls } from "../storage/outsideDataScrub";
import {
  actionSignature,
  IntegrationYeses,
  lastingYes,
  NO_LASTING_YES,
  PLACE_TOO_LONG,
  scopeOf,
  signatureHolds,
  type YesRow,
} from "../yeses/integrationYeses";
import { coverReviewed, MODE_WORDS, modeKeepOf } from "../yeses/outsideYeses";
import { markShared, SEVERAL_WORDS, sharedServiceRefusal } from "./accounts";
import { ANSWER_CHANGED } from "./answerWatch";
import { APP_EVENTS, appEventSource } from "./appEvents";
import { AHEAD_WORDS, type AheadAnswer, askAhead } from "./askAhead";
import type { IntegrationAskSent, IntegrationAskTaken } from "./askStore";
import {
  type IntegrationActionSpec,
  type IntegrationAnswer,
  type IntegrationCaller,
  type IntegrationConfirmed,
  type IntegrationKeyGiven,
  type IntegrationLook,
  IntegrationOutcomeUnknown,
  type PanelCaller,
  PlaceError,
  requiredInputs,
} from "./binding";
import { BrowserSignInWait } from "./browserSignInWait";
import {
  type CallApproval,
  type CallAt,
  type CallOutcome,
  callAudit,
  callOutcome,
  takenApproval,
} from "./callAudit";
import { CallConsent } from "./callConsent";
import { IntegrationConnectionNames, type IntegrationRow as Row } from "./connectionNames";
import {
  actionChanged,
  checkGrant,
  commandRevision,
  reconcileRows,
  replaceCommand,
  sameAction,
  sendingRef,
} from "./connectionRows";
import { answerWithMedia, saveDeliveredFile } from "./deliveredFile";
import { eventShown, eventView } from "./eventViews";
import { DENIED_TOOL_WORDS, heldFacts } from "./heldWords";
import { type AskedCall, confirmAgain, keepAsk, keepConfirm, withRan } from "./keptAsks";
import { KeyHandOver } from "./keyHandOver";
import { KEYS_NOT_READY_WORDS } from "./keysReady";
import { mcpRefusal, mcpToolDenied } from "./mcpLimits";
import { assertNameFree, CONNECTION_REF, unknownName } from "./nameRefusals";
import { keptOutsideKinds, legacyOutsideCalls } from "./outsideDataInventory";
import { answerOtherAccount, keepClientFile, otherAccountOf, signInRow } from "./ownAccounts";
import { PanelGrants } from "./panelGrants";
import { panelReach } from "./panelReach";
import { chooseAsks, placeAsks, placeAsksWords, reasonRefusal } from "./placeAsks";
import { IntegrationPlaceKeeps } from "./placeKeeps";
import { isPanelConnectionId, panelConnectionId } from "./providers/panelOffers";
import { readerIntegrations } from "./readerIntegrations";
import {
  READER_INTEGRATION_ANSWER_MAX,
  READER_INTEGRATION_FENCE,
  READER_REFUSED_KINDS,
  READER_WORDS,
} from "./readerReach";
import { fenceLook, freshFence, keptLabelOf } from "./rowFence";
import { grantRule, pressGroup } from "./rulePresses";
import { writeRules } from "./ruleWrites";
import { type PlacedCall, placedLine, screenCall, stillHeld } from "./screenCall";
import {
  type IntegrationListen,
  IntegrationRefusal,
  type IntegrationsServiceOptions,
  type PanelIntegrationsReach,
  type TaskIntegrations,
} from "./serviceTypes";
import type { IntegrationSettings } from "./store";
import { ConnectionUseOnGate, USE_ON_ROSTER_WORDS } from "./useOn";
import { watchConsent } from "./watchConsent";

/**
 * The integrations' one writer and one door for every caller
 * (docs/integrations.md): Settings -> Integrations and the first mate's
 * `app_change` change it through the action catalog, and the first mate's
 * `integrations` and `use_integration` and a crewmate's
 * `infinitary-integrations-axi` read and call through it. A row is a
 * connection a kind's binding has now; its settings - name, paused, which
 * actions are off - are this service's, in `IntegrationSettingsStore`.
 */

export {
  type IntegrationListen,
  IntegrationRefusal,
  type IntegrationsServiceOptions,
  isIntegrationAnswer,
  type PanelIntegrationsReach,
  type TaskIntegrations,
} from "./serviceTypes";

function yesRow(row: Row): YesRow {
  return { id: row.connection.id, ref: row.ref, actions: row.connection.actions };
}

/** A placed call (`IntegrationsService.insideJob`) with its connection and action as checked again. */
type Placed = PlacedCall & { row: Row; view: IntegrationView; spec: IntegrationActionSpec };

/** What a crewmate hears of an integration ask the captain answered Not now. */
// i18n-exempt: words served to the crew, which stay English
export const NOT_NOW_WHY = "The captain chose Not now. Nothing ran.";

/** One action as a list names it: its rule, and the inputs it requires when it has any. */
function listedAction(spec: IntegrationActionSpec, rule: string): Record<string, unknown> {
  const required = requiredInputs(spec);
  return { name: spec.name, rule, ...(required.length > 0 ? { required } : {}) };
}

export class IntegrationsService {
  private readonly browserSignIn = new BrowserSignInWait(() => this.changed());
  private readonly yeses: IntegrationYeses;
  private readonly names: IntegrationConnectionNames;
  /** Use on (docs/integrations.md, "Use on"), read before any rule or yes. */
  private readonly useOn: ConnectionUseOnGate;
  private readonly keeps: IntegrationPlaceKeeps;
  private readonly grants: PanelGrants;
  private readonly consent: CallConsent;
  /** The names calls reached a removed row by, which its binding no longer says while its words are deleted. */
  private readonly removedCalls: LegacyCalls[] = [];
  readonly keyHandOver: KeyHandOver;

  constructor(private readonly options: IntegrationsServiceOptions) {
    this.yeses = new IntegrationYeses(options.store, options.asks, options.now ?? Date.now);
    this.keeps = new IntegrationPlaceKeeps(options.store, options.now ?? Date.now);
    this.consent = new CallConsent(this.yeses, options);
    this.names = new IntegrationConnectionNames(options.bindings, options.store, () => this.rows());
    this.useOn = new ConnectionUseOnGate({
      store: options.store,
      ...(options.projectOf ? { projectOf: options.projectOf } : {}),
      rowName: (row) => this.names.rowName(row),
      rows: () => this.rows(),
    });
    this.grants = new PanelGrants(options.store, {
      find: (name, rows, pinning) => this.find(name, rows, pinning),
      nameKey: (name) => this.names.nameKey(name),
      nameOf: (row) => this.viewOf(row).name,
    });
    this.keyHandOver = new KeyHandOver(options, this.names, this.useOn, {
      rows: () => this.rows(),
      find: (name, rows, caller) => this.find(name, rows, false, caller),
      add: (kind, input, key) => this.add(kind, input, false, undefined, undefined, key),
      changed: () => this.changed(),
    });
  }

  /**
   * Whether any connection may be set up here, working or not, read from
   * whether its record is present without parsing any secret; a record that
   * cannot be read counts as one.
   */
  hasConnections(): boolean {
    return this.options.bindings.some(
      (binding) => binding.saved?.() ?? binding.connections().length > 0,
    );
  }

  view(): IntegrationsView {
    const rows = this.rows();
    const connected = new Set(rows.map((row) => row.binding.kind));
    return {
      integrations: rows.map((row) => this.viewOf(row)),
      addable: this.options.bindings
        .filter((binding) => !binding.panels && (!binding.one || !connected.has(binding.kind)))
        .map((binding) => ({
          kind: binding.kind,
          name: INTEGRATION_KIND_NAMES[binding.kind],
          ...(binding.client ? { client: binding.client() } : {}),
        })),
      // The app's own events, always there, which a rule listens to the same way.
      appEvents: APP_EVENTS.map((source) => ({
        id: source.id,
        name: source.name,
        events: source.events.map(eventView),
      })),
      ...otherAccountOf(this.options.bindings),
      ...this.browserSignIn.view(),
    };
  }

  /**
   * The first mate's roster line for its context block: each integration's
   * name and who it is signed in as, and nothing of its actions, so an
   * integration nobody uses costs one name. Undefined with none.
   */
  rosterLine(): string | undefined {
    const rows = this.rows();
    if (rows.length === 0) return undefined;
    const views = rows.map((row) => this.viewOf(row));
    const line = rows
      .map((row, index) => {
        const view = views[index] as IntegrationView;
        const facts = [
          view.account ? `signed in as ${view.account}` : undefined,
          row.shared ? `connection ${row.ref}` : undefined,
          // i18n-exempt: words served to the first mate, which stay English
          view.useOn || view.useOnUnread ? "limited by Use on" : undefined,
          view.paused ? "paused" : undefined,
          heldFacts(view).heldWhy,
          view.renamed ? integrationRenameWords(view.renamed) : undefined,
          view.health === "needs_reauth" ? "needs a sign-in again" : undefined,
        ].filter(Boolean);
        return facts.length > 0 ? `${view.name} (${facts.join(", ")})` : view.name;
      })
      .join("; ");
    const notes = [
      rows.some((row) => row.shared) ? SEVERAL_WORDS : undefined,
      views.some((view) => view.useOn || view.useOnUnread) ? USE_ON_ROSTER_WORDS : undefined,
    ].filter(Boolean);
    return notes.length > 0 ? `${line}. ${notes.join(" ")}` : line;
  }

  /**
   * Every integration a caller may reach, each action with its rule and the
   * input names it requires; the whole input shape is `show`'s. `keep` leaves
   * rows out of the one read, since each read of the rows tidies the rule files.
   */
  roster(keep: (row: Row) => boolean = () => true): Record<string, unknown>[] {
    return [
      ...this.rows()
        .filter(keep)
        .map((row) => this.rosterEntry(row)),
      ...APP_EVENTS.map((source) => ({
        name: source.name,
        id: source.id,
        kind: "app",
        events: source.events.map((event) => event.name),
      })),
    ];
  }

  private rosterEntry(row: Row): Record<string, unknown> {
    const [reads, policy] = [this.options.store.ruleReads(), this.mcpPolicy()];
    const view = this.viewOf(row, reads);
    return {
      name: view.name,
      id: view.id,
      connection: row.ref,
      kind: view.kind,
      ...(view.renamed ? { renamed: view.renamed } : {}),
      ...(view.account ? { account: view.account } : {}),
      ...(row.shared ? { several: SEVERAL_WORDS } : {}),
      ...(view.useOn || view.useOnUnread ? { useOn: USE_ON_ROSTER_WORDS } : {}),
      ...(view.asker ? { asks: placeAsksWords(view.asker) } : {}),
      health: view.health,
      ...(view.paused ? { paused: true } : {}),
      ...heldFacts(view),
      actions: row.connection.actions.map((spec) => ({
        ...listedAction(
          spec,
          integrationRule(this.allowed(row, spec, reads), !row.settings.off?.includes(spec.name)),
        ),
        ...(mcpToolDenied(policy, row.connection, spec) ? { denied: DENIED_TOOL_WORDS } : {}),
      })),
      ...(view.events ? { events: view.events.map((event) => event.name) } : {}),
    };
  }

  /**
   * One integration's actions with what each does and its input's JSON Schema.
   * With a caller, a connection its Use on keeps from that caller is refused, naming the setting.
   */
  show(name: string, caller?: IntegrationCaller): Record<string, unknown> | IntegrationAnswer {
    const own = appEventSource(name);
    if (own)
      return {
        integration: own.name,
        id: own.id,
        kind: "app",
        about: "The app's own events: always there, with nothing to connect and no actions.",
        actions: [],
        events: own.events.map((spec) => eventShown(own.id, spec)),
      };
    const row = this.find(name, undefined, false, caller);
    if (!("connection" in row)) return row;
    const outside = caller && this.useOn.refused(caller, row);
    if (outside) return outside;
    const [reads, policy] = [this.options.store.ruleReads(), this.mcpPolicy()];
    const view = this.viewOf(row, reads);
    return {
      integration: view.name,
      id: view.id,
      connection: row.ref,
      kind: view.kind,
      ...(view.renamed ? { renamed: view.renamed } : {}),
      ...(view.account ? { account: view.account } : {}),
      ...(row.shared ? { several: SEVERAL_WORDS } : {}),
      health: view.health,
      ...(view.paused ? { paused: true } : {}),
      ...heldFacts(view),
      ...(view.asker ? { asks: placeAsksWords(view.asker) } : {}),
      ...(row.connection.about ? { about: row.connection.about } : {}),
      actions: row.connection.actions.map((spec) => {
        const enabled = !row.settings.off?.includes(spec.name);
        return {
          name: spec.name,
          effect: spec.effect,
          rule: integrationRule(this.allowed(row, spec, reads), enabled),
          ...(mcpToolDenied(policy, row.connection, spec) ? { denied: DENIED_TOOL_WORDS } : {}),
          description: spec.offers ? `${spec.description} ${spec.offers}` : spec.description,
          input: spec.schema ?? spec.input.toJSONSchema(),
        };
      }),
      ...(row.connection.events?.length
        ? {
            events: row.connection.events.map((spec) => eventShown(view.id, spec)),
          }
        : {}),
    };
  }

  /**
   * An event a rule may listen for, by its integration's id or name and
   * the event's name; undefined when nothing connected declares it.
   */
  listenable(integration: string, event: string): IntegrationListen | undefined {
    return this.listenableIn(this.rows(), integration, event);
  }

  /**
   * `listenable` and `look` from one read of what is connected, read at first
   * use, for a caller asking about many rules in one synchronous pass (the
   * Automation list, the scheduler's tick); a look takes its row before it awaits.
   */
  reading(): Pick<IntegrationsService, "listenable" | "look"> {
    let rows: Row[] | undefined;
    const read = () => (rows ??= this.rows());
    return {
      listenable: (integration, event) => this.listenableIn(read(), integration, event),
      look: (id, event, cursor, filter, connection, reader, project) =>
        this.look(id, event, cursor, filter, connection, reader, project, read()),
    };
  }

  private listenableIn(
    rows: Row[],
    integration: string,
    event: string,
  ): IntegrationListen | undefined {
    const row = this.find(integration, rows);
    if (!("connection" in row)) return undefined;
    const spec = row.connection.events?.find((entry) => entry.name === event);
    if (!spec) return undefined;
    return {
      integration: row.connection.id,
      connection: row.ref,
      name: this.names.rowName(row),
      event: spec.name,
      label: spec.label,
      every: spec.every,
      ...(spec.shared ? { shared: true } : {}),
      ...(spec.filters ? { filters: [...spec.filters] } : {}),
      ...(spec.checkFilter ? { checkFilter: spec.checkFilter } : {}),
      ...(spec.atOnce ? { atOnce: true } : {}),
      ...(row.settings.paused ? { paused: true } : {}),
      ...this.useOn.listen(row),
      ...(spec.watches
        ? {
            watch: {
              signIn: row.connection.forgeSignIn ?? row.ref,
              consent: (filter: Record<string, string> | undefined) =>
                this.watchConsent(row, spec.name, filter),
            },
          }
        : {}),
    };
  }

  /** Whether a watch may make the read its filter names (`watchConsent`). */
  private watchConsent(row: Row, event: string, filter: Record<string, string> | undefined) {
    const spec = row.connection.events?.find((entry) => entry.name === event);
    const name = this.names.rowName(row);
    return watchConsent(spec, filter, {
      name,
      actions: row.connection.actions,
      off: row.settings.off,
      denied: (action) => mcpRefusal(this.mcpPolicy(), row.connection, name, action),
      goes: (action, input) =>
        "goes" in this.consent.cover({ kind: "firstmate" }, row, action, input),
    });
  }

  async call(
    caller: IntegrationCaller,
    name: string,
    action: string,
    input: unknown,
    reason?: string,
    standing?: string,
    /**
     * The reviewer's answer on this same write, which github_write already
     * asked before handing it on (`KeptWriteHand.ask`), so it reads each
     * write once.
     */
    reviewed?: ReviewVerdict,
    /**
     * The caller's own waiting ask this call takes the place of on its card.
     * It always waits there, even under a yes that would let it run: running
     * it would leave the earlier version waiting to run as well.
     */
    replaces?: string,
  ): Promise<IntegrationAnswer> {
    if (!(await this.keysReady())) return { text: KEYS_NOT_READY_WORDS, refused: "refused" };
    const checked = await this.checked(caller, name, action, input);
    if (!("spec" in checked)) return checked;
    const { row, view, spec, parsed } = checked;
    const audit = <T>(answer: T, at: CallAt, approval: CallApproval, outcome: CallOutcome): T => {
      this.options.audit?.(caller, callAudit(caller, at, parsed, approval, outcome));
      return answer;
    };
    const unexplained = reasonRefusal(row, view.name, spec.name, this.callerKind(caller), reason);
    if (unexplained) return audit(unexplained, checked, "none", "refused");
    const instead = await this.consent.insteadOfAsking(caller, row, spec, parsed);
    if (instead) return audit(instead, checked, "none", "refused");
    // The yes is read once, before the run, so a rule changed while a slow call runs does not rewrite what let it run.
    const covered = await coverReviewed(
      this.consent.write(row, spec, parsed),
      this.consent.outside(caller),
      reviewed !== undefined
        ? async () => reviewed
        : () => this.consent.reviewCall(caller, view.name, spec, parsed, reason),
    );
    if ("refused" in covered)
      return audit({ text: MODE_WORDS.refused, refused: "refused" }, checked, "none", "refused");
    // The reviewer takes seconds, in which another call may list the place's tools again.
    if (spec.effect !== "reads" && !sameAction(this.rows(), checked, parsed))
      return audit(actionChanged(view.name, spec.name), checked, "none", "refused");
    const mode = modeKeepOf(covered);
    const asks = (words?: string) =>
      keepAsk(
        {
          ...this.asked(caller, row, view.name, spec, parsed, words),
          reason:
            caller.kind === "panel"
              ? this.grants.entryOf(caller.panel, row, this.rowsForPanels())?.why
              : reason,
          ...(standing !== undefined ? { standing } : {}),
          ...(mode ? { mode } : {}),
        },
        this.options.asks,
        replaces,
      );
    const yes = "goes" in covered && replaces === undefined ? covered.goes : undefined;
    const runs = yes !== undefined;
    const placed =
      replaces === undefined && "screen" in covered && covered.screen && caller.kind === "task"
        ? await this.insideJob(caller.taskId, row, view.name, spec, parsed, reason)
        : undefined;
    if (!runs && !placed) {
      const named = await this.consent.scopeWords(caller, row, spec, parsed);
      if ("refused" in named)
        return audit(this.redacted(named.refused), checked, "none", "refused");
      // The place answers in its own time, in which the action may have changed.
      if (named.words !== undefined && !sameAction(this.rows(), checked, parsed))
        return audit(actionChanged(view.name, spec.name), checked, "none", "refused");
      return audit(asks(named.words), checked, "none", "asked");
    }
    const at = placed ?? { row, view, spec };
    const { answer, unknown } = await this.run(at.row, at.view.name, at.spec.name, parsed, caller);
    audit(answer, at, yes ?? "job", callOutcome(answer, unknown));
    if (placed && caller.kind === "task")
      this.options.jobs?.note(caller.taskId, placedLine(placed, answer, unknown));
    if (answer.confirm)
      return keepConfirm(
        {
          ...this.asked(caller, at.row, at.view.name, at.spec, parsed),
          reason:
            caller.kind === "panel"
              ? this.grants.entryOf(caller.panel, row, this.rowsForPanels())?.why
              : reason,
        },
        // No card of the app's own came before this call (INF-9048).
        { ...answer.confirm, unasked: true },
        this.options.asks,
      );
    this.panelRead(
      caller,
      row,
      view.name,
      action,
      answer.refused ? spansLeftOut(answer.text) : null,
    );
    return caller.kind === "firstmate" && spec.effect !== "reads" && !answer.refused
      ? { ...answer, ran: spec.effect }
      : answer;
  }

  /** Where a task's kept github_write asks (`sendingRef`). */
  connectionSending(signIn: string): string | undefined {
    return sendingRef(this.rows(), signIn);
  }

  /**
   * A github_write sent on a yes in words, on the audit stream as its
   * connection's write with the approval `words` (docs/audit-stream.md).
   */
  auditWords(taskId: string, connection: string, input: unknown, outcome: CallOutcome): void {
    const row = this.find(connection);
    const spec =
      "connection" in row ? row.connection.actions.find((at) => at.name === "write") : undefined;
    const caller: IntegrationCaller = { kind: "task", taskId };
    const at = spec && "connection" in row ? { row, view: this.viewOf(row), spec } : undefined;
    if (at) this.options.audit?.(caller, callAudit(caller, at, input, "words", outcome));
  }

  /** The crew's mode on the computer a task runs on, as the one check reads it. */
  crewMode(taskId: string): ApprovalMode {
    return this.consent.mode(taskId);
  }

  /** The action gate's reviewer on a task's kept github_write, before a yes in words lets it go. */
  reviewWrite(taskId: string, call: { tool: string; input: string }): Promise<ReviewVerdict> {
    return this.consent.review(taskId, call);
  }

  /**
   * A crewmate's call a decision model placed inside a job (`screenCall`),
   * once what the captain's click would check (`sendTaken`) holds again.
   */
  private async insideJob(
    taskId: string,
    row: Row,
    name: string,
    spec: IntegrationActionSpec,
    input: unknown,
    reason: string | undefined,
  ): Promise<Placed | undefined> {
    const jobs = this.options.jobs;
    if (!jobs) return undefined;
    const host = { models: jobs.models, asks: this.options.asks, yeses: this.yeses };
    const placed = await screenCall(host, taskId, row.ref, name, spec, input, reason);
    const now = sameAction(this.rows(), { row, spec }, input);
    if (!placed || !now) return undefined;
    const view = this.viewOf(now.row);
    const caller: IntegrationCaller = { kind: "task", taskId };
    const barred = this.consent.isReader(caller) || this.fileRefusal(caller, view.name, now.spec);
    return !barred && stillHeld(host, taskId, now.row.ref, now.spec, placed.yes)
      ? { ...placed, ...now, view }
      : undefined;
  }

  /** A panel's call is counted toward its reads that keep failing, by where it reached and how it ended. */
  private panelRead(
    caller: IntegrationCaller,
    row: Row,
    place: string,
    action: string,
    failure: string | null,
  ): void {
    if (caller.kind !== "panel") return;
    caller.panel.reads?.({ kind: "call", integration: row.connection.id, place, action }, failure);
  }

  /**
   * Every check a call passes before a rule decides it: the connection by
   * its name, a panel's manifest, a reader's reach, paused, the kind's own
   * preparation, the action, Off, the input's schema and a file it would
   * save. A row asked ahead passes the same checks.
   */
  private async checked(
    caller: IntegrationCaller,
    name: string,
    action: string,
    input: unknown,
  ): Promise<
    | { row: Row; view: IntegrationView; spec: IntegrationActionSpec; parsed: unknown }
    | IntegrationAnswer
  > {
    const rows = caller.kind === "panel" ? this.rowsForPanels() : this.rows();
    let row =
      caller.kind === "panel"
        ? this.grants.find(caller.panel, name, rows)
        : this.find(name, rows, false, caller);
    if (!("connection" in row)) return row;
    if (caller.kind === "panel") {
      const unnamed = this.grants.refusal(caller.panel, row, rows, { action });
      if (unnamed) return unnamed;
    }
    if (this.consent.isReader(caller) && READER_REFUSED_KINDS.has(row.binding.kind))
      return { text: READER_WORDS.forge, refused: "refused" };
    // Before any rule, yes or start of the place: no yes lets work outside Use on reach it.
    const outside = this.useOn.refused(caller, row);
    if (outside) return outside;
    if (row.settings.paused)
      return {
        text: `${this.viewOf(row).name} is paused. The captain resumes it in Settings → Integrations.`,
        refused: "refused",
      };
    // Before the kind prepares it, so a server this caller's policy blocks is never started for it.
    const blocked = mcpRefusal(this.mcpPolicy(caller), row.connection, this.names.rowName(row));
    if (blocked) return { text: blocked, refused: "refused" };
    const ref = row.ref;
    try {
      await row.binding.prepare?.(row.connection.id);
    } catch (error) {
      const text = this.redact(String(error));
      this.panelRead(caller, row, this.names.rowName(row), action, text);
      return { text, refused: "refused" };
    }
    row = this.find(
      name,
      caller.kind === "panel" ? this.rowsForPanels() : undefined,
      false,
      caller,
    );
    if (!("connection" in row)) return row;
    if (row.ref !== ref) return { text: m.integrationsMcpEditChanged(), refused: "refused" };
    const limited = this.useOn.refused(caller, row);
    if (limited) return limited;
    const view = this.viewOf(row);
    if (view.paused)
      return {
        text: `${view.name} is paused. The captain resumes it in Settings → Integrations.`,
        refused: "refused",
      };
    const spec = row.connection.actions.find((entry) => entry.name === action);
    if (!spec)
      return {
        text: `${view.name} has no action "${action}". Its actions: ${row.connection.actions.map((entry) => entry.name).join(", ")}.`,
        refused: "invalid",
      };
    if (row.settings.off?.includes(spec.name))
      return {
        text: `${view.name}'s action ${spec.name} is off. The captain turns it on in Settings → Integrations.`,
        refused: "refused",
      };
    if (spec.unavailable) return { text: spec.unavailable, refused: "refused" };
    const denied = mcpRefusal(
      this.mcpPolicy(caller),
      row.connection,
      this.names.rowName(row),
      spec,
    );
    if (denied) return { text: denied, refused: "refused" };
    const inputValue = input ?? {};
    const parsed = spec.input.safeParse(inputValue);
    if (!parsed.success)
      return {
        text: `That input does not fit ${view.name}'s ${spec.name}: ${zodRefusal(parsed.error, { input: inputValue, root: "input" })}`,
        refused: "invalid",
      };
    const noFile = this.fileRefusal(caller, view.name, spec);
    if (noFile) return { text: noFile, refused: "refused" };
    return { row, view, spec, parsed: parsed.data };
  }

  /**
   * A task's crewmate asks ahead for its job's calls (INF-7339 piece 3,
   * `askAhead`): each row is checked as its call would be and nothing runs.
   */
  private ahead(taskId: string, rows: unknown): Promise<AheadAnswer> {
    const caller: IntegrationCaller = { kind: "task", taskId };
    return askAhead(taskId, rows, {
      reader: this.consent.isReader(caller),
      asks: this.options.asks,
      check: async (one) => {
        const checked = await this.checked(caller, one.name, one.action, one.input);
        if (!("spec" in checked)) return { refused: checked };
        const { row, view, spec, parsed } = checked;
        const instead = await this.consent.insteadOfAsking(caller, row, spec, parsed);
        if (instead) return { refused: instead };
        const covered = this.consent.ahead(caller, row, spec, parsed);
        if ("goes" in covered) return { covered: scopeOf(spec, parsed).words };
        // Under Ask first no yes lets a change or send go, so none is kept ahead.
        if ("once" in covered)
          return { refused: { text: AHEAD_WORDS.askFirst, refused: "refused" } };
        const named = await this.consent.scopeWords(caller, row, spec, parsed);
        if ("refused" in named) return { refused: this.redacted(named.refused) };
        return { call: this.asked(caller, row, view.name, spec, parsed, named.words) };
      },
    });
  }

  private callerKind(caller: IntegrationCaller): "task" | "firstmate" | "reader" | "panel" {
    return this.consent.isReader(caller) ? "reader" : caller.kind;
  }

  /**
   * The captain's click on a kept ask's card: take it once - marked taken
   * before it runs - and run exactly what was kept, if the integration and
   * its action still allow it. Its answer comes back with every kept key
   * replaced, and it is never run again. `picked` is the captain's answer
   * to a place's question on a confirmation card (`IntegrationAsk.confirm`).
   */
  async sendAsk(
    taskId: string,
    askId: string,
    choice: IntegrationApprovalChoice = "once",
    picked?: string,
  ): Promise<IntegrationAskSent> {
    const taken = this.options.asks?.take(taskId, askId) ?? { refused: "nothing keeps asks here." };
    return this.sendTaken(taskId, taken, choice, picked);
  }

  /**
   * Run an ask its owner already took, once: the first mate's ask is taken
   * from its card's row in the same transaction that closes that row
   * (INF-1108). It runs as whoever asked it. A confirmation's ask runs only
   * with one of the place's own choices, which the call carries back to it;
   * a place that asks again raises a new confirmation, and this ask ran
   * nothing.
   */
  async sendTaken(
    taskId: string,
    taken: IntegrationAskTaken,
    choice: IntegrationApprovalChoice = "once",
    picked?: string,
  ): Promise<IntegrationAskSent> {
    const asks = this.options.asks;
    if ("refused" in taken)
      return { ok: false, call: "", place: "", outcome: { kind: "refused", why: taken.refused } };
    if (taken.ask.kind !== "integration") {
      const why = "it is a write where a project lives, not an integration's action";
      asks?.record(taskId, taken.ask.id, { kind: "refused", why });
      return { ok: false, call: "", place: "", outcome: { kind: "refused", why } };
    }
    const ask = taken.ask;
    const done = (outcome: WriteAskOutcome, answer?: string, told = false): IntegrationAskSent => {
      if (!told) outcome = withRan(ask, outcome);
      asks?.record(taskId, ask.id, outcome);
      return {
        ok: outcome.kind === "ran" || outcome.kind === "allowed",
        ask,
        call: ask.action,
        place: ask.place,
        outcome,
        ...(answer !== undefined ? { answer } : {}),
      };
    };
    if (choice === "deny")
      return done({
        kind: "refused",
        why: NOT_NOW_WHY,
        declined: true,
      });
    if (ask.ahead && choice !== "task") return done({ kind: "refused", why: AHEAD_WORDS.onlyTask });
    if (ask.confirm && choice !== "once")
      return done({
        kind: "refused",
        // i18n-exempt: words served to the crew, which stay English
        why: `${ask.place}'s question takes one answer, sent once. Nothing ran.`,
      });
    if (ask.confirm && !ask.confirm.options.some((option) => option.value === picked))
      return done({
        kind: "refused",
        // i18n-exempt: words served to the crew, which stay English
        why: `The captain picked none of ${ask.place}'s choices. Nothing ran.`,
      });
    // A reader's call never earns a grant: its card offers only Only this time.
    if (ask.by === undefined && choice !== "once" && this.options.readers?.is(taskId))
      return done({
        kind: "refused",
        why: READER_WORDS.onlyOnce,
      });
    // Nor does one asked under Ask first, whose card offers the same.
    if (ask.once && choice !== "once") return done({ kind: "refused", why: MODE_WORDS.onlyOnce });
    let row = this.rows().find((entry) => entry.connection.id === ask.integration);
    if (!row) return done({ kind: "refused", why: `${ask.place} is no longer connected` });
    const caller: IntegrationCaller =
      ask.by === "firstmate"
        ? { kind: "firstmate" }
        : ask.by === "panel" && ask.panel
          ? // The captain's click runs exactly what was kept, as the panel that asked it.
            { kind: "panel", panel: { key: ask.panel.key, title: ask.panel.title, uses: [] } }
          : { kind: "task", taskId };
    // Before the place starts, and again after, so a limit saved meanwhile holds.
    const early = this.useOn.refused(caller, row);
    if (early) return done({ kind: "refused", why: early.text });
    if (!(await this.keysReady())) return done({ kind: "refused", why: KEYS_NOT_READY_WORDS });
    try {
      await row.binding.prepare?.(row.connection.id);
    } catch (error) {
      return done({ kind: "refused", why: this.redact(String(error)) });
    }
    row = this.rows().find((entry) => entry.connection.id === ask.integration);
    if (!row) return done({ kind: "refused", why: `${ask.place} is no longer connected` });
    // The id alone can name a connection added after this one was removed.
    if (ask.connection === undefined)
      return done({
        kind: "refused",
        why: `it was kept before the app could tell one ${ask.place} connection from another; ask again`,
      });
    if (ask.connection !== row.ref)
      return done({
        kind: "refused",
        why: `${ask.place} was removed or replaced since it was asked; ask again`,
      });
    const view = this.viewOf(row);
    const spec = row.connection.actions.find((entry) => entry.name === ask.action);
    if (view.paused) return done({ kind: "refused", why: `${view.name} is paused` });
    if (!spec || row.settings.off?.includes(spec.name))
      return done({ kind: "refused", why: `${view.name}'s action ${ask.action} is off` });
    const signature = ask.ahead?.signature ?? ask.signature;
    if (!signature || !signatureHolds(spec, signature))
      return done({
        kind: "refused",
        why: "The action changed since it was asked; call again with a reason.",
      });
    const parsed = spec.input.safeParse(JSON.parse(ask.input));
    if (!parsed.success)
      return done({ kind: "refused", why: `its input no longer fits ${view.name}'s ${spec.name}` });
    // Before the click keeps any yes, so a limit saved while the ask waited holds.
    const outside = this.useOn.refused(caller, row);
    if (outside) return done({ kind: "refused", why: outside.text });
    const noFile = this.fileRefusal(caller, view.name, spec);
    if (noFile) return done({ kind: "refused", why: noFile });
    // The policy may have changed while the ask waited for the captain.
    const blocked = mcpRefusal(
      this.mcpPolicy(caller),
      row.connection,
      this.names.rowName(row),
      spec,
    );
    if (blocked) return done({ kind: "refused", why: blocked });
    // A row asked ahead keeps its task yes, for the scope its input still names, and runs nothing.
    if (ask.ahead) {
      if (caller.kind !== "task" || scopeOf(spec, parsed.data).key !== ask.scope?.key)
        return done({ kind: "refused", why: AHEAD_WORDS.scopeChanged });
      const allowance = this.yeses.allowForTask(taskId, row.ref, spec, ask);
      if (!allowance) return done({ kind: "refused", why: AHEAD_WORDS.notKept });
      this.changed();
      return { ...done({ kind: "allowed" }), allowance };
    }
    // Always allow saves what its card said (`IntegrationAsk.always`), before the call runs.
    if (choice === "always" && ask.always === "none")
      return done({ kind: "refused", why: NO_LASTING_YES });
    if (choice === "always" && ask.always === "place") {
      const own = scopeOf(spec, parsed.data);
      if (lastingYes(spec, own) !== "place" || own.key !== ask.scope?.key)
        return done({ kind: "refused", why: NO_LASTING_YES });
      // The card may have named the place in words only the place could give (`scopeWords`).
      const scope = { ...own, words: ask.scope.words };
      if (!this.yeses.keepPlace(row.ref, spec, scope, ask.card ?? `integration-ask-${ask.id}`))
        return done({ kind: "refused", why: PLACE_TOO_LONG });
      this.changed();
    } else if (choice === "always") {
      this.grant(row, spec, true);
      this.options.ruleChanged?.();
    }
    // Allow for the rest of this task is kept before the call runs, as Always allow is.
    const allowance =
      choice === "task" && caller.kind === "task"
        ? this.yeses.allowForTask(taskId, row.ref, spec, ask)
        : undefined;
    if (allowance) this.changed();
    const confirmed: IntegrationConfirmed | undefined =
      ask.confirm && picked !== undefined
        ? { state: ask.confirm.state, choice: picked }
        : undefined;
    // An Always choice is kept as it leaves for the place, whatever the call then answers (INF-9048).
    if (picked !== undefined && this.keeps.keep(row.ref, ask, picked)) this.changed();
    const { answer, unknown } = await this.run(
      row,
      view.name,
      spec.name,
      parsed.data,
      row.binding.hearsClicks && caller.kind !== "panel" ? { ...caller, clicked: true } : caller,
      confirmed,
    );
    const outcome = callOutcome(answer, unknown);
    this.options.audit?.(
      caller,
      callAudit(caller, { row, view, spec }, parsed.data, takenApproval(choice), outcome),
    );
    if (answer.confirm) {
      const now = (this.options.now ?? Date.now)();
      // confirmAgain's words name what ran, for the answered ask and the new one alike.
      const sent = done(
        { kind: "refused", ...confirmAgain(this.options.asks, taskId, ask, answer.confirm, now) },
        undefined,
        true,
      );
      return allowance ? { ...sent, allowance } : sent;
    }
    const sent = unknown
      ? done({ kind: "unknown", why: answer.text })
      : answer.refused
        ? done({ kind: "refused", why: answer.text })
        : {
            ...done({ kind: "ran" }, answer.text),
            ...(keptLabelOf(row) === undefined ? {} : { dated: true as const }),
          };
    return allowance ? { ...sent, allowance } : sent;
  }

  /**
   * A key typed into an integration's row. No kind keeps one any more: a
   * sign-in keeps its key in Secrets (docs/integrations.md, "Keys"), so
   * every slot is refused and nothing is written.
   */
  setSecret(id: string, slot: string, _value: string | null): IntegrationsView {
    const row = this.byId(id);
    throw new IntegrationRefusal(`${this.viewOf(row).name} has no key named ${slot}.`);
  }

  /** Text with every key a kind holds in memory replaced, for whatever leaves the service. */
  private redact(text: string): string {
    return this.options.bindings.reduce((out, binding) => binding.redact?.(out) ?? out, text);
  }

  private redacted(answer: IntegrationAnswer): IntegrationAnswer {
    return { ...answer, text: this.redact(answer.text) };
  }

  /**
   * Run one action through its binding; its answer leaves with every kept
   * key replaced. `unknown` says it failed after the request left, so what
   * came of it is not known.
   */
  private async run(
    row: Row,
    name: string,
    action: string,
    input: unknown,
    caller: IntegrationCaller,
    confirmed?: IntegrationConfirmed,
  ): Promise<{ answer: IntegrationAnswer; unknown?: true }> {
    const redact = (text: string) => this.redact(text);
    // An unsafe data reader's answer is marked whole, its binding's refusals
    // and errors too, since a server's own words can carry a stranger's; and
    // once an answer reaches it, the reader holds something of the captain's.
    const reader = this.consent.isReader(caller);
    const served = (fenced: string): string => {
      if (!reader || caller.kind !== "task") return fenced;
      if (fenced.length > READER_INTEGRATION_ANSWER_MAX)
        return READER_WORDS.tooLong(name, action, fenced.length);
      this.options.readers?.holds(caller.taskId, name);
      return fenced;
    };
    const ownLabel = row.connection.fence ?? row.binding.fence;
    const readerLabel = ownLabel ?? READER_INTEGRATION_FENCE;
    // Only a label kept for a while is noted as read: the binding's own
    // (`IntegrationBinding.kept`) or a connection's that declares its days
    // (`IntegrationConnection.kept`); the reader's stand-in label is not.
    const keptLabel = keptLabelOf(row);
    const noted = keptLabel !== undefined;
    // The place's own words in a refusal go when an answer's do; the app's beside them stay as advice.
    const quoted = (message: string, said: string | undefined, within = (told: string) => told) => {
      if (!said || !keptLabel || !message.endsWith(said)) return redact(within(message));
      const marked = `${message.slice(0, -said.length)}${fenced(said, this.fence(keptLabel, caller))}`;
      return `${redact(within(marked))}\n${fencedListReminder(keptLabel)}`;
    };
    try {
      if (
        row.connection.canEditRuns &&
        this.options.store.connections()[row.connection.id]?.ref !== row.ref
      )
        return { answer: { text: m.integrationsMcpEditChanged(), refused: "refused" } };
      // Read again here, the one door to the place, whatever let the call this far.
      const outside = this.useOn.refused(caller, row);
      if (outside) return { answer: outside };
      const called = await (confirmed
        ? row.binding.call(row.connection.id, action, input, caller, confirmed)
        : row.binding.call(row.connection.id, action, input, caller));
      // The place's question: nothing ran, and its words go to the captain
      // alone, kept in the ask until an answer read now would go.
      if (called.confirm) {
        const { message, question } = called.confirm;
        const kept = (words: string) =>
          keptLabel ? fenced(redact(words), this.fence(keptLabel, caller, false)) : redact(words);
        return {
          answer: {
            text: "",
            confirm: {
              ...called.confirm,
              message: kept(message),
              ...(question === undefined ? {} : { question: kept(question) }),
            },
          },
        };
      }
      const { file: delivered, parts, said, ...answer } = called;
      if (delivered && !answer.refused)
        answer.text = await saveDeliveredFile(this.options, row, caller, delivered);
      else if (parts && !answer.refused)
        answer.text = await answerWithMedia(this.options, row, caller, reader, parts);
      if (answer.refused && !reader)
        return { answer: { ...answer, text: quoted(answer.text, said) } };
      const text = redact(answer.text);
      const label = reader ? readerLabel : ownLabel;
      // A too-long answer is withheld, not refused: a change behind it still ran.
      const marked = label ? fencedAnswer(text, this.fence(label, caller, noted)) : text;
      return { answer: { ...answer, text: served(marked) } };
    } catch (error) {
      const unknown = error instanceof IntegrationOutcomeUnknown;
      const within = (told: string) =>
        unknown
          ? `${name}'s ${action} has an unknown outcome: ${told}
Do not repeat this call; read ${name} to check what happened first.`
          : `${name} could not do that: ${told}`;
      const message = error instanceof Error ? error.message : String(error);
      const text = reader
        ? served(fencedAnswer(redact(within(message)), this.fence(readerLabel, caller, noted)))
        : quoted(message, error instanceof PlaceError ? error.said : undefined, within);
      return {
        answer: { text, refused: "refused" },
        ...(unknown ? { unknown: true as const } : {}),
      };
    }
  }

  /**
   * Why an action that delivers a file cannot run for this caller: the
   * first mate has no folder to save into, and a task's computer may need
   * an update first. Undefined for every other action.
   */
  private fileRefusal(
    caller: IntegrationCaller,
    name: string,
    spec: IntegrationActionSpec,
  ): string | undefined {
    if (spec.delivers !== "file") return undefined;
    if (this.consent.isReader(caller)) return READER_WORDS.file(name, spec.name);
    if (caller.kind === "firstmate")
      return `Not run: ${name}'s ${spec.name} saves a file into a task's hand-over folder, so only a crewmate can call it. Start a crewmate whose brief names the call and its reason.`;
    if (caller.kind === "panel")
      return `Not run: ${name}'s ${spec.name} saves a file into a task's hand-over folder, so only a crewmate can call it.`;
    if (!this.options.files) return `Not run: ${name}'s ${spec.name} cannot save files here.`;
    const refusal = this.options.files.refusal(caller.taskId);
    return refusal ? `Not run: ${refusal}` : undefined;
  }

  /**
   * What an ask's card offers past Only this time: the scope, always for a
   * crewmate and for the first mate or a panel where Always allow keeps a
   * place or none, and what Always allow saves (INF-7339 piece 2).
   */
  private offered(
    caller: IntegrationCaller,
    spec: IntegrationActionSpec,
    input: unknown,
    words?: string,
  ) {
    const own = scopeOf(spec, input);
    const scope = words === undefined ? own : { ...own, words };
    const always = lastingYes(spec, scope);
    return {
      ...(caller.kind === "task" || always ? { scope } : {}),
      ...(always ? { always } : {}),
    };
  }

  /** The call a kept ask names (`AskedCall`), as this service resolved it. */
  private asked(
    caller: IntegrationCaller,
    row: Row,
    name: string,
    spec: IntegrationActionSpec,
    input: unknown,
    /** The scope's words as the place named it (`CallConsent.scopeWords`). */
    words?: string,
  ): Omit<AskedCall, "reason"> {
    const reader = this.consent.isReader(caller);
    return {
      caller,
      integration: row.connection.id,
      connection: row.ref,
      name,
      ...(row.shared && row.connection.account ? { account: row.connection.account } : {}),
      spec,
      input,
      reader,
      signature: actionSignature(spec),
      ...(reader ? {} : this.offered(caller, spec, input, words)),
      now: this.options.now ?? Date.now,
    };
  }

  /** The panels saved when this build first starts, tied once (`PanelGrants.tieSaved`). */
  tieSavedPanels(panels: PanelCaller[]): void {
    this.grants.tieSaved(panels, this.rowsForPanels());
  }

  /** One panel's reach (`panelReach`, docs/integrations.md, "Panels"). */
  forPanel(panel: PanelCaller): PanelIntegrationsReach {
    return panelReach(panel, {
      rows: () => this.rowsForPanels(),
      grants: this.grants,
      rosterEntry: (row) => this.rosterEntry(row),
      show: (name) => this.show(name),
      call: (caller, name, action, input) => this.call(caller, name, action, input),
      look: (row, event, cursor, caller) =>
        this.look(row.connection.id, event, cursor, undefined, row.ref, caller),
      rowName: (row) => this.names.rowName(row),
      redact: (text) => this.redact(text),
    });
  }

  private allowed(row: Row, spec: IntegrationActionSpec, reads = this.options.store.ruleReads()) {
    return this.yeses.settingsAllow(row.ref, spec, reads) || placeAsks(reads, row, spec);
  }

  private grant(row: Row, spec: IntegrationActionSpec, allowed: boolean): IntegrationsView {
    grantRule(this.options.store, this.yeses, row, spec, allowed);
    return this.changed();
  }

  /**
   * The captain's rule now for `action` of the connection `id`, while it is
   * still the connection `ref` names; undefined once it is gone or replaced.
   */
  actionRule(id: string, ref: string | undefined, action: string): IntegrationRule | undefined {
    const row = this.rows().find((entry) => entry.connection.id === id);
    const spec = row?.connection.actions.find((entry) => entry.name === action);
    if (!row || !spec || ref === undefined || row.ref !== ref) return undefined;
    return integrationRule(this.allowed(row, spec), !row.settings.off?.includes(spec.name));
  }

  /** Captain-only action-catalog setting, separate from agents' rename/pause changes. */
  setRule(id: string, action: string, allowed: boolean, expected?: string): IntegrationsView {
    const row = this.byId(id);
    if (allowed) checkGrant(row, expected);
    const spec = row.connection.actions.find((entry) => entry.name === action);
    if (!spec) throw new IntegrationRefusal(`${this.viewOf(row).name} has no action ${action}.`);
    // Kept before the grant goes, so no reading between them finds the place asking.
    if (!allowed) chooseAsks(this.options.store, row, spec, true);
    const view = this.grant(row, spec, allowed);
    this.options.ruleChanged?.();
    return view;
  }

  /** Captain-only, like `setRule`: one press on a connection's group line (`pressGroup`). */
  setGroupRule(
    id: string,
    effect: IntegrationEffect,
    allowed: boolean,
    expected?: string,
  ): IntegrationsView {
    const row = this.byId(id);
    const press = { effect, allowed, expected, name: this.names.rowName(row) };
    pressGroup(this.options.store, this.yeses, row, press);
    const view = this.changed();
    this.options.ruleChanged?.();
    return view;
  }

  /** Settings' list of saved places and open tasks' yeses (INF-7339 piece 2). */
  places(): IntegrationPlacesView {
    const directions = this.options.directionYeses?.() ?? [];
    const view = this.yeses.view(this.rows().map(yesRow), this.options.openAllowances?.() ?? []);
    return directions.length ? { ...view, directions } : view;
  }

  /** The captain's Remove on one saved place, in Settings: the next call there asks. */
  forgetPlace(id: string, action: string, scope: string): IntegrationPlacesView {
    if (this.yeses.forget(this.byId(id).ref, action, scope)) this.changed();
    return this.places();
  }

  /** What one task's crewmate reaches: every integration, under that task's rules. */
  forTask(taskId: string): TaskIntegrations {
    const caller: IntegrationCaller = { kind: "task", taskId };
    return {
      // Use on leaves out of the list every connection this task's project may not use.
      list: async () => this.roster((row) => !this.useOn.refused(caller, row)),
      show: async (name) => this.show(name, caller),
      call: (name, action, input, _signal, reason, replaces) =>
        this.call(caller, name, action, input, reason, undefined, undefined, replaces),
      ahead: (rows) => this.ahead(taskId, rows),
    };
  }

  /** An unsafe data reader's reach (`readerIntegrations`, docs/integrations.md, "A reader's integrations"). */
  forReader(taskId: string): TaskIntegrations {
    return readerIntegrations(taskId, {
      rows: () => this.rows(),
      find: (name, caller) => this.find(name, undefined, false, caller),
      useOn: this.useOn,
      consent: this.consent,
      rosterEntry: (row) => this.rosterEntry(row),
      listedAction,
      show: (name) => this.show(name),
      call: (caller, name, action, input, reason, replaces) =>
        this.call(caller, name, action, input, reason, undefined, undefined, replaces),
      ahead: (rows) => this.ahead(taskId, rows),
    });
  }

  /**
   * Add a connection of a kind the person adds from their own words (an
   * MCP server): the binding connects, and the new row shows what it found.
   */
  async add(
    kind: IntegrationKind,
    /** A kind whose rows take automatic names (Discord's) is added with none. */
    input: { name?: string } & Record<string, unknown>,
    signIn = false,
    /** The window's id for the sign-in this addition may wait on. */
    attempt?: string,
    /** The app the person registered there, or another row's kept one, for a sign-in that registers none itself. */
    app?: IntegrationAppChoice,
    /** A kept secret handed to the program as it is added (`KeyHandOver`). */
    key?: IntegrationKeyGiven,
  ) {
    const binding = this.options.bindings.find((entry) => entry.kind === kind);
    if (!binding?.add)
      throw new IntegrationRefusal(
        `${INTEGRATION_KIND_NAMES[kind]} is connected by signing in, not added from a form.`,
      );
    // The name and the id are held before the place is asked, so an addition
    // or a sign-in that overlaps this one cannot take either (INF-948).
    const by = Symbol(kind);
    if (input.name !== undefined) {
      assertNameFree(this.names, input.name);
      this.names.claim(input.name, kind, by);
    }
    // Only Settings' own form signs in, in the person's browser; the first
    // mate's addition of a server that asks for one is refused with words.
    const waiting = signIn
      ? this.browserSignIn.start(input.name ?? INTEGRATION_KIND_NAMES[kind], attempt)
      : undefined;
    let id: string;
    try {
      id = await binding.add(
        input,
        (candidate) => {
          if (this.names.holder(candidate) || !integrationIdSchema.safeParse(candidate).success)
            return false;
          this.names.claim(candidate, kind, by);
          return true;
        },
        waiting && app ? { ...waiting.handle, app } : waiting?.handle,
        key,
      );
    } catch (error) {
      const ended = waiting?.ended();
      if (ended) throw new IntegrationRefusal(ended);
      throw new IntegrationRefusal(error instanceof Error ? error.message : String(error));
    } finally {
      this.names.release(by);
      waiting?.done();
    }
    return { id, view: this.changed() };
  }

  /**
   * Sign one connection in again in the person's browser (an MCP server
   * whose sign-in ended). Its switches stay as they were; Always allow
   * ends on each of its actions, since the sign-in may be another account.
   */
  async signInAgain(id: string): Promise<IntegrationsView> {
    const row = this.byId(id);
    if (!row.binding.signInAgain || !row.connection.signIn)
      throw new IntegrationRefusal(m.integrationsSignInNoneAgain({ name: this.viewOf(row).name }));
    const waiting = this.browserSignIn.start(this.viewOf(row).name);
    try {
      await row.binding.signInAgain(row.connection.id, waiting.handle);
    } catch (error) {
      const ended = waiting.ended();
      if (ended) throw new IntegrationRefusal(ended);
      throw new IntegrationRefusal(error instanceof Error ? error.message : String(error));
    } finally {
      waiting.done();
    }
    const after = this.byId(id);
    const reads = this.options.store.ruleReads();
    const allowed = after.connection.actions.filter((spec) => this.allowed(after, spec, reads));
    writeRules(this.options.store, after.ref, allowed, false);
    this.yeses.forgetConnection(after.ref);
    this.yeses.forgetGroups(after.ref);
    const view = this.changed();
    this.options.ruleChanged?.();
    return view;
  }

  /** Open the waiting sign-in's page once more (`BrowserSignInWait.openPage`). */
  async openSignInPage(attempt?: string): Promise<IntegrationsView> {
    await this.browserSignIn.openPage(attempt);
    return this.view();
  }

  /**
   * Sign in to a kind that signs in in the person's browser (Google): the
   * binding opens the page and waits for it to come back, and the new row
   * shows who it is. A second sign-in ends the first, and so does
   * `cancelSignIn`; an ended one throws words. A kind with a notice
   * (`INTEGRATION_NOTICES`, INF-949) signs in only with the person's accept
   * of it: without one, nothing opens, nothing waiting ends, and nothing is
   * asked of the kind.
   */
  async signIn(
    kind: IntegrationKind,
    consent?: IntegrationSignInConsent,
    target?: IntegrationSignInTarget,
  ): Promise<{ id: string; view: IntegrationsView }> {
    const binding = this.options.bindings.find((entry) => entry.kind === kind);
    if (!binding?.signIn)
      throw new IntegrationRefusal(
        `${INTEGRATION_KIND_NAMES[kind]} is not signed in to from here in this version of the app.`,
      );
    if (INTEGRATION_NOTICES[kind] && consent?.noticeAccepted !== true)
      throw new IntegrationRefusal(integrationNoticeRefusal(INTEGRATION_KIND_NAMES[kind]));
    // Two rows never share a name: the row keeps its name, or a new one takes
    // its kind's, so another row under that name stops the sign-in before the
    // browser opens and before any key is kept.
    const kindName = INTEGRATION_KIND_NAMES[kind];
    const own = signInRow(this.rows(), kind, target);
    const name = own ? this.viewOf(own).name : kindName;
    const holder = this.names.holder(name, { kind });
    if (holder && "row" in holder) {
      const held = INTEGRATION_KIND_NAMES[holder.row.binding.kind];
      throw new IntegrationRefusal(
        `The ${held} named ${this.viewOf(holder.row).name} already uses that name, so ${kindName} cannot be added beside it. Remove that ${held} in Settings → Integrations, or ask your first mate to rename it, then sign in to ${kindName} again.`,
      );
    }
    if (holder)
      throw new IntegrationRefusal(
        "claim" in holder
          ? `An integration named ${name} is being added, so ${kindName} cannot be added beside it until that ends. Then sign in to ${kindName} again.`
          : "app" in holder
            ? `${name} names the app's own ${holder.app} events, so ${kindName} cannot be added under it.`
            : `${name} belongs to your ${holder.reserved} connection, so ${kindName} cannot be added under it.`,
      );
    const waiting = this.browserSignIn.start(name);
    // The name is held while the browser is open; a sign-in this one ends lets go of its own.
    const by = Symbol(kind);
    this.names.claim(name, kind, by);
    // Aborted last, after the view that holds the new sign-in was pushed.
    const over = new AbortController();
    try {
      const id = await binding.signIn(waiting.handle.signal, waiting.settle, over.signal, target);
      return { id, view: this.changed() };
    } catch (error) {
      const ended = waiting.ended();
      if (ended) throw new IntegrationRefusal(ended);
      throw new IntegrationRefusal(error instanceof Error ? error.message : String(error));
    } finally {
      this.names.release(by);
      waiting.done();
      over.abort();
    }
  }

  /** Keep one account's own client from its file (`keepClientFile`, `ownAccounts.ts`). */
  async keepClient(
    kind: IntegrationKind,
    file: string,
    target?: IntegrationSignInTarget,
  ): Promise<IntegrationsView> {
    await keepClientFile(this.options.bindings, kind, file, target);
    return this.changed();
  }

  async answerOtherAccount(
    kind: IntegrationKind,
    add: boolean,
  ): Promise<{ id?: string; view: IntegrationsView }> {
    const id = await answerOtherAccount(this.options.bindings, kind, add);
    return { ...(id ? { id } : {}), view: this.changed() };
  }

  /** End the waiting sign-in, or only the attempt named (`BrowserSignInWait.cancel`). */
  cancelSignIn(attempt?: string): void {
    this.browserSignIn.cancel(attempt);
  }

  /**
   * Look for one of an integration's events since the cursor
   * (`IntegrationBinding.look`); with `connection`, only while the id
   * still stands for that connection.
   */
  async look(
    id: string,
    event: string,
    cursor: string | null,
    filter?: Record<string, string>,
    connection?: string,
    reader: IntegrationCaller = { kind: "firstmate" },
    /**
     * The rule's project, which Use on reads when its events reach the first
     * mate; a hold's rule reads its task's, and a panel keeps its own Allow.
     */
    project: string | null = null,
    rows?: Row[],
    /** Unfenced, for words that reach no model: Settings' Preview of a watch. */
    raw = false,
  ): Promise<IntegrationLook> {
    if (!(await this.keysReady())) throw new IntegrationRefusal(KEYS_NOT_READY_WORDS);
    const row = this.byId(id, rows);
    const view = this.viewOf(row);
    if (connection !== undefined && connection !== row.ref)
      throw new IntegrationRefusal(
        `${view.name} was removed or replaced since the rule was saved.`,
      );
    const outside = this.useOn.refused(
      reader,
      row,
      reader.kind === "firstmate" ? project : undefined,
    );
    if (outside) throw new IntegrationRefusal(outside.text);
    if (view.paused) throw new IntegrationRefusal(`${view.name} is paused.`);
    const names = (row.connection.events ?? []).map((spec) => spec.name);
    if (!row.binding.look || !names.includes(event))
      throw new IntegrationRefusal(
        names.length > 0
          ? `${view.name} has no event "${event}". Its events: ${names.join(", ")}.`
          : `${view.name} tells of nothing.`,
      );
    const fields = row.connection.events?.find((spec) => spec.name === event)?.filters ?? [];
    if (Object.keys(filter ?? {}).some((key) => !fields.some((field) => field.name === key)))
      throw new IntegrationRefusal("This event does not declare that filter.");
    const consent = event === ANSWER_CHANGED && this.watchConsent(row, event, filter);
    if (typeof consent === "object") throw new IntegrationRefusal(consent.off);
    const looking = row.binding.look(row.connection.id, event, cursor, filter);
    if (raw) return looking;
    // Why a look failed reaches the rule's notice, its row and the app's log, none kept by the day.
    const look = await looking.catch((error: unknown) => {
      if (error instanceof PlaceError && error.said && keptLabelOf(row)) throw new Error(error.own);
      throw error;
    });
    return fenceLook(this.options, row, event, look, reader);
  }

  /** A fresh fence for words anyone can write (`freshFence`). */
  private fence(label: string, reader: IntegrationCaller, noted = true): Fence {
    return freshFence(this.options, label, reader, noted);
  }

  /** Every label kept for a while, which the sweep and the delete reach. */
  kept(): KeptOutsideData[] {
    return keptOutsideKinds(this.options.bindings);
  }

  /**
   * The kept labels Settings names in its Data row: every kind's own, and a
   * connection's only while some connection fences under it (X's while an
   * X row is there), so nobody without X reads of X content.
   */
  keptShown(): KeptOutsideData[] {
    const fenced = new Set(this.rows().flatMap((row) => row.connection.fence ?? []));
    return keptOutsideKinds(this.options.bindings, fenced);
  }

  legacyCalls(): LegacyCalls[] {
    return [...legacyOutsideCalls(this.options.bindings, this.options.store), ...this.removedCalls];
  }

  /** True once every connection's keys are reachable (`KeysReady`). */
  private keysReady(): Promise<boolean> {
    return this.options.keysReady?.wait() ?? Promise.resolve(true);
  }

  /** Stop whatever a binding started, as the app quits. */
  async dispose(): Promise<void> {
    this.options.keysReady?.end();
    this.cancelSignIn();
    await Promise.all(this.options.bindings.map((binding) => binding.close?.()));
  }

  async editRuns(id: string, runs: string, expected?: string): Promise<IntegrationsView> {
    const row = this.byId(id);
    if (!row.binding.editRuns || !row.connection.canEditRuns)
      throw new IntegrationRefusal(m.integrationsMcpEditUnavailable());
    if (expected !== undefined && expected !== commandRevision(row))
      throw new IntegrationRefusal(m.integrationsMcpEditChanged());
    let saved: Row | undefined;
    await row.binding.editRuns(id, runs, (save) => {
      const ref = replaceCommand(this.options.store, row, save);
      const connection = row.binding.connections().find((entry) => entry.id === id);
      if (connection)
        saved = { ...row, connection, ref, settings: this.options.store.read()[id] ?? {} };
    });
    try {
      return this.changed();
    } catch (error) {
      if (!saved || !(error instanceof Error) || !("code" in error)) throw error;
      // A receipt must not replace a list or row a caller has read more recently.
      const revision = commandRevision(saved);
      return {
        integrations: [],
        addable: [],
        refreshPending: { id, name: this.names.rowName(saved), revision },
      };
    }
  }

  configure(id: string, patch: IntegrationSettingsPatch): IntegrationsView {
    const row = this.byId(id);
    const all = this.options.store.read();
    const next: IntegrationSettings = { ...(all[id] ?? {}) };
    if (patch.name !== undefined) {
      // A reset is a rename to the default name, checked the same way (INF-938).
      const name = patch.name ?? this.names.defaultName(row);
      assertNameFree(this.names, name, id);
      if (name === this.names.defaultName(row)) delete next.name;
      else next.name = name;
      delete next.renamed;
    }
    if (patch.paused !== undefined) {
      if (patch.paused) next.paused = true;
      else delete next.paused;
    }
    if (patch.actions) {
      const known = new Set(row.connection.actions.map((spec) => spec.name));
      const unknown = Object.keys(patch.actions).filter((name) => !known.has(name));
      if (unknown.length > 0)
        throw new IntegrationRefusal(
          `${this.viewOf(row).name} has no action ${unknown.join(", ")}. Its actions: ${[...known].join(", ")}.`,
        );
      const off = new Set(next.off ?? []);
      for (const [name, on] of Object.entries(patch.actions)) {
        const spec = row.connection.actions.find((entry) => entry.name === name);
        if (spec && on !== !off.has(name)) this.grant(row, spec, false);
        if (on) off.delete(name);
        else off.add(name);
      }
      if (off.size > 0) next.off = [...off].sort();
      else delete next.off;
    }
    if (patch.useOn !== undefined) this.useOn.save(row, patch.useOn);
    if (Object.keys(next).length > 0) all[id] = next;
    else delete all[id];
    this.options.store.write(all);
    const view = this.changed();
    // Only once the switch is saved, since a redrawn question reads it (`actionRule`).
    if (patch.actions) this.options.ruleChanged?.();
    return view;
  }

  /**
   * Forget the connection's sign-in and its settings, and for a kind that
   * keeps words from outside, what agents read through it. The binding first
   * tells the place to forget it where it can (Google's revocation), and
   * the row goes whatever the place answered.
   */
  async remove(id: string): Promise<IntegrationsView> {
    const row = this.byId(id);
    if (row.binding.panels)
      throw new IntegrationRefusal(
        // i18n-exempt: a refusal the first mate reads, which stays English
        `${this.names.rowName(row)} is one of the captain's own panels: it leaves this list when the panel is removed or offers nothing. Pause it here, or turn its actions off.`,
      );
    // Only the removed row's kind goes: another service's words keep their days.
    const label = row.binding.kept || row.connection.kept ? keptLabelOf(row) : undefined;
    const called = this.legacyCalls().filter((calls) => calls.label === label);
    try {
      await row.binding.remove(row.connection.id);
    } catch (error) {
      console.warn(
        `[integrations] ${id} could not be signed out where it lives; forgetting it here: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const all = this.options.store.read();
    if (all[id]) {
      delete all[id];
      this.options.store.write(all);
    }
    this.useOn.forget(id);
    // A connection added later under the same id is another one.
    const refs = this.options.store.connections();
    if (refs[id]) {
      delete refs[id];
      this.options.store.writeConnections(refs);
    }
    // A conversation in a turn is replaced once it pauses, so the row goes
    // without waiting for it.
    this.removedCalls.push(...called);
    if (label && this.options.deleteOutside)
      this.options
        .deleteOutside(label)
        .catch((error: unknown) =>
          console.warn(
            `[integrations] what agents read through ${id} could not be deleted: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
    return this.changed();
  }

  /**
   * The person's own panels there are now: whatever was kept for the
   * connection of one since deleted goes, its Always allow included, so a
   * panel made later under the same id starts at Asks you. One that only
   * stopped offering, or that is off, keeps what it had.
   */
  ownPanels(ids: readonly string[]): void {
    const standing = new Set(ids.map(panelConnectionId));
    const gone = Object.keys(this.options.store.connections()).filter(
      (id) => isPanelConnectionId(id) && !standing.has(id),
    );
    if (gone.length === 0) return;
    const settings = this.options.store.read();
    const refs = this.options.store.connections();
    for (const id of gone) {
      this.useOn.forget(id);
      delete settings[id];
      delete refs[id];
    }
    this.options.store.write(settings);
    this.options.store.writeConnections(refs);
    this.changed();
  }

  /** Ask the place now, and show its answer as the row's health. */
  async check(id: string): Promise<IntegrationsView> {
    const row = this.byId(id);
    await row.binding.check(row.connection.id);
    return this.changed();
  }

  /** Something a row reads changed (a sign-in, its health): push the whole view. */
  changed(): IntegrationsView {
    const view = this.view();
    this.options.push?.(view);
    return view;
  }

  private rows(): Row[] {
    const settings = this.options.store.read();
    const order = integrationKindSchema.options;
    const rows = [...this.options.bindings]
      .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
      .flatMap((binding) =>
        binding.connections().map((connection) => ({
          binding,
          connection,
          settings: settings[connection.id] ?? {},
          ref: "",
        })),
      );
    markShared(rows);
    this.names.repairNames(rows, settings);
    const away = reconcileRows(this.options.store, rows);
    this.yeses.prune(rows.map(yesRow), away);
    this.keeps.prune(rows.map((row) => row.ref));
    return rows;
  }

  /** What a panel's names can reach: never another panel (`IntegrationBinding.panels`). */
  private rowsForPanels(): Row[] {
    return this.rows().filter((row) => !row.binding.panels);
  }

  private viewOf(row: Row, reads = this.options.store.ruleReads()): IntegrationView {
    return {
      id: row.connection.id,
      kind: row.binding.kind,
      ...(row.connection.host ? { host: row.connection.host } : {}),
      name: this.names.rowName(row),
      ...(row.settings.renamed ? { renamed: row.settings.renamed } : {}),
      account: row.connection.account,
      health: row.connection.health,
      paused: row.settings.paused === true,
      ...(row.connection.runs !== undefined ? { runs: row.connection.runs } : {}),
      ...(row.connection.runsAt ? { runsAt: row.connection.runsAt } : {}),
      ...(row.connection.canEditRuns ? { runsRevision: commandRevision(row) } : {}),
      ...(row.connection.door ? { door: row.connection.door } : {}),
      ...(row.connection.signIn ? { signIn: true as const } : {}),
      ...(row.connection.firstSignIn ? { firstSignIn: true as const } : {}),
      ...(row.connection.held ? { held: row.connection.held } : {}),
      ...(row.connection.blocked ? { blocked: true as const } : {}),
      ...(row.connection.outOfCredits ? { outOfCredits: true as const } : {}),
      ...(row.connection.discord ? { discord: row.connection.discord } : {}),
      ...(row.binding.client ? { client: row.binding.client(row.connection.id) } : {}),
      ...(row.binding.asksItself ? { asker: row.binding.asksItself.name } : {}),
      groupRules: [...(reads.groupRules()[row.ref]?.allow ?? [])],
      ...this.useOn.view(row),
      ...(row.shared ? { several: true as const } : {}),
      actions: row.connection.actions.map((spec) => {
        const enabled = !row.settings.off?.includes(spec.name);
        const kept = this.keeps.keptFor(row.ref, spec.name, reads);
        return {
          name: spec.name,
          label: spec.label,
          effect: spec.effect,
          ...(spec.destructive ? { destructive: true as const } : {}),
          enabled,
          rule: integrationRule(this.allowed(row, spec, reads), enabled),
          ...(kept ? { placeKept: { asker: kept.asker, label: kept.label, at: kept.at } } : {}),
          ...(mcpToolDenied(this.mcpPolicy(), row.connection, spec)
            ? { blocked: true as const }
            : {}),
        };
      }),
      ...(row.connection.events?.length ? { events: row.connection.events.map(eventView) } : {}),
    };
  }

  /**
   * The row a caller means (docs/integrations.md, "Names"). A connection's
   * reference reaches only that connection, and one removed or replaced is
   * refused, never looked up again as a name. Anything else is a name or an
   * id in any case, reaching a row only when exactly one answers to it.
   */
  /**
   * `pinning` sets the service-name refusal aside for a saved panel's grants
   * (`PanelGrants.tieSaved`); a `caller` keeps every refusal here to the
   * connections whose Use on lets it reach them.
   */
  private find(
    name: string,
    rows: Row[] = this.rows(),
    pinning = false,
    caller?: IntegrationCaller,
  ): Row | IntegrationAnswer {
    const wanted = name.trim();
    if (CONNECTION_REF.test(wanted)) {
      const row = rows.find((entry) => entry.ref === wanted);
      if (row) return row;
      return {
        text: `No integration is connection ${wanted} now: it was removed or replaced. List the integrations again and use one's connection or name.`,
        refused: "invalid",
      };
    }
    const reaches = (row: Row) => !caller || !this.useOn.refused(caller, row);
    const shared = pinning ? undefined : sharedServiceRefusal(wanted, rows, this.names, reaches);
    if (shared) return shared;
    const key = this.names.nameKey(wanted);
    const matches = rows.filter(
      (row) => row.connection.id === key || this.names.nameKey(this.names.rowName(row)) === key,
    );
    const [only, ...more] = matches;
    if (!only) return unknownName(this.names, name, rows.filter(reaches));
    const meant = matches.filter(reaches);
    // With none in reach, the caller's own Use on check refuses the first.
    if (more.length === 0 || meant.length === 0) return only;
    return {
      text: `"${wanted}" could mean ${meant.map((row) => `${this.viewOf(row).name} (connection ${row.ref})`).join(" or ")}. Use one's connection.`,
      refused: "invalid",
    };
  }

  /** The administrator's MCP limits on this caller, or the home's with no caller. */
  private mcpPolicy(caller?: IntegrationCaller): McpPolicy {
    return this.options.mcpPolicy?.(caller) ?? NO_MCP_POLICY;
  }

  private byId(id: string, rows: Row[] = this.rows()): Row {
    const row = rows.find((entry) => entry.connection.id === id);
    if (!row) throw new IntegrationRefusal(unknownName(this.names, id, this.rows()).text);
    return row;
  }
}
