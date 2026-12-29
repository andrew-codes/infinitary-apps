import { randomUUID } from "node:crypto";
import { basename, join } from "node:path";
import { UseOnLeftOut } from "@shared/accountUseOn";
import { crewSpeedSchema } from "@shared/crewSpeed";
import * as m from "@shared/i18n/messages.generated";
import { NO_POLICY } from "@shared/managedPolicy";
import type { PlacedEvent, PlacedSpec, PlacedState, WorkOrderResponse } from "@shared/work";
import { heldCommandTool, READER_RECORD_REFUSALS } from "../axi/crewCommandTool";
import { splitAppCommands } from "../axi/servedAppCommands";
import { contractChange, listsChange } from "../connection/contractChanges";
import { containedOpen } from "../environments/containedOpen";
import { withTaskGitKey } from "../hostEnv";
import { crewmateBuild, crewmateContractStamp, crewmateResume } from "../orchestrator/crewSession";
import { CREWMATE_TOOLS } from "../pi/crewmateTaskTools";
import { sessionPolicy } from "../policy/sessionPolicy";
import { CREW_GUIDE_TOOL_NAME } from "../prompts/crewGuides";
import { sourceContext, sourceIdentity } from "../selfSource/resolve";
import { serveAnswerFiles } from "../session/answerFiles";
import { SESSION_COMPACTION } from "../session/compaction";
import {
  type ConversationFacts,
  CREWMATE_RETRIES,
  conversationBusy,
  type JobEnds,
} from "../session/conversationRules";
import { followCompletions } from "../session/followCompletions";
import {
  LOCAL_MACHINE_ID,
  type ModelSession,
  type SessionEvent,
  type SessionSpec,
} from "../session/session";
import { APP_TOOL_REQUESTS } from "../session/toolCrossing";
import { bindTools } from "../session/tools";
import { sameNames } from "../session/workRecovery";
import { withCommitName } from "../workspace/commitName";
import { conversationHostedTools } from "./besideHosted";
import { homeActionGate, homeCrewHooks } from "./homeActionGate";
import { heldAccountLeavesOut } from "./ownAccounts";
import { persistentThere } from "./persistentThere";
import type { SessionHostAsks } from "./sessionHostAsks";
import type { Held } from "./sessionHostHeld";
import type { SessionHostOptions } from "./sessionHostOptions";
import { messageOf, type SessionHostOutbox } from "./sessionHostOutbox";
import type { SessionHostSecrets } from "./sessionHostSecrets";
import { refuseSessionOpen } from "./sessionRefusals";
import { filesCommand, integrationsCommand, secretsCommand, toolCallbacks } from "./toolCallbacks";
import type { UpdateSaves } from "./updateSaves";

/** The crewmate tools a conversation here serves by asking its home: those declared in `WORK_TOOL_REQUESTS`. */
const FORWARDED_TOOLS = new Set<string>(Object.keys(APP_TOOL_REQUESTS));
/** The home answers what a bare task command shows (`task-command-facts.md`). */
const TASK_COMMAND_FACTS = contractChange("task-command-facts");

/**
 * An open that failed leaving no new conversation here, once any it began
 * was let go (`open-not-opened.md`); `cause` is why it failed.
 */
class NothingOpened extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "NothingOpened";
  }
}

/** What an open leans on of `SessionHost`, which holds the conversation from then on. */
type OpenHost = {
  readonly now: () => number;
  readonly outbox: Pick<SessionHostOutbox, "writeOut">;
  readonly jobEnds: Pick<JobEnds, "clientEnded" | "clientNamed">;
  readonly updates: Pick<UpdateSaves<Held>, "carriedOn" | "holding">;
  readonly home: SessionHostAsks;
  readonly secrets: Pick<SessionHostSecrets, "usesOf">;
  log(line: string): void;
  stopped(): boolean;
  homeTakesAntigravity(): boolean;
  facts(held: Held): ConversationFacts;
  stateOf(held: Held): PlacedState;
  record(held: Held, event: SessionEvent | PlacedEvent): void;
  recordJobs(held: Held, snapshot: boolean): void;
  releaseConversation(held: Held): Promise<void>;
  tellWorking(): void;
};

