import { existsSync } from "node:fs";
import { join } from "node:path";
import { isCustomApiProvider } from "@shared/customApi";
import { COMPUTER, HOME } from "@shared/deviceNames";
import { isProgressTool } from "@shared/events";
import { said } from "@shared/i18n/said";
import { NO_POLICY } from "@shared/managedPolicy";
import { offeringKey, parseOfferingKey } from "@shared/modelSlots";
import type { InterruptEventData } from "@shared/provenance";
import {
  catalogEntry,
  isComingSoonProvider,
  isProviderOff,
  speedOfferFor,
} from "@shared/providers";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { isFolderRepair } from "@shared/routingPolicy";
import { savedRunsIn } from "@shared/runsIn";
import { type StayActor, StayRefused } from "@shared/stayDoors";
import { planOf, type TaskPlan } from "@shared/taskPlan";
import { renderSavedAppToolMentions } from "../axi/appToolWords";
import { computerBehind, contractChange } from "../connection/contractChanges";
import { containedOpen } from "../environments/containedOpen";
import { containedFolders, crewmateSessionsDir } from "../paths";
import { NeedsNewConversation, NothingOpenedThere } from "../placed/crewMachines";
import { parseAccountKey } from "../placed/placedAccounts";
import { PERSISTENT_REASONING, sameModel } from "../placed/placedSpecs";
import { runbooksUnder, sessionPolicy } from "../policy/sessionPolicy";
import { crewRunbookText, crewServing } from "../runbooks/runbooks";
import { compactionNow, SESSION_COMPACTION, summaryCompaction } from "../session/compaction";
import {
  type ConversationFacts,
  conversationWorking,
  keepsClient,
} from "../session/conversationRules";
import { conversationTurn } from "../session/conversationTurns";
import { OpenReads } from "../session/openReads";
import {
  LOCAL_MACHINE_ID,
  type ModelSession,
  type PersistentAsk,
  recordNameOf,
  type SessionBinding,
  type SessionEvent,
  type SessionFactory,
  type SessionResume,
  type SessionSpec,
} from "../session/session";
import { isFileToken, tokenFileName } from "../session/tokenFile";
import { INBOX_ATTEMPT_MAX, type InboxRow } from "../storage/inboxStore";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskService } from "../tasks/taskService";
import { provisionTaskTemp } from "../tasks/taskTemp";
import { withAppCommands } from "./crewAppCommands";
import type { CrewCore } from "./crewCore";
import { waitsForItsOpen } from "./crewFacts";
import { type FoldToTell, foldRecoveryText, foldTold, heardFold, returnedFold } from "./crewFolds";
import { CrewHandover } from "./crewHandover";
import { crewHostedTools } from "./crewHostedTools";
import type { InterruptSource, MoveTarget, TaskRuntime } from "./crewRuntime";
import {
  type CrewmateRestart,
  type CrewmateSpec,
  crewmateCopiesFiles,
  crewmateProcedureFor,
  crewmateRenewedNote,
  crewmateResumeToken,
  crewmateSessionSpec,
  isUnsavedConversation,
  unsavedConversation,
} from "./crewSession";
import { CrewStops } from "./crewStops";
import type { ResumeAccount } from "./crewSupervisorOptions";
import { CrewTurn } from "./crewTurn";
import { customConnectionGone } from "./customConnection";
import { notePersonalRead } from "./personalRead";
import { premiumWaitAt } from "./premiumHold";
import { keptOn, reopenedOn } from "./reopenedOn";
import { noteOpenedAt, openOnLane } from "./repairConversations";
import { foldStandingWords, restartStanding, rowsWithStanding } from "./restartStanding";
import { restBuilder } from "./restingBuilder";
import { noteSkippedProjectFiles } from "./skippedProjectFiles";
import { ModelWaitError, NotAcceptedError, notAccepted, OpenedNothingError } from "./taskMoves";
import { conversationRestartWake } from "./turnWakes";
import { accountLeftOut, boundLeftOutWait, openUnderApproval, sayLeftOutOnce } from "./useOnHold";

/** A story's card sections (`story-sections.md`). */
const STORY_SECTIONS = contractChange("story-sections");

/** A Codex crewmate's `web_search`, added by the Pi factory of the computer it runs on (`codex-web-search.md`). */
const CODEX_WEB_SEARCH = contractChange("codex-web-search");

/**
 * A crewmate's session and its conversation (docs/architecture.md section 2):
 * opening it and recording where it runs, reopening it to resume a task,
 * carrying a restart, interrupting and stopping it (`CrewStops`), letting it
 * go, and the hand-over doors that put files in its folder. Shares the crew's state
 * through `CrewCore`.
 */
/**
 * Whether a conversation's resume token names a conversation other than the
 * one `from` names: neither the same token nor the same record file. One
 * that names none is not shown to be another.
 */
function distinctFrom(token: string | undefined, from: string): boolean {
  return token !== undefined && token !== from && tokenFileName(token) !== tokenFileName(from);
}

/**
 * How long a Claude crewmate waits with nothing running before its client
 * process lets go (`letGoIdleClients`). Each waiting client holds about
 * 150 MB, which matters most when several finished crewmates wait at once;
 * most waits between turns outlast a minute, so the next message usually
 * waits for a client start, and the provider's hour-long cache outlasts
 * the wait.
 */
export const IDLE_CLIENT_MS = 60 * 1000;

/**
 * How often the idle-client job asks (`CrewWatch.startWatchdog`): a client
 * goes at most this long after `IDLE_CLIENT_MS`. A whole number of the
 * rest clock's steps (`REST_STEP_MS`), which wakes the process anyway.
 */
export const IDLE_CLIENT_LOOK_MS = 15 * 1000;

export class CrewSessions {
  /** Each task's conversation opening here now (`resumeTask`), which a plain resume joins. */
  private readonly resuming = new Map<string, Promise<TaskRuntime>>();
  private crewmateSeq = 0;
  /** Sessions let go of mid-turn, each until it is gone (`releaseSession`). */
  private readonly releasing = new Set<Promise<void>>();
  /**
   * What a reopened conversation writes once it is accepted (`carryRestart`):
   * its record, a renewal and a restart wake, never written for one let go.
   */
  private readonly carries = new WeakMap<ModelSession, () => void>();
  /** Tasks let go for Use on (`releaseLeftOut`): the wait is said once, if their reopen finds none. */
  readonly leftOutUnsaid = new Set<string>();

  private readonly handover: CrewHandover;
  private readonly stops: CrewStops;

  constructor(private readonly core: CrewCore) {
    this.handover = new CrewHandover(core, this);
    this.stops = new CrewStops(core, this);
  }

  /** The next crewmate's name: its number counts every crewmate opened since the app started. */
  nameCrewmate(): string {
    this.crewmateSeq += 1;
    return `crewmate ${this.crewmateSeq}`;
  }

  /** Sessions let go of mid-turn that are not gone yet: the quit waits for them. */
  releases(): Iterable<Promise<void>> {
    return this.releasing.values();
  }

  /**
   * Open a crewmate's session: its account's binding, the crewmate preset on
   * it, and the factory of that binding's backend. A recorded conversation
   * its backend cannot reopen (a token of another backend's shape) starts
   * fresh, and the task's timeline says so. `servedModel` is the model a
   * resumed conversation's record names ("provider/id"), so a task on
   * another computer binds the account there that served it at its start.
   * `movedTo` names the provider a moved task now runs on (INF-849): a
   * conversation that provider's client cannot reopen restarts as moved.
   */
  async openCrewmate(
    task: TaskRuntime,
    crewmate: CrewmateSpec,
    accountId: string | undefined,
    servedModel?: string,
    movedTo?: string,
    /** The start's last say, with the model the factory is about to receive; it throws to open nothing. */
    beforeOpen?: (model: SessionSpec["model"]) => void,
  ): Promise<ModelSession> {
    const binding =
      crewmate.machineId === LOCAL_MACHINE_ID
        ? await this.core.options.bind(accountId, crewmate.model?.provider)
        : await this.core.placement.placedBinding(
            crewmate.machineId,
            crewmate.model?.provider ?? this.core.options.router?.servedProvider(task.id),
            accountId,
            crewmate.model ?? (servedModel ? parseOfferingKey(servedModel) : undefined),
            task.id,
            crewmate.reattach,
          );
    const factories =
      crewmate.machineId === LOCAL_MACHINE_ID
        ? this.core.options.sessions
        : this.core.options.machines?.factories(crewmate.machineId);
    if (!factories) throw new Error("This task runs on another computer this app cannot reach.");
    const factory = factories[binding.backend];
    if (!factory) {
      throw new Error(`No backend is registered to serve account "${accountId ?? ""}".`);
    }
    noteOpenedAt(task, crewmate, accountId);
    return this.openBound(
      task,
      withAppCommands(this.core.options, crewmate),
      binding,
      factory,
      movedTo,
      beforeOpen,
    );
  }