/**
 * How a `SessionHost` opens a task's conversation (docs/helper.md, "Holding a
 * conversation"): whether the one held answers the open or a new one replaces
 * it, and the session a new one runs in, built from the home's spec with this
 * computer's own folders, accounts and policy.
 */
export class SessionHostOpen {
  constructor(
    private readonly options: SessionHostOptions,
    private readonly host: OpenHost,
  ) {}

  /** Answers the home's open order (`inf:session:open`). */
  async answer(held: Held, spec: PlacedSpec): Promise<WorkOrderResponse<"inf:session:open">> {
    try {
      const state = await this.open(held, spec);
      return state ? { state } : { needsOpen: true };
    } catch (caught) {
      // One that left no new conversation here says so, when asked, so
      // the home may pass its model over (`open-not-opened.md`).
      if (spec.notOpened && caught instanceof NothingOpened)
        return caught.cause instanceof UseOnLeftOut
          ? { notOpened: caught.message, leftOut: true }
          : { notOpened: caught.message };
      throw caught instanceof NothingOpened ? caught.cause : caught;
    }
  }

  /**
   * Opens the task's conversation from `spec`. A `reattach` open keeps only
   * the conversation held, running or idle with the same contract, and
   * otherwise opens nothing and answers undefined, so the home routes the
   * new conversation first (`reattach-only-open.md`).
   */
  async open(held: Held, spec: PlacedSpec): Promise<PlacedState>;
  async open(held: Held, spec: PlacedSpec, reattach: boolean): Promise<PlacedState | undefined>;
  async open(
    held: Held,
    spec: PlacedSpec,
    reattach = spec.reattach === true,
  ): Promise<PlacedState | undefined> {
    if (held.state.closed)
      throw new Error("This task's conversation was closed here, so it opens no more.");
    if (
      (spec.binding.backend === "antigravity" || held.backend === "antigravity") &&
      !this.host.homeTakesAntigravity()
    ) {
      if (reattach) return undefined;
      throw new Error(m.commandHomeUpdate());
    }
    const localSource = await this.options.source?.();
    const sourceFacts = sourceContext(localSource, spec.homeSource);
    // This computer's build and the home's, which wrote the instructions (`crewmateBuild`).
    const build = crewmateBuild(localSource && sourceIdentity(localSource), spec.homeSource);
    if (this.host.stopped()) throw new Error("This computer is stopping.");
    held.speed = spec.speed === true;
    held.compaction = spec.compaction;
    held.approval = spec.approval;
    held.hooks = spec.hooks;
    if (held.opening) await held.opening;
    held.project = spec.binding.project;
    const excluded = await heldAccountLeavesOut(this.options.accounts, held);
    const moved = () => excluded || this.contractMoved(held, spec, sourceFacts, !reattach);
    if (held.session) {
      // An idle conversation whose named tools, instructions or model
      // changed, because the home reopened it for a contract this computer
      // now speaks or routed it off a model that left, or whose account's Use on here now leaves
      // its project out, lets go and opens again, so a version-gated tool arrives without a
      // restart here. A turn in progress keeps the tools it started with, and so does one its crewmate carries on by itself:
      // closing it would cut that turn and lose what it still sends, such
      // as a report waiting for the home. Its answer says it still streams,
      // and the home asks again once the turn ends (INF-2332). A reattach
      // keeps a held conversation on whatever model it runs, and answers it.
      // A fresh open never answers the one held: an idle one is let go of
      // and a new one opens, and one still in a turn opens nothing yet, so
      // the home asks again (`fresh-open.md`).
      if (spec.fresh && !reattach) {
        if (conversationBusy(this.host.facts(held)))
          throw new Error(
            "This task's conversation is still in a turn here, so its new one opens once that ends.",
          );
      } else if (conversationBusy(this.host.facts(held)) || !moved()) {
        this.host.recordJobs(held, true);
        return this.host.stateOf(held);
      }
      if (reattach) return undefined;
      await this.host.releaseConversation(held);
    } else if (reattach) return undefined;
    // Set while a conversation that began may still be held here.
    let lingering = false;
    let state: PlacedState | undefined;
    const opening = (async () => {
      // This computer's own policy, as it is at the open and at each turn, holds what the home
      // sent, the strictest winning (docs/managed-policy.md, "On every computer").
      const ownPolicy = () => this.options.policy?.() ?? NO_POLICY;
      const own = ownPolicy();
      refuseSessionOpen(spec, held.approval, own, this.options.homeChanges?.());
      const binding = await this.options.bind(spec.binding, spec.model);
      const factory = this.options.factories[binding.backend];
      if (!factory) throw new Error(`This computer holds no ${binding.backend} conversations.`);
      if (this.options.copies && !this.options.copies.has(held.task))
        throw new Error("This task has no working copy here yet.");
      const folders = this.options.tasks.ensure(held.task);
      // Read before the personal copy and the granted commands: it fails
      // closed, and only a failed factory.open below releases the personal
      // copy's reader.
      const commitName = await this.options.commitName?.(folders.work, held.task);
      const instructions = `${spec.instructions}\n${sourceFacts}`;
      // This computer's own policy adds to what the home read for the task:
      // with personal resources off here, neither the kept copy nor this
      // user's own home folder is read (docs/managed-policy.md).
      const personalResources =
        spec.personalResources === undefined
          ? undefined
          : spec.personalResources && !own.disablePersonalResources;
      const noClaudePluginSkills = spec.noClaudePluginSkills || own.disableClaudePluginSkills;
      const noRepositorySkills = spec.noRepositorySkills || own.disableRepositorySkills;
      const personal = personalResources
        ? this.options.personal?.forHome(this.options.homeChanges?.() ?? null)
        : undefined;
      // Pi records belong to this task's sessions folder, never a path a
      // home cached before an update. Claude's token is its session id.
      const token =
        spec.resume && binding.backend === "pi"
          ? join(folders.sessions, basename(spec.resume))
          : spec.resume;
      const resume = crewmateResume(token, binding.backend);
      // Its own browser, here beside its shell, when the home says it has
      // one, and its integrations and the files on the captain's other
      // computers, asked of the home, when it says it reaches them.
      // An unsafe data reader has no shell, so none of the commands that ride
      // it are granted (docs/agents-reach.md, "An unsafe data reader").
      const granted =
        !spec.fenced &&
        (spec.browser || spec.integrations || spec.load || spec.files || spec.secrets || spec.stops)
          ? this.options.commands?.grant(held.task, {
              browser: spec.browser === true,
              ...(spec.load ? { load: true } : {}),
              ...(spec.stops ? { stops: true, keeps: spec.keeps } : {}),
              ...(spec.integrations
                ? {
                    integrations: integrationsCommand(
                      this.host.home.asks(held),
                      this.options.homeChanges,
                    ),
                  }
                : {}),
              ...(spec.files ? { files: filesCommand(this.host.home.asks(held)) } : {}),
              ...(spec.secrets
                ? { secretsCatalog: secretsCommand(this.host.home.asks(held)) }
                : {}),
              // Its uses, decided by the home and run here (docs/secrets.md, "On a computer that runs work").
              ...(spec.secrets && spec.secretUses && this.options.secretRunsDir
                ? { secrets: this.host.secrets.usesOf(held, this.options.secretRunsDir, spec) }
                : {}),
            })
          : undefined;
      // The home's prompt names the app's tools as commands, run in the shell
      // through this computer's task channel, or, with no channel to carry them
      // and for an unsafe data reader, which has no shell, through a command
      // tool over them (docs/axi-commands.md, "With no task channel").
      const commandTool = spec.appCommandTool === true;
      if (!commandTool && (spec.appCommands !== true || spec.fenced))
        // i18n-exempt: read by a home on an older version, in its own log and its first mate's words
        throw new Error(
          "The computer where the first mate lives runs an older Infinitary, which serves a crewmate its tools in a way this computer no longer takes. Update Infinitary there.",
        );
      if (!commandTool && this.options.commands?.grantAppTools === undefined)
        throw new Error("This computer has no task channel to carry the app's commands.");
      const hosted = conversationHostedTools(this.options, spec, {
        ask: (channel, args) =>
          this.host.home.call(held, channel, { callId: randomUUID(), ...args }),
        log: (line) => this.host.log(line),
        ...{ taskId: held.task, binding, cwd: folders.work, taskFolder: folders.root },
      });
      // An answer too long to read whole is saved here, beside its shell.
      const bound = serveAnswerFiles(
        held.openReads.serve(
          bindTools(
            (
              this.options.tools ??
              CREWMATE_TOOLS.filter(
                (tool) =>
                  FORWARDED_TOOLS.has(tool.name) ||
                  hosted.runsHere(tool.name) ||
                  tool.name === CREW_GUIDE_TOOL_NAME,
              )
            ).filter((tool) => spec.tools.includes(tool.name)),
            {
              ...toolCallbacks(this.host.home.asks(held), folders, this.options),
              ...(granted?.browser ? { browser: granted.browser } : {}),
              ...hosted.callbacks,
              ...(spec.fenced ? { fenced: true as const } : {}),
              // Named in `spec.tools` only by a home whose prompt leaves the texts to it.
              guides: true,
            },
          ),
        ),
        folders.temp,
      );
      const split = splitAppCommands(bound);
      const appHome = listsChange(this.options.homeChanges?.(), TASK_COMMAND_FACTS)
        ? (command: string) => this.host.home.taskCommandFacts(held, command)
        : undefined;
      // A reader's answers reach it whole, since its fence refuses the temporary
      // folder, and its bare command shows no task state.
      const heldTool = commandTool
        ? heldCommandTool(
            {
              tools: split.commands,
              files: !spec.fenced,
              shell: !spec.fenced,
              ...(appHome && !spec.fenced ? { home: appHome } : {}),
              ...(spec.fenced ? { refused: READER_RECORD_REFUSALS } : {}),
            },
            folders.work,
          )
        : undefined;
      const carried = !heldTool
        ? []
        : spec.fenced
          ? [heldTool]
          : serveAnswerFiles([heldTool], folders.temp);
      const tools = [...split.kept, ...carried];
      // Grant the forwarded bound app tools to this computer's AxiChannel so
      // the bridged task commands work here too (panel tools stay home-only);
      // commands its command tool runs are granted to no shell.
      const appShell =
        !commandTool && split.commands.length > 0
          ? this.options.commands?.grantAppTools?.(held.task, split.commands, appHome)
          : undefined;
      // Its git reaches a code host only through this computer's endpoint,
      // with this task's own key (docs/forge.md, "Crew git through the app").
      const baseShell = spec.fenced
        ? (appShell ?? granted?.shell)
        : withTaskGitKey(appShell ?? granted?.shell, held.task);
      const sessionSpec: SessionSpec = {
        machine: LOCAL_MACHINE_ID,
        owner: held.task,
        cwd: folders.work,
        scratch: folders.temp,
        binding,
        ...(spec.model ? { model: spec.model } : {}),
        speed: {
          requested: async (model) =>
            held.speed
              ? crewSpeedSchema.parse(
                  await this.host.home.call(held, "inf:work:speed", {
                    callId: randomUUID(),
                    model: { provider: model.provider, id: model.id },
                  }),
                )
              : "standard",
          record: (model, selection) => {
            if (!held.speed) return;
            void this.host.home
              .call(held, "inf:work:speed-note", {
                callId: randomUUID(),
                model: { provider: model.provider, id: model.id },
                selection,
              })
              .catch((error: unknown) =>
                this.host.log(`speed could not be recorded: ${messageOf(error)}`),
              );
          },
        },
        ...(spec.persistent
          ? {
              persistent: persistentThere(
                (channel, fields) => this.host.home.call(held, channel, fields),
                (line) => this.host.log(line),
              ),
            }
          : {}),
        thinking: {
          level: spec.thinking.level,
          ...(spec.thinking.quick ? { quick: true } : {}),
        },
        instructions: { base: instructions },
        ...(spec.runbookSkills ? { runbookSkills: spec.runbookSkills } : {}),
        ...(personalResources !== undefined ? { personalResources } : {}),
        ...(personal ? { personalRoot: personal.root } : {}),
        ...(noClaudePluginSkills ? { noClaudePluginSkills: true as const } : {}),
        ...(noRepositorySkills ? { noRepositorySkills: true as const } : {}),
        projectFilesSkipped: (files) => {
          held.skippedProjectFiles = files;
        },
        builtins: "coding",
        // The fence this computer's own factories build, as the home's (`fenced-reader.md`).
        ...(spec.fenced ? { fenced: true as const } : {}),
        ...(spec.runsIn ? { runsIn: spec.runsIn } : {}),
        tools,
        ...(split.commands.length > 0 ? { appCommands: split.commands } : {}),
        ...(hosted.providerSearch !== undefined ? { providerSearch: hosted.providerSearch } : {}),
        ...(commitName
          ? { shell: withCommitName(baseShell, commitName) }
          : baseShell
            ? { shell: baseShell }
            : {}),
        ...(spec.load && granted ? { load: true } : {}),
        shape: {
          turns: "rolling",
          record: {
            dir: folders.sessions,
            ...(resume ? { resume } : {}),
            // Stamped here, on the tools this computer serves.
            stamp: crewmateContractStamp(instructions, tools, build),
          },
        },
        bounds: { request: { retries: spec.retries ?? CREWMATE_RETRIES } },
        compaction: () => held.compaction ?? SESSION_COMPACTION,
        approval: () => sessionPolicy({ approval: held.approval }, ownPolicy()).approval,
        ...homeCrewHooks(
          this.options.homeChanges?.(),
          held,
          this.options.personal?.root(),
          ownPolicy,
        ),
        ...homeActionGate(this.options.homeChanges?.(), (channel, fields, signal) =>
          this.host.home.call(held, channel, fields, signal),
        ),
      };
      held.skippedProjectFiles = undefined;
      let session: ModelSession;
      try {
        session = await factory.open(
          await containedOpen(this.options.environments, sessionSpec, [
            folders.evidence,
            folders.temp,
            folders.cardBodies,
            folders.sourceCards,
          ]),
        );
      } catch (caught) {
        personal?.release();
        throw caught;
      }
      // An open that fails once its conversation began lets it go, and says
      // it left nothing new here only once that let-go is over.
      try {
        if (this.host.stopped()) throw new Error("This computer is stopping.");
        held.session = session;
        held.releasePersonal = personal?.release;
        held.opened = {
          tools: spec.tools,
          instructions: spec.instructions,
          sourceContext: sourceFacts,
          browser: spec.browser === true,
          integrations: spec.integrations === true,
          load: spec.load === true,
          stops: spec.stops === true,
          files: spec.files === true,
          secrets: spec.secrets === true,
        };
        held.spec = spec;
        held.personal = personal?.held;
        held.backend = binding.backend;
        held.account = this.options.accounts?.of(binding);
        held.state = { ...held.state, account: held.account };
        this.host.outbox.writeOut(held);
        held.renewal = session.takeRenewal() ?? held.heldRenewal;
        held.heldRenewal = undefined;
        held.following = await followCompletions(
          session,
          (event) => {
            if (event.type !== "tool_observation") held.endPending?.();
            // Work was admitted on this home's major, which includes folds:
            // its crewmate's directions go again.
            if (event.type === "context_compacted") {
              this.host.record(held, {
                type: "context_compacted",
                ...(event.turn ? { turn: event.turn } : {}),
                ...(event.retry ? { retry: true as const } : {}),
              });
              return;
            }
            // A cut-off is a fact about the account that served the turn: this
            // computer's own, kept in its own store and never the home's.
            if (event.type === "turn_failed") {
              if (held.state.running) {
                held.state = { ...held.state, running: { ...held.state.running, failure: event } };
                this.host.outbox.writeOut(held);
              }
              if (event.cutOff && held.account)
                this.options.accounts?.noteCutOff(held.account, event.cutOff);
            }
            if (event.type === "background_work_changed") {
              // The home hears the count, as before; the tasks stay here.
              this.host.record(held, { type: "background_work_changed", count: event.count });
              // A client that ended (`count` unknown) took what it ran with it.
              if (event.count === undefined) this.host.jobEnds.clientEnded(held.task);
              else if (!held.state.closed)
                this.host.jobEnds.clientNamed(held.task, event.tasks, this.host.updates.holding);
              this.host.tellWorking();
              return;
            }
            // Cut by the save of a computer that is stopping: `close` ends it as interrupted.
            if (event.type === "continuation_ended" && this.host.stopped()) return;
            this.host.record(held, event);
            // A turn its crewmate carries on by itself while the save holds stops too.
            if (event.type === "continuation_started") this.host.updates.carriedOn(held);
          },
          this.host.now,
          // The work major includes owner-only completed-operation observations.
          true,
          join(folders.root, "completions.sqlite"),
        );
        if (this.host.stopped()) throw new Error("This computer is stopping.");
        this.host.recordJobs(held, true);
        state = this.host.stateOf(held);
      } catch (caught) {
        lingering = true;
        if (held.session === session) await this.host.releaseConversation(held);
        else {
          session.dispose();
          personal?.release();
        }
        lingering = false;
        throw caught;
      }
    })();
    held.opening = opening;
    try {
      await opening;
    } catch (caught) {
      throw lingering ? caught : new NothingOpened(caught);
    } finally {
      held.opening = null;
    }
    return state as PlacedState;
  }