  private async openBound(
    task: TaskRuntime,
    crewmate: CrewmateSpec,
    binding: SessionBinding,
    factory: SessionFactory,
    movedTo: string | undefined,
    beforeOpen: ((model: SessionSpec["model"]) => void) | undefined,
  ): Promise<ModelSession> {
    // Provision before the prompt is served, so a new folder is the app's.
    // A temp directory that already holds files is left on the old policy.
    if (crewmate.machineId === LOCAL_MACHINE_ID) {
      provisionTaskTemp(join(this.core.options.paths.crewmatesDir, task.id));
    }
    const briefed = {
      ...crewmate,
      ...(this.core.options.source ? { source: await this.core.options.source() } : {}),
      procedure: crewmateProcedureFor(
        this.core.options.tasks.policiesOf(this.core.options.tasks.get(task.id)),
      ),
      // Every crewmate is told the captain's computers and which one it runs on (INF-992).
      ...this.core.placement.computersFor(crewmate.machineId),
      // Its app reads here are answerable by the quiet check; there, that computer keeps its own.
      ...(crewmate.machineId === LOCAL_MACHINE_ID
        ? { openReads: task.openReads, onDisk: this.core.options.onDisk }
        : {}),
      // A bare command run through its command tool shows what the channel's would; a computer
      // that runs work builds its own, since a function does not cross to it.
      ...(crewmate.appCommandTool
        ? { appHome: (command: string) => this.core.toolHooks.appCommandHome(task.id, command) }
        : {}),
      ...(crewmate.machineId === LOCAL_MACHINE_ID ||
      this.core.options.machines?.listsChange?.(crewmate.machineId, CODEX_WEB_SEARCH)
        ? {}
        : { noAppSearch: true as const }),
      ...crewHostedTools(this.core.options, task.id, crewmate, binding),
    };
    const ownPolicy = () => this.core.options.policyOf?.(task.id) ?? NO_POLICY;
    const policy = ownPolicy();
    if (policy.disableRepositorySkills && !this.core.facts.isPersonalTask(task.id))
      Object.assign(briefed, { noRepositorySkills: true as const });
    task.backend = binding.backend;
    let runbookSkills: SessionSpec["runbookSkills"];
    let servedRunbooks: SessionSpec["runbooks"];
    if (this.core.options.runbooks) {
      await this.core.briefs.readProjectFiles(task.id);
      const served = this.core.options.runbooks.crew(
        this.core.briefs.runbookFacts(task.id, briefed.procedure, binding.backend),
        crewServing(policy, this.core.options.computerPolicyOf?.(task.id)),
      );
      servedRunbooks = runbooksUnder(served.served, policy);
      Object.assign(briefed, {
        runbookText: crewRunbookText(served),
      });
      runbookSkills = served.skills;
      // The host's wakes follow what this conversation was told (docs/forge.md,
      // "Comments on a pull request"); a task never told of one keeps no fact.
      const before = this.core.options.tasks.get(task.id)?.delivery?.servedWakes ?? [];
      if (before.join("\n") !== served.wakes.join("\n"))
        this.core.options.tasks.delivery.recordChangeEvidence(task.id, {
          servedWakes: served.wakes,
        });
      // A card section is asked of a crewmate only where its prepare_change
      // can give it: a computer before the sections' change refuses the field.
      const sectionAsks =
        crewmate.machineId === LOCAL_MACHINE_ID ||
        this.core.options.machines?.listsChange?.(crewmate.machineId, STORY_SECTIONS)
          ? served.sectionAsks
          : [];
      const told = this.core.options.tasks.get(task.id)?.delivery?.servedSectionAsks ?? [];
      if (JSON.stringify(told) !== JSON.stringify(sectionAsks))
        this.core.options.tasks.delivery.recordChangeEvidence(task.id, {
          servedSectionAsks: sectionAsks,
        });
    }
    const approvalMode = openUnderApproval(this.core, task, crewmate.machineId)?.mode;
    const served = approvalMode ? { ...briefed, approvalMode } : briefed;
    // Its computers paragraph rides its turns, which name the files command only where it has it.
    task.copiesFiles = crewmateCopiesFiles(served);
    const spec = this.core.options.sessionSpec
      ? this.core.options.sessionSpec(served, binding)
      : crewmateSessionSpec(this.core.options.paths, served, binding);
    // Its folders ride its turns, never its prompt, as its tools were bound to them.
    const { evidenceDir, tempDir, cardBodiesDir } = spec.callbacks ?? served;
    task.folders = { evidenceDir, tempDir, cardBodiesDir };
    if (
      spec.speed &&
      (binding.backend === "claude" || (spec.model && !speedOfferFor(spec.model.provider)))
    ) {
      const model = spec.model ?? { provider: "anthropic-claude", id: "This model" };
      const requested = await spec.speed.requested(model);
      if (requested !== "standard")
        spec.speed.record(model, {
          requested,
          sent: "standard",
          reason: "this model's provider does not offer that speed",
        });
      delete spec.speed;
    }
    // What an earlier conversation sent says nothing of this one.
    task.persistentSent = undefined;
    // A home ask answers at once; awaiting it anyway would let other work run inside the open.
    const persistentSettled = this.settlePersistent(spec, binding, crewmate.machineId);
    if (persistentSettled) await persistentSettled;
    // A fenced session's reads stop at its working copy, so skills staged
    // outside it would be offered and then refused.
    const optedIn = this.core.options.personalResourcesEnabled?.() === true;
    spec.personalResources = !spec.fenced && !policy.disablePersonalResources && optedIn;
    if (policy.disableClaudePluginSkills) spec.noClaudePluginSkills = true;
    const summaryPoint = this.core.options.summaryPoint;
    if (summaryPoint) {
      // Automatic stays the spec's own rule, read from what it was served.
      const automatic = compactionNow(spec.compaction) ?? SESSION_COMPACTION;
      spec.compaction = () => summaryCompaction(summaryPoint(), automatic);
    }
    const crewApproval = this.core.options.crewApproval;
    if (crewApproval)
      spec.approval = () =>
        sessionPolicy({ approval: crewApproval(crewmate.machineId) }, ownPolicy()).approval;
    if (runbookSkills && !spec.fenced) spec.runbookSkills = runbookSkills;
    if (servedRunbooks) spec.runbooks = servedRunbooks;
    // A reader runs no command, so nothing of it needs a container.
    const runsIn = savedRunsIn(this.core.options.tasks.get(task.id)?.runsIn);
    if (runsIn && !spec.fenced) spec.runsIn = runsIn;
    // A computer that runs work resolves its own (`SessionHost`); a fenced
    // session has no shell to commit from.
    const commitName = this.core.options.commitName;
    let opening = async () => spec;
    if (crewmate.machineId === LOCAL_MACHINE_ID && !spec.fenced) {
      spec.shell = await this.core.toolHooks.homeShell(task.id, spec, commitName);
      const { environments, paths } = this.core.options;
      opening = () => containedOpen(environments, spec, containedFolders(paths, task.id));
    }
    if (this.core.disposed()) throw new Error("This computer is stopping.");
    spec.projectFilesSkipped = (files) => noteSkippedProjectFiles(this.core, task.id, files);
    beforeOpen?.(spec.model);
    const session = await factory.open(await opening());
    if (spec.personalResources)
      await notePersonalRead(this.core, task.id, crewmate.machineId, !spec.noClaudePluginSkills);
    // Unopenable: the backend could not take the recorded conversation, or
    // it was asked to and opened another one instead - a Claude client with
    // no transcript for it, an Antigravity program that could not reopen it,
    // Pi with no file of that name where it opens (`recordedSession`).
    const asked = spec.shape.turns === "rolling" ? spec.shape.record.resume : undefined;
    const opened = crewmateResumeToken(session.resume());
    const unopenable =
      Boolean(crewmate.resumeToken) &&
      spec.shape.turns === "rolling" &&
      (!asked || (opened !== undefined && !sameConversation(asked, opened)));
    const carry = () =>
      this.carryRestart(
        task,
        crewmate.machineId,
        session,
        unopenable ? crewmate.resumeToken : undefined,
        movedTo,
      );
    // A reopen writes what replaced the earlier conversation only once the
    // task took this one (`acceptOpened`).
    if (crewmate.resumeToken) this.carries.set(session, carry);
    else carry();
    return session;
  }

  /** One association writer for starts, replacements, moves and completed turns. */
  recordCrewSession(
    task: TaskRuntime,
    session: ModelSession,
    began: string,
    machine = this.core.facts.machineOf(task.id),
  ): void {
    task.conversationBegan = began;
    const token = crewmateResumeToken(session.resume());
    if (!token) return;
    const folders =
      machine === LOCAL_MACHINE_ID
        ? { sessions: crewmateSessionsDir(this.core.options.paths, task.id) }
        : this.core.options.machines?.folders(machine, task.id);
    // A Claude or Antigravity token is not a path. Its durable copy belongs to the computer
    // running the session, not to this computer's copy of the transcript.
    const file = isFileToken(token)
      ? token
      : folders
        ? join(folders.sessions, `${recordNameOf(token)}.jsonl`)
        : undefined;
    if (!file) return;
    const model = session.modelRef();
    this.core.options.tasks.turns.setSessionFile(task.id, token, {
      file,
      computer:
        machine === LOCAL_MACHINE_ID
          ? HOME.the
          : (this.core.options.machines?.nameOf(machine) ?? `another ${COMPUTER.one}`),
      device_id: machine,
      provider: model?.provider ?? null,
      model: model?.id ?? null,
      account_id: task.accountId ?? null,
      began,
    });
  }

  /**
   * A conversation that replaced the task's earlier one: a Claude
   * conversation resumed under changed instructions renews as it opens -
   * here, or on its computer again after that computer restarted
   * (`placedReopened`) - or the earlier one, `unopenable`, could not be
   * reopened. A renewal is noted, and the record names the one it moved to
   * now, so a quit before its first turn ends does not reopen the earlier
   * one again; either way the lane keeps why, and the next turn serves it.
   */
  carryRestart(
    task: TaskRuntime,
    machine: string,
    session: ModelSession,
    unopenable?: string,
    movedTo?: string,
  ): void {
    const renewal = session.takeRenewal();
    if (renewal) {
      const line = crewmateRenewedNote(renewal);
      this.core.options.tasks.note(task.id, line.text, {
        news: false,
        data: {
          ...(line.said ? { said: line.said } : {}),
          conversation: {
            from: renewal.from,
            changed: [...renewal.changed],
            ...(renewal.parts ? { parts: { ...renewal.parts } } : {}),
          },
        },
      });
    } else if (unopenable) {
      this.core.options.tasks.note(
        task.id,
        movedTo
          ? said("recordNoteCrewMovedConversation", { computer: movedTo })
          : said("recordNoteCrewEarlierConversationUnopenable"),
        { news: true },
      );
    }
    const restart: CrewmateRestart | undefined =
      renewal ??
      (unopenable
        ? movedTo
          ? { from: unopenable, changed: "moved", to: movedTo }
          : { from: unopenable, changed: "unopenable" }
        : undefined);
    if (restart) {
      this.recordCrewSession(
        task,
        session,
        renewal ? "renewal" : movedTo ? "move" : "unopenable",
        machine,
      );
      this.recordRestart(task.id, task.key, machine, restart);
    }
  }

  /**
   * Persistent rides only a Pi conversation on an OpenAI model, on a
   * computer that sends it (docs/model-lists.md, "Persistent"). Anywhere
   * else a task that asks for it opens at Max, and the record says why. A
   * conversation that will send its first request at Persistent says so
   * from its open (`SessionSpec.persistent.opens`).
   */
  private settlePersistent(
    spec: SessionSpec,
    binding: SessionBinding,
    machine: string,
  ): Promise<void> | undefined {
    const policy = spec.persistent;
    if (!policy) return undefined;
    // i18n-exempt: a stand-in name in a task record note, which is English
    const model = spec.model ?? { provider: "anthropic-claude", id: "This model" };
    // i18n-exempt: a reason in a task record note, which is English as every speed reason is
    const instead =
      binding.backend !== "pi" || model.provider !== "openai-codex"
        ? "this model does not offer Persistent"
        : machine !== LOCAL_MACHINE_ID &&
            !this.core.options.machines?.listsChange?.(machine, PERSISTENT_REASONING)
          ? "the computer that runs it must be updated to send Persistent"
          : undefined;
    const settle = (ask: PersistentAsk): void => {
      if (instead) {
        if (ask)
          policy.record(model, {
            sent: "max",
            ...("until" in ask ? { until: ask.until } : {}),
            reason: instead,
          });
        delete spec.persistent;
        return;
      }
      if (ask && "until" in ask && ask.until > this.core.now() && spec.thinking.level === "max")
        policy.opens = true;
    };
    const asked = policy.ask(model);
    if (asked instanceof Promise) return asked.then(settle);
    settle(asked);
    return undefined;
  }

  /**
   * What a crewmate whose conversation replaced its task's earlier one is
   * told first, queued once on its lane: the brief its first turn served,
   * read back off the record (a review's without its review section, which
   * its current assignment carries, `refreshReview`), and where its earlier conversation's
   * transcript is saved on the computer it runs on. The turn that brings it
   * back serves the wake first, and a quit before that turn ends clean
   * still has the row.
   */
  private recordRestart(
    taskId: string,
    taskKey: string,
    machine: string,
    restart: CrewmateRestart,
  ): void {
    const record = this.core.options.tasks.get(taskId);
    const briefed = this.core.options.tasks
      .timeline(taskId)
      .filter((event) => event.kind === "briefed")
      .at(-1);
    const served = briefed ? this.core.options.tasks.servedBrief(briefed) : undefined;
    // A review's served brief opens with its review section (`mintBrief` puts the
    // task's prompt first), which names a version that may have moved: the
    // restarted turn serves it current (`refreshReview`), so the wake keeps only
    // the sections after it - the basis, the reviewed plan, policies - and the
    // reviewer reads each once.
    const prompt =
      record && this.core.reviewBuilderOf(record)
        ? renderSavedAppToolMentions(record.prompt)
        : undefined;
    const review = prompt !== undefined && served?.startsWith(prompt) === true;
    const brief = review ? served?.slice(prompt.length).trimStart() : served;
    const earlier = this.savedConversation(taskId, machine, restart.from);
    // Known here for a restart whose open may wait or fail, leaving the lane's sweep to serve it.
    // Any other cuts no work by itself, a move of an idle task included: `CrewLane` marks
    // the one whose work was stopped for it.
    const carriesOn = waitsForItsOpen(restart) && !this.core.options.tasks.turns.waitStands(taskId);
    this.core.options.inbox.enqueueWake(
      taskId,
      conversationRestartWake({
        restart,
        taskKey,
        ...(brief ? { brief } : {}),
        ...(review ? { reviewRest: true as const } : {}),
        ...(earlier ? { earlier } : {}),
        ...(carriesOn ? { carriesOn: true as const } : {}),
      }),
      "agent",
      taskId,
    );
  }

  /**
   * What a turn of the task tells of a fold, or undefined when there is none
   * to tell: a fold heard and not yet read, or, on a computer that cannot
   * say it folded, the possibility on every turn after the conversation's first.
   */
  foldToTell(task: TaskRuntime): string | undefined {
    const told = foldTold({
      fold: task.fold,
      conversation: task.session?.sessionId,
      foldsHeard: this.core.facts.foldsHeard(task.id),
      turnedIn: task.turnedIn,
    });
    if (!told) return undefined;
    const token = this.core.options.tasks.get(task.id)?.sessionFile;
    const saved = token
      ? this.savedConversation(task.id, this.core.facts.machineOf(task.id), token)
      : undefined;
    return foldRecoveryText({
      told,
      taskKey: task.key || task.id,
      ...(saved ? { saved } : {}),
      ...this.savedPlan(task.id),
      ...this.foldStanding(task.id, told),
    });
  }