  /**
   * Whether this open names tools or instructions the held conversation was
   * not opened with, a model it does not run, or an account of this computer's other
   * than the one it is bound to: the home routed it again off a model that
   * left every level, or off an account that does not serve it (docs/routing.md),
   * and an idle conversation opens again on the new one. Without
   * `withModel`, only the rest is compared.
   */
  private contractMoved(
    held: Held,
    spec: PlacedSpec,
    sourceFacts: string,
    withModel = true,
  ): boolean {
    const opened = held.opened;
    if (!opened) return false;
    const key = (model: { provider: string; id: string } | undefined) =>
      model ? `${model.provider}/${model.id}` : "";
    // The model the held conversation runs, as it says - one that says none
    // runs no model asked - when a model is asked; and the account it is
    // bound to, or none.
    const running = spec.model ? held.session?.modelRef() : held.spec?.model;
    return (
      (withModel &&
        (key(running) !== key(spec.model) ||
          (this.options.accounts !== undefined &&
            spec.binding.accountId !== undefined &&
            spec.binding.accountId !== held.account))) ||
      !sameNames(opened.tools, spec.tools) ||
      opened.instructions !== spec.instructions ||
      opened.sourceContext !== sourceFacts ||
      opened.browser !== (spec.browser === true) ||
      opened.integrations !== (spec.integrations === true) ||
      opened.load !== (spec.load === true) ||
      opened.stops !== (spec.stops === true) ||
      opened.files !== (spec.files === true) ||
      opened.secrets !== (spec.secrets === true)
    );
  }
}