  /**
   * The fold line `foldToTell` gives once the task's conversation opens, for
   * a task with none open: the open resumes the conversation its record
   * names, which has had turns and owes the fold no input told it
   * (`openResumed`), unless a waiting restart opens it fresh. A weighing of
   * the order that would carry a line counts it, as that order holds it.
   */
  foldToTellOnOpen(taskId: string): string | undefined {
    const record = this.core.options.tasks.get(taskId);
    const token = record?.sessionFile;
    if (!record || !token || this.waitingRestart(record)) return undefined;
    const told = foldTold({
      fold:
        this.core.options.tasks.turns.untoldFold(taskId) === token
          ? { conversation: token }
          : undefined,
      conversation: token,
      foldsHeard: this.core.facts.foldsHeard(taskId),
      turnedIn: token,
    });
    if (!told) return undefined;
    const saved = this.savedConversation(taskId, this.core.facts.machineOf(taskId), token);
    return foldRecoveryText({
      told,
      taskKey: record.key || taskId,
      ...(saved ? { saved } : {}),
      ...this.savedPlan(taskId),
      ...this.foldStanding(taskId, told),
    });
  }

  /** The list a fold line serves after it (`foldStandingWords`), read now. */
  private foldStanding(taskId: string, told: "folded" | "maybe"): { allowed?: string } {
    const allowed = foldStandingWords(
      told,
      restartStanding(this.core.options.tasks, this.core.options.tasks.get(taskId)),
    );
    return allowed ? { allowed } : {};
  }

  /** The task's saved plan for its fold line, when it has one. */
  private savedPlan(taskId: string): { plan?: { saved: TaskPlan; now: number } } {
    const saved = planOf(this.core.options.tasks.timeline(taskId));
    return saved ? { plan: { saved, now: this.core.now() } } : {};
  }

  /**
   * What the conversation holds of its folds after one of its session's
   * events (`crewFolds.ts`). A fold is kept on the task record by the
   * conversation's resume token until an input telling it is read, so a
   * reopen still tells it; one in a turn that goes on, or whose backend
   * cannot say, is steered into that turn at once.
   *
   * Pi folds and sends a refused request again once per input it reads
   * (`_overflowRecoveryAttempted`), and a steered line is such an input. A
   * line after each of its retry folds would let a turn that never fits fold
   * without end (#1509), so after one retry fold's line the next retry fold
   * is told on the next input, until the crewmate's own tool call shows a
   * reply got through.
   */
  hearFold(task: TaskRuntime, event: SessionEvent): void {
    if (event.type === "tool_start" && !isProgressTool(event.toolName))
      task.retryFoldSteered = undefined;
    const before = task.fold;
    task.fold = heardFold(before, event, task.session?.sessionId);
    if (task.fold === before) return;
    const token = this.core.options.tasks.get(task.id)?.sessionFile;
    if (event.type === "context_compacted") {
      if (token) this.core.options.tasks.turns.holdFold(task.id, token);
      if (event.turn !== undefined && !(event.retry && task.retryFoldSteered)) {
        if (event.retry) task.retryFoldSteered = true;
        this.core.steer.steerFold(task);
      }
    } else if (!task.fold) {
      task.foldSteer = undefined;
      if (token) this.core.options.tasks.turns.foldTold(task.id, token);
    }
  }

  /**
   * The prompt that told `told` came back unread: the next input tells that fold again, and the
   * record holds it again when a request had cleared it, so a reopen tells it too.
   */
  returnFold(task: TaskRuntime, told: FoldToTell): void {
    if (told.conversation !== task.session?.sessionId) return;
    const cleared = task.fold === undefined;
    task.fold = returnedFold(task.fold, told);
    const token = cleared ? this.core.options.tasks.get(task.id)?.sessionFile : undefined;
    if (token) this.core.options.tasks.turns.holdFold(task.id, token);
  }

  /**
   * Where the conversation `token` names is saved on the computer it runs
   * on, when that is known: on this Mac only once the file is there.
   */
  savedConversation(taskId: string, machine: string, token: string): string | undefined {
    if (isUnsavedConversation(token)) return undefined;
    // A Pi conversation's token is its file; a Claude or Antigravity one's
    // names the app's record in the task's sessions folder.
    const named = (dir: string) =>
      isFileToken(token) ? token : join(dir, `${recordNameOf(token)}.jsonl`);
    if (machine === LOCAL_MACHINE_ID) {
      const path = named(crewmateSessionsDir(this.core.options.paths, taskId));
      return existsSync(path) ? path : undefined;
    }
    const folders = this.core.options.machines?.folders(machine, taskId);
    return folders ? named(folders.sessions) : undefined;
  }

  /**
   * A restart that waited for a model (`ModelWaitError`), still on the lane:
   * its reason replaces the conversation the record still names, so the
   * open that follows starts fresh as that restart asked, after a relaunch
   * too. A row the delivery that opens it already claimed counts too, as no
   * crewmate is held to hold it otherwise.
   */
  private waitingRestart(record: TaskRecord): CrewmateRestart | undefined {
    if (!record.sessionFile) return undefined;
    const inbox = this.core.options.inbox;
    for (const row of [...inbox.allFor(record.id), ...inbox.inFlight(record.id)]) {
      const facts = row.facts;
      if (facts?.kind !== "conversation-restart") continue;
      const restart = facts.restart;
      if (waitsForItsOpen(restart) && restart.from === record.sessionFile) return restart;
    }
    return undefined;
  }

  /**
   * `rows` as the turn composed now serves them: each restart's row with the
   * task's list and policies read at this moment (`restartStanding`), so the
   * conversation that replaced the earlier one reads them after its brief.
   * The copies are never written back.
   */
  withStandingNow<Row extends Pick<InboxRow, "facts">>(
    taskId: string,
    rows: readonly Row[],
  ): Row[] {
    if (!rows.some((row) => row.facts?.kind === "conversation-restart")) return [...rows];
    return rowsWithStanding(
      rows,
      restartStanding(this.core.options.tasks, this.core.options.tasks.get(taskId)),
    );
  }

  /**
   * A renewed conversation's reason still waiting on the lane, claimed for
   * the turn about to start so it rides that turn and a clean end acks it.
   */
  claimConversationRestart(taskId: string, already: readonly number[]): InboxRow[] {
    const claimed = new Set(already);
    const leading = this.core.options.inbox
      .pending(taskId, this.core.now(), { maxAttempts: INBOX_ATTEMPT_MAX })
      .filter((row) => row.facts?.kind === "conversation-restart" && !claimed.has(row.id));
    if (leading.length === 0) return [];
    this.core.options.inbox.markDelivered(leading.map((row) => row.id));
    return this.withStandingNow(taskId, leading);
  }

  async cleanupFailedSpawn(task: TaskRuntime): Promise<void> {
    await task.unsubscribe?.();
    task.session?.dispose();
    this.core.tasks.delete(task.id);
    this.core.cards.deleteRowsForTask(task.id);
    if (this.core.options.tasks.get(task.id)) {
      this.core.options.tasks.archive.discardFailedSpawn(task.id);
    }
    if (task.workspace) {
      await this.core.options.workspace.removeTaskWorktree(task.workspace).catch(() => {});
    }
    this.core.cards.scheduleBroadcast();
    this.core.facts.broadcastCrewCounts();
  }

  deliverHandover(taskId: string, path: string, name: string, sha256: string) {
    return this.handover.deliverHandover(taskId, path, name, sha256);
  }

  outsideFileRefusal(taskId: string): string | undefined {
    return this.handover.outsideFileRefusal(taskId);
  }

  saveOutsideFile(taskId: string, name: string, bytes: Buffer) {
    return this.handover.saveOutsideFile(taskId, name, bytes);
  }

  /**
   * Delivers the files a task's reports handed on into another task's
   * hand-over folder on the computer it runs on (INF-992, direction B): a
   * verified local copy here, or the source-file order there, each 0600 in
   * its temporary folder, so it goes when that task closes. Answers the
   * words the steer carries: paths and sizes, never content.
   */
  async handFiles(fromTask: string, toTask: string): Promise<string> {
    return (await this.prepareHandFiles(fromTask, toTask)).copy();
  }

  prepareHandFiles(fromTask: string, toTask: string) {
    return this.handover.prepareHandFiles(fromTask, toTask);
  }

  handSource(fromTask: string) {
    return this.handover.handSource(fromTask);
  }

  /**
   * The provider a task was last routed to, when this build no longer
   * offers it (Cursor) or has it off for now (Antigravity). Its resume
   * token belongs to that provider's own client, so no backend here can
   * reopen the session.
   */
  retiredProviderOf(taskId: string): string | undefined {
    const provider = this.core.options.router?.servedProvider(taskId);
    return provider && isProviderOff(provider) ? provider : undefined;
  }

  /**
   * Reopen the session of an idle task left by a previous process, or of one
   * moving to another provider (`move`, INF-849): on the move's model and
   * account in the same working copy, resuming the same conversation when the
   * new backend can. With `restart`, a new conversation opens, told why and
   * where the earlier one is (docs/helper.md, "Moving a started task"). One
   * crewmate per task (INF-2556): a plain resume joins an open under way, or
   * returns the crewmate holding the conversation, since a computer that runs
   * work can ask for it (`adoptPlaced`) before answering a move's or a wake's
   * open, and two wakes after a restart each ask. A move or a restart waits
   * for an open under way, whose crewmate it let go (`openResumed`). A switch
   * to another model a quit kept from its turn's end runs first, opening the
   * conversation itself (docs/task-record.md). Every open passes the stay's
   * conversation door as `actor` (docs/helper/stay-holder.md): while
   * a move holds the stay it waits behind it or is refused (`StayRefused`),
   * as the actor's row says.
   */
  resumeTask(
    taskId: string,
    actor: StayActor,
    move?: MoveTarget,
    restart?: CrewmateRestart,
  ): Promise<TaskRuntime> {
    const replaces = move !== undefined || restart !== undefined;
    const opening = this.resuming.get(taskId);
    if (opening && !replaces) return opening;
    const live = this.core.tasks.get(taskId);
    if (!opening && !replaces && live?.session && !live.turn.closing) return Promise.resolve(live);
    const ran = replaces || live ? undefined : this.core.moves.switchBeforeOpen(taskId);
    if (ran) return ran.then(() => this.core.tasks.get(taskId) ?? this.resumeTask(taskId, actor));
    const stays = this.core.options.tasks.stays;
    const open = async (): Promise<TaskRuntime> => {
      for (;;) {
        // An open stay passes in this turn, so a switch to a named model on the first mate's
        // computer can register its crewmate before this returns; any other open waits on the way.
        const met = stays.door(taskId, actor);
        const door = met.kind === "wait" ? await stays.enter(taskId, actor) : met;
        if (door.kind !== "pass") throw new StayRefused(door);
        try {
          return await openOnLane(this.core, taskId, { move, restart }, (m, r) =>
            this.openResumed(taskId, actor, m, r),
          );
        } catch (caught) {
          // A move took the stay before the crewmate was registered: wait behind it, then open.
          if (!(caught instanceof StayRefused && caught.answer.kind === "wait")) throw caught;
        }
      }
    };
    const resuming = opening ? opening.then(open, open) : open();
    this.resuming.set(taskId, resuming);
    const opened = () => {
      if (this.resuming.get(taskId) === resuming) this.resuming.delete(taskId);
    };
    resuming.then(opened, opened);
    return resuming;
  }

  private async openResumed(
    taskId: string,
    actor: StayActor,
    move?: MoveTarget,
    restart?: CrewmateRestart,
    /** The computer answered that it holds no conversation to reattach to. */
    known = false,
  ): Promise<TaskRuntime> {
    const record = this.core.options.tasks.get(taskId);
    if (!record) throw new Error(`Unknown task "${taskId}".`);
    // One crewmate per task: one still here is never opened over (INF-2556).
    const held = this.core.tasks.get(record.id);
    if (held) {
      const state = !held.session
        ? " that is starting"
        : held.turn.closing
          ? " that is stopping"
          : "";
      throw new Error(`This task already has a crewmate${state}, so a second one is not opened.`);
    }
    // A committed move to another computer opens a new conversation there,
    // whichever path resumes it first (docs/helper.md, "Moving a started task").
    const moved = record.shape?.computer_move;
    const movedFrom = moved?.restartFrom;
    const fresh: CrewmateRestart | undefined =
      restart ??
      (move ? undefined : this.waitingRestart(record)) ??
      (!move && movedFrom !== undefined
        ? {
            from: movedFrom,
            changed: "computer",
            to: this.core.moves.computerName(this.core.moves.computerOf(record)),
            ...(moved?.joined ? { joined: true as const } : {}),
            ...(moved && !moved.away && !moved.joined
              ? {
                  // The crewmate now runs elsewhere, so the first mate's computer is never "this computer" to it.
                  left: {
                    ...(moved.from === RUNS_ON_THIS_MAC
                      ? { on: HOME.the, home: true as const }
                      : { on: this.core.moves.computerName(moved.from) }),
                    ...(record.runsIn ? { inContainer: true as const } : {}),
                  },
                }
              : {}),
            ...(moved?.away
              ? {
                  leftBehind: {
                    on: this.core.moves.computerName(moved.from),
                    head: moved.away.head,
                  },
                }
              : {}),
          }
        : undefined);
    if (!TaskService.canOpen(record) && !record.sessionFile) {
      throw new Error(`Task ${taskId} has no session to resume. Spawn a follow-up instead.`);
    }
    // A context or refusal restart is kept on its lane before anything can
    // fail, so a failure, a wait, a refusal or a quit before its new
    // conversation is accepted leaves the next open starting fresh too
    // (`waitingRestart`); one already there is not queued again.
    const restarting = fresh !== undefined && fresh.changed !== "computer";
    if (restarting && this.waitingRestart(record) === undefined)
      this.recordRestart(
        record.id,
        record.key || record.id,
        this.core.facts.machineOf(record.id),
        fresh,
      );
    const retired = this.retiredProviderOf(taskId);
    if (retired) throw new Error(retiredResumeText(taskId, retired));
    // A resume is an attachment point: re-check the recorded account and
    // move to a sibling (transcript intact) if it died or was removed.
    const previousProvider = this.core.options.router?.servedProvider(taskId);
    const custom = previousProvider && isCustomApiProvider(previousProvider);
    const machine = this.core.facts.machineOf(record.id);
    if (custom && (await customConnectionGone(this.core, record)))
      throw new Error(
        "This task’s custom connection was disconnected. It cannot resume on another server automatically.",
      );
    // A model that left every level routes again before a new conversation opens, wherever
    // it opens (docs/routing.md, "A model that left every level"); judged on a kept level's
    // model (`keptOn`); a move names its model. One that may reattach to a conversation open on its
    // computer waits for no model; its move is recorded only if that computer opens one anew.
    const moving = fresh?.changed === "computer";
    // A computer that opens only what it holds is asked that first, on the
    // model and backend it holds, and this routes only once it answers that
    // a new conversation is needed (`reattach-only-open.md`).
    // One holding a conversation this Mac refused opens anew instead.
    const refusedThere = this.core.moves.refusedThere(record.id);
    const reattaching =
      !known &&
      !move &&
      !fresh &&
      machine !== LOCAL_MACHINE_ID &&
      !refusedThere &&
      this.core.options.machines?.reattachOnly?.(machine) === true;
    // The record names no conversation and none is asked for there, so this opens the task's own
    // new one, never one a computer that runs work still holds.
    const unsaved = !record.sessionFile && !fresh && !reattaching;
    // An older computer's open may reattach to a conversation open there,
    // or open it again on the model it had: a removed model waits instead.
    const attach =
      !known &&
      !reattaching &&
      !unsaved &&
      !refusedThere &&
      machine !== LOCAL_MACHINE_ID &&
      !fresh &&
      this.core.options.machines?.conversationOpen?.(machine, record.id) === true;
    const routedAgain =
      move || reattaching
        ? undefined
        : await this.core.moves.routeAgainIfLeft(record.id, { machine, ownMove: moving, attach });
    if (routedAgain === "wait") {
      // A restart that waits for a model stays on the lane, so it opens
      // fresh once one can take it (`waitingRestart`).
      throw new ModelWaitError(this.core.moves.modelWaitWords(record.id));
    }
    // A stop, a quit, a close or another move - to another computer, or to
    // another model, which writes a newer routing choice - while this reopen
    // waited took the task: it registers and opens nothing for it.
    const choiceNow = () => {
      const routed = this.core.options.router?.servedChoice(record.id);
      return routed ? `${routed.model.provider}/${routed.model.id}` : undefined;
    };
    const chosen = choiceNow();
    const superseded = () => {
      const now = this.core.options.tasks.get(record.id);
      return (
        !now ||
        now.status === "done" ||
        now.status === "dropped" ||
        this.core.facts.machineOf(record.id) !== machine ||
        choiceNow() !== chosen
      );
    };
    if (routedAgain === "stale" || superseded())
      throw new Error("This task's crewmate was let go while its conversation opened.");
    const rerouted = routedAgain;
    const target = move ?? rerouted;
    // A resume keeps the account it last ran on while that one is healthy
    // and serves its model, by the one rule for every computer: here this
    // Mac's own, there that computer's own, which its binding names
    // (`AccountSelector.reselectForResume`), for a kept level's own model
    // (`keptOn`); no account of this Mac's is chosen for a task there.
    const local = machine === LOCAL_MACHINE_ID;
    const ranOn = local ? record.accountId : this.accountThere(machine, record.id);
    const kept = keptOn(this.core, record)?.model;
    const resumedOn = kept ? offeringKey(kept) : (chosen ?? record.model ?? undefined);
    // That computer is asked what it holds when it has said nothing since
    // this Mac started; until it says, the account it ran on stands, since
    // nothing there is known to have changed.
    const unsaid =
      !local &&
      !target &&
      (await this.core.options.machines?.signInsOf(machine).catch(() => null)) == null;
    const selecting = target
      ? { ...(target.accountId ? { accountId: target.accountId } : {}), changed: false }
      : (local && custom) || unsaid
        ? { ...(ranOn ? { accountId: ranOn } : {}), changed: false }
        : (this.core.options.accounts?.reselectForResume(
            record.id,
            ranOn ?? null,
            resumedOn ? parseOfferingKey(resumedOn) : undefined,
            local ? null : machine,
          ) ?? {
            ...(local && record.accountId ? { accountId: record.accountId } : {}),
            changed: false,
          });
    const attachment: ResumeAccount = selecting instanceof Promise ? await selecting : selecting;
    if (superseded())
      throw new Error("This task's crewmate was let go while its conversation opened.");
    // Use on: a reopen it left with no allowed account waits as a start would (`bindHere` there).
    const leftOut =
      attachment.leftOut || accountLeftOut(this.core, record.id, attachment.accountId);
    if (!target && leftOut) {
      const wait = boundLeftOutWait(this.core, record);
      sayLeftOutOnce(this.core, record);
      throw new ModelWaitError(wait.words, wait.said);
    }
    // On a computer that runs work, its working copy is there; this Mac holds none.
    // A folder repair that started above its missing folder resumes there (INF-572).
    const startedIn = isFolderRepair(record.shape?.in_place)
      ? record.shape.in_place.started_in
      : undefined;
    const cwd =
      machine === LOCAL_MACHINE_ID
        ? startedIn || record.worktreeDir || record.repoDir
        : this.core.options.machines?.folders(machine, record.id)?.work;
    if (cwd === undefined) throw new Error("The computer this task runs on is out of reach.");
    const crewmate = this.nameCrewmate();
    const task: TaskRuntime = {
      id: record.id,
      title: record.title,
      key: record.key || record.id,
      crewmate,
      ...(machine === LOCAL_MACHINE_ID
        ? {
            workspace: {
              taskId: record.id,
              // A live task has no worktree: its cwd is the workspace itself.
              cwd,
              branch: record.branch,
              repoDir: record.repoDir,
            },
          }
        : {}),
      currentTurnText: "",
      // The durable record remembers the last report across the restart.
      lastCompleteText: record.outcome ?? "",
      turn: new CrewTurn("idle"),
      ...(attachment.accountId ? { accountId: attachment.accountId } : {}),
      filedThisTurn: [],
      withdrawnThisTurn: [],
      lastEventAt: this.core.now(),
      turnStartedAt: this.core.now(),
      quietLevel: 0,
      wallClockEscalated: false,
      openCalls: new Map(),
      unreadSteers: [],
      queuedSteers: [],
      openReads: new OpenReads(this.core.now),
    };
    const livePersonal = this.core.facts.isPersonalTask(record.id)
      ? this.core.options.personal
      : undefined;
    const asked: Pick<CrewmateSpec, "model" | "thinkingLevel" | "quick"> = move
      ? {
          model: move.model,
          thinkingLevel: move.thinkingLevel,
          ...(move.quick ? { quick: true } : {}),
        }
      : rerouted
        ? {
            model: rerouted.model,
            thinkingLevel: rerouted.thinkingLevel,
            ...(rerouted.quick ? { quick: true } : {}),
          }
        : reopenedOn(this.core, record);
    // An open that may have opened a new conversation: all but one that
    // only reattaches to what is held there. A move's, and an older
    // computer's, which may reattach or open anew, are checked as new.
    const creation = !reattaching;
    // Asked again with nothing awaited before the crewmate is registered: this
    // open waited for its turn and its readings, and a move sees no crewmate
    // to wait for until then, so it may have taken the stay meanwhile.
    const door = this.core.options.tasks.stays.door(record.id, actor);
    if (door.kind !== "pass") throw new StayRefused(door);
    // One opened anew on a computer that runs work is marked refused there
    // before it is asked, so a quit or a failure before it is accepted
    // leaves nothing the next open reattaches to (`refusedThere`).
    if (creation) this.core.moves.refuseOpened(record.id, machine);
    // Register before opening the session: a resumed provider can carry on
    // with work of its own the moment it is back.
    this.core.tasks.set(record.id, task);
    let session: ModelSession;
    try {
      session = await this.openCrewmate(
        task,
        {
          taskId: record.id,
          machineId: machine,
          cwd,
          ...(fresh || move?.fresh || !record.sessionFile
            ? {}
            : { resumeToken: record.sessionFile }),
          ...(restarting || move?.fresh || unsaved ? { fresh: true } : {}),
          ...(reattaching ? { reattach: true } : {}),
          ...asked,
          ...this.core.toolHooks.crewmateHooks(task, livePersonal),
        },
        // A computer that runs work binds the account there routing chose.
        rerouted?.binding ?? attachment.accountId,
        record.model ?? undefined,
        target?.providerName,
        // An open that may make a new conversation - a restart, or a resume
        // whose transcript its backend cannot reopen - is a start of its own:
        // one on a part's named model now at premium without the ask waits
        // on its lane instead. Only a reattach to what is held there opens.
        creation
          ? (model) => {
              const wait = premiumWaitAt(this.core.options, record.id, model);
              if (wait) throw new ModelWaitError(wait.words, wait.said);
            }
          : undefined,
      );
    } catch (caught) {
      if (this.core.tasks.get(record.id) === task) this.core.tasks.delete(record.id);
      if (caught instanceof ModelWaitError) throw caught;
      // Its computer must be updated before it opens the conversation: the
      // task waits for that, its lane held, as for a turn it refused.
      const behind = computerBehind(caught);
      if (behind?.deviceId === machine && !superseded())
        this.core.updates.waitForUpdate(record.id, behind);
      // Nothing is held there: a new conversation opens, routed first.
      if (reattaching && caught instanceof NeedsNewConversation)
        return this.openResumed(taskId, actor, move, restart, true);
      // A routed open that surely opened nothing - it failed here, or its
      // computer answered that it left nothing new there - passes that model
      // and account over, and routes among the rest with no delivery spent.
      const nothing = machine === LOCAL_MACHINE_ID || caught instanceof NothingOpenedThere;
      if (rerouted && !superseded() && nothing) {
        rerouted.passOver();
        return this.openResumed(taskId, actor, move, restart, known);
      }
      if (superseded()) throw caught;
      // One on a model it keeps gives its work back unspent all the same.
      if (nothing) {
        const message = caught instanceof Error ? caught.message : String(caught);
        // After a Use on let-go, a computer's Use on refusal is the wait, said once in this home's words.
        if (caught instanceof NothingOpenedThere && caught.leftOut)
          sayLeftOutOnce(this.core, record);
        throw new OpenedNothingError(message, { cause: caught });
      }
      // Any other may have opened there - its computer went before it
      // answered, or its answer could not be read: what it may hold stays
      // refused until an open there is accepted, and no words went.
      throw notAccepted(caught);
    }
    await conversationTurn(record.id);
    // The conversation takes no words until it is accepted: no steer, lane
    // sweep or turn reaches it before (`task.session` is unset). One that is
    // not accepted, or whose check failed, is let go with its runtime.
    const refuse = () => {
      if (this.core.tasks.get(record.id) === task) this.core.tasks.delete(record.id);
      task.session = session;
      this.disposeSession(task);
    };
    let verdict: "committed" | "stale" | "again" | "elsewhere";
    try {
      if (
        creation &&
        machine !== LOCAL_MACHINE_ID &&
        fresh !== undefined &&
        fresh.changed !== "computer" &&
        !distinctFrom(crewmateResumeToken(session.resume()), fresh.from)
      ) {
        // A fresh restart that a computer that runs work, which may hold the
        // conversation it replaces, answered on that one - or on one it does
        // not name - takes no words, rerouted or not.
        this.core.moves.refuseOpened(record.id, machine);
        verdict = "elsewhere";
      } else if (rerouted) {
        // The move is recorded once the conversation opened on its model
        // and an account that serves it; any other open is let go, and the
        // task routes again or waits.
        const model = session.modelRef();
        const account = this.core.options.machines?.servingAccount(session);
        verdict = await rerouted.commit({
          ...(model ? { model } : {}),
          ...(account ? { account } : {}),
        });
      } else if (creation && !sameModel(session.modelRef(), asked.model)) {
        // One opened anew on another model than it asked takes no words.
        this.core.moves.refuseOpened(record.id, machine);
        verdict = "elsewhere";
      } else if (creation && !move && !(await this.core.moves.keepsModel(record.id, machine))) {
        // One opened anew on the model it had takes work only while a level
        // where it opened still holds that model, or the task names it: one
        // that left every level while it opened is let go, and the task
        // routes again. One reattached to, live there, is kept as it is.
        verdict = "again";
      } else verdict = "committed";
    } catch (caught) {
      // A check that could not finish accepted nothing: no words went.
      refuse();
      if (caught instanceof ModelWaitError || caught instanceof NotAcceptedError) throw caught;
      throw notAccepted(caught);
    }
    if (verdict !== "committed") {
      refuse();
      if (verdict === "again") return this.openResumed(taskId, actor, move, restart, known);
      if (verdict === "elsewhere") {
        throw new NotAcceptedError(
          "This task's conversation opened on another model or conversation than it asked, so it takes no words.",
        );
      }
      throw new Error("This task's crewmate was let go while its conversation opened.");
    }
    task.session = session;
    this.leftOutUnsaid.delete(record.id);
    this.core.moves.forgetUseOnWait(record.id);
    // A reopened conversation, not a renewed one, has had turns, and still
    // owes the fold the record says no input told it.
    if (
      !fresh &&
      record.sessionFile &&
      crewmateResumeToken(session.resume()) === record.sessionFile
    ) {
      task.turnedIn = session.sessionId;
      if (this.core.options.tasks.turns.untoldFold(record.id) === record.sessionFile)
        task.fold = { conversation: session.sessionId };
    }
    this.endIfLetGo(task);
    this.acceptOpened(session);
    // One restart still waiting on the lane already says it.
    const told = this.core.options.inbox
      .allFor(record.id)
      .some((row) => row.facts?.kind === "conversation-restart");
    if (unsaved && !told)
      this.carryRestart(
        task,
        machine,
        session,
        unsavedConversation(this.core.now()),
        target?.providerName,
      );
    this.core.moves.openedThere(record.id);
    // Every open reads the task's own effort: one that opened at an effort
    // change still waiting spends it, so the turn's end reopens nothing more.
    this.core.moves.efforts.opened(record.id, task);
    // A sibling account the resume moved to is written, and said, only
    // once the conversation on it was accepted. A move to another computer
    // binds an account there by its own choice, never because the one it
    // ran on failed, so that account is written and not said (INF-14952,
    // part C: a move is the app's own step).
    if (attachment.changed) {
      this.core.options.tasks.atomic(
        () => {
          attachment.record?.();
          this.core.options.tasks.placement.setAccountId(record.id, attachment.accountId ?? null);
        },
        () => attachment.selected?.(),
      );
      if (!moving) {
        const moved = attachment.accountId
          ? `moved to ${this.core.options.accounts?.labelOf(attachment.accountId, local ? null : machine) ?? "another account"}`
          : "continuing without a bound account";
        this.core.options.broadcastEvent({
          type: "firstmate_note",
          text: `Task "${record.title}" ${moved} - its previous account is no longer available.`,
          taskId: record.id,
        });
      }
    }
    task.unsubscribe = await this.core.toolHooks.follow(task, session);
    this.endIfLetGo(task);
    // A moved task's record names the conversation it opened now, so a quit
    // before its first turn ends reopens this one.
    this.recordCrewSession(
      task,
      session,
      task.conversationBegan ?? (target || fresh ? "move" : "resume"),
    );
    if (fresh) {
      // A context or refusal restart is already on its lane (`restarting`).
      if (!restarting) this.recordRestart(task.id, task.key, machine, fresh);
      if (fresh.changed === "context") task.contextRecovered = true;
    }
    const movedThere = this.core.options.tasks.get(record.id)?.shape?.computer_move;
    if (movedThere?.restartFrom !== undefined) {
      const { restartFrom: _told, ...rest } = movedThere;
      this.core.options.tasks.placement.setComputerMove(record.id, rest);
    }
    livePersonal?.beginLiveTask(record.id);
    // A conversation on another computer may be in a turn this Mac follows
    // from here (`continuation_started`), which is no idle boundary.
    if (!task.turn.busy) {
      this.core.options.tasks.turns.setActivity(record.id, "idle");
      // A resume that went idle is an idle boundary: the record's own clock
      // carries across the restart, and a record a quit interrupted mid-turn
      // starts one now.
      this.core.options.tasks.turns.markIdle(record.id);
    }
    this.core.facts.broadcastCrewCounts();
    return task;
  }

  /** Writes what a reopened conversation the task took replaced (`carries`). */
  private acceptOpened(session: ModelSession): void {
    const carry = this.carries.get(session);
    this.carries.delete(session);
    carry?.();
  }

  /**
   * An opening whose crewmate was let go while its conversation opened - a
   * move, a stop or a close took the task meanwhile - ends here: the session
   * it opened goes too, never left running with no task (INF-2556).
   */
  endIfLetGo(task: TaskRuntime): void {
    if (this.core.tasks.get(task.id) === task) return;
    this.disposeSession(task);
    throw new Error("This task's crewmate was let go while its conversation opened.");
  }

  interruptCrewmate(
    taskId: string,
    mode: "interrupt" | "cancel",
    source?: InterruptSource,
    closingSentence?: string,
  ): Promise<{ approvalEnded?: true }> {
    return this.stops.interruptCrewmate(taskId, mode, source, closingSentence);
  }

  recordInterrupt(
    taskId: string,
    mode: "interrupt" | "cancel",
    source: InterruptSource,
    effect: InterruptEventData["effect"],
    error?: string,
  ): boolean {
    return this.stops.recordInterrupt(taskId, mode, source, effect, error);
  }

  finish(task: TaskRuntime, status: "cancelled" | "failed", error?: string): void {
    this.stops.finish(task, status, error);
  }

  stopRuntime(taskId: string): Promise<void> | undefined {
    return this.stops.stopRuntime(taskId);
  }

  /**
   * Let go of a crewmate's session: the task stops hearing it and the
   * session is disposed. A turn it is still settling is owed to the usage
   * ledger - an interrupted Claude turn reports its tokens and cost only in
   * the result that arrives after the interrupt's round trip - so a
   * usage-only listener takes the task's place until the session is gone.
   * Only usage: the task is closing, and its state, feed and cards are not
   * the settling turn's to change. A turn that already settled was recorded
   * by the task's own subscriber and emits nothing more, so nothing is
   * counted twice. `ended` says the task itself stops or closes here.
   */
  releaseSession(runtime: TaskRuntime, ended = false): void {
    this.core.turns.turnOver(runtime.id);
    this.disposeSession(runtime, ended);
  }

  /** The session goes; a turn it is still settling is owed to the usage ledger (`releaseSession`). */
  private disposeSession(runtime: TaskRuntime, ended = false): void {
    const session = runtime.session;
    // A copy replaced by an update waits for every client to be gone, so
    // each conversation is written down before the new copy reads it. A
    // quit also waits for how each background task of the client ended.
    const ending = this.core.jobEnds.clientEnding(runtime.id);
    if (session && (session.isStreaming() || ending || this.core.updates.savedHere())) {
      const unsubscribe = session.subscribe((event) => {
        if (ending && event.type === "background_work_changed")
          this.core.jobEnds.clientNamed(runtime.id, event.tasks);
        if (event.type === "turn_end" || event.type === "tool_end") {
          if (event.usage) this.core.turns.recordUsage(runtime, event.usage);
          if (event.observed) this.core.turns.recordUsage(runtime, event.observed, true);
        }
      });
      const released: Promise<void> = session
        .closed()
        .catch(() => {})
        .then(() => {
          unsubscribe();
          this.releasing.delete(released);
        });
      this.releasing.add(released);
    }
    const following = runtime.unsubscribe?.();
    runtime.unsubscribe = undefined;
    // Its follower is gone, so the client's own end is never heard here: as
    // that end does (`CrewToolHooks.clientEnded`), a task that goes on is
    // told its client's background tasks ended, and one that stops or
    // closes has nobody waiting, so their rows go (`JobEnds`). A quit marked
    // them first (`CrewSupervisor.disposeAll`).
    if (ended || runtime.turn.closing) this.core.jobEnds.clientClosed(runtime.id);
    else this.core.jobEnds.clientEnded(runtime.id);
    if (following) {
      const released = following.finally(() => this.releasing.delete(released));
      this.releasing.add(released);
    }
    session?.dispose();
  }

  /**
   * A crewmate in a turn, opening, settling or moving, or with work of its
   * client's own still running: its conversation's files are not to be
   * written by anyone else now (`SavedOutsideData`).
   */
  conversationBusy(taskId: string): boolean {
    const runtime = this.core.tasks.get(taskId);
    if (this.core.moves.isMoving(taskId)) return true;
    if (!runtime) return false;
    return conversationWorking(this.facts(runtime));
  }

  /** What the home knows of a crewmate's conversation now; a runtime with no session is still opening one. */
  private facts(runtime: TaskRuntime): ConversationFacts {
    return {
      opening: !runtime.session,
      turn: runtime.turn.busy,
      streaming: runtime.session?.isStreaming() === true,
      clientTasks: this.core.jobEnds.clientTasks(runtime.id).size,
    };
  }

  /**
   * The idle tick (docs/claude-client.md, "A waiting client lets go"): a
   * Claude crewmate that has waited `IDLE_CLIENT_MS` with nothing of its
   * task running lets its client process go, and the crewmate stays - its
   * runtime, its conversation and what it was told - so its next message
   * reattaches the same conversation. Kept while a turn, an opening, a
   * move or a settle runs, while its client runs background work, while a
   * job of the task's runs in the app's runner and while a message waits
   * on its lane (a steer queued for the next turn is one of its rows). It
   * counts from the later of the turn's end and its last event: a turn can
   * settle well after its last event. Where the client runs on a computer
   * that runs work, that computer decides again from its live session
   * (`letGoIdle`).
   */
  letGoIdleClients(now: number): void {
    for (const runtime of this.core.tasks.values()) {
      if (!this.idleClient(runtime, now)) continue;
      const session = runtime.session as ModelSession;
      runtime.clientLetGo = true;
      const letGo = session.letGoIdle ? session.letGoIdle() : session.detach().then(() => true);
      void letGo
        .then((done) => {
          if (done) console.info(`[crew] let ${runtime.id}'s waiting client go`);
          // Kept there: the tick asks again once the computer's work is over.
          else if (this.core.tasks.get(runtime.id) === runtime) runtime.clientLetGo = undefined;
        })
        .catch((caught: unknown) => {
          runtime.clientLetGo = undefined;
          console.warn(`[crew] could not let ${runtime.id}'s waiting client go:`, caught);
        });
    }
  }

  private idleClient(runtime: TaskRuntime, now: number): boolean {
    const session = runtime.session;
    if (!session || runtime.clientLetGo || runtime.backend !== "claude") return false;
    if (now - Math.max(runtime.lastEventAt, runtime.turnEndedAt ?? 0) < IDLE_CLIENT_MS)
      return false;
    if (this.core.moves.isMoving(runtime.id)) return false;
    const options = this.core.options;
    return !keepsClient(
      {
        ...this.facts(runtime),
        jobs: (runtime.clientJobs ?? 0) + (options.hasRunningJobs?.(runtime.id) === true ? 1 : 0),
        waiting: options.inbox.hasDeliverable(runtime.id, INBOX_ATTEMPT_MAX) ? 1 : 0,
      },
      true,
    );
  }

  /** A live crewmate holds its conversation's files. */
  conversationHeld(taskId: string): boolean {
    return this.core.tasks.has(taskId) || this.core.moves.isMoving(taskId);
  }

  /**
   * Let go of an idle crewmate's session, as a move does, so a pass can
   * write its files again whole: its next delivery resumes it from them.
   * False while it is busy.
   */
  async releaseConversation(taskId: string): Promise<boolean> {
    if (this.conversationBusy(taskId)) return false;
    const runtime = this.core.tasks.get(taskId);
    if (!runtime) return true;
    this.releaseSession(runtime);
    this.core.tasks.delete(taskId);
    await runtime.session?.closed().catch(() => {});
    return true;
  }

  /** An approved change's builder rests while its approval waits (`restBuilder`, restingBuilder.ts). */
  restBuilder(taskId: string): Promise<boolean> {
    return restBuilder(this.core, taskId);
  }

  /** The computer's own account a task last ran on there, by its id there. */
  private accountThere(machine: string, taskId: string): string | undefined {
    const key = this.core.options.machines?.accountOf(machine, taskId);
    return key ? parseAccountKey(key)?.accountId : undefined;
  }

  /** Candidate credentials may replace a connection only between matching turns. */
  accountHasActiveTurns(accountId: string): boolean {
    return [...this.core.tasks.values()].some(
      (task) => task.accountId === accountId && (task.turn.busy || task.session?.isStreaming()),
    );
  }

  disconnectAccount(accountId: string): Promise<void> {
    return this.stops.disconnectAccount(accountId);
  }

  abort(taskId: string): Promise<void> {
    return this.stops.abort(taskId);
  }

  stopTasksOn(deviceId: string, boundMs?: number): Promise<void> {
    return this.stops.stopTasksOn(deviceId, boundMs);
  }
}

export function retiredResumeText(taskId: string, provider: string): string {
  if (isComingSoonProvider(provider))
    // i18n-exempt: served to the first mate, a model
    return `Task ${taskId} ran on ${catalogEntry(provider)?.name ?? provider}, which Infinitary has turned off for now, so its session cannot be resumed. Spawn a follow-up crewmate instead.`;
  return `Task ${taskId} ran on a subscription Infinitary no longer offers, so its session cannot be resumed. Spawn a follow-up crewmate instead.`;
}

/**
 * Whether `opened` is the conversation `asked` named. A Pi file is named by
 * its file name alone: a computer that runs work reopens it from its own
 * sessions folder (`SessionHostOpen`), whose path may differ from the
 * recorded one, and Pi names a new conversation's file anew.
 */
function sameConversation(asked: SessionResume, opened: string): boolean {
  if (asked.backend !== "pi") return opened === crewmateResumeToken(asked);
  return tokenFileName(opened) === tokenFileName(asked.sessionFile);
}
