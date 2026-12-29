import { englishOf, type Said, type SaidPart, said, saidPart } from "@shared/i18n/said";
import type { LeftoversReport } from "@shared/leftoverPrograms";
import { namesOffering, offeringKey, parseOfferingKey, type Slot } from "@shared/modelSlots";
import type { ModelSwitch, ModelSwitchView, SpentHold, SwitchOptions } from "@shared/modelSwitch";
import { resetWhen } from "@shared/modelWhy";
import { PROVIDER_CATALOG } from "@shared/providers";
import { servedModelKey, servedProviderOf } from "@shared/quota";
import { moveOutOfReach } from "@shared/recordBar";
import { levelDefaultReasoning, type WorkShape } from "@shared/routingPolicy";
import type { StayActor } from "@shared/stayDoors";
import type { MoveOptions, TaskView } from "@shared/tasks";
import { computerBehind } from "../connection/contractChanges";
import { formatServedLocalTime } from "../prompts/timeZone";
import type { PreparedRouteOptions, RoutePreview } from "../routing/router";
import { isDowngrade } from "../routing/routingEngine";
import { LOCAL_MACHINE_ID } from "../session/session";
import type { TaskRecord } from "../storage/taskRecords";
import { runQueuedTaskAccountSwitch, type SwitchMove, switchTaskAccount } from "./accountSwitch";
import { type ComputerMoveEligibility, moveHoldsLane } from "./computerMoveEligibility";
import { type AppMoveCheck, ComputerMoves, type ReadMoveOptions } from "./computerMoves";
import { briefCarriesPictures } from "./crewBrief";
import type { MoveAsk, MoveTarget, TaskRuntime } from "./crewRuntime";
import type { CrewmateSpec } from "./crewSession";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { EffortSwitches } from "./effortSwitches";
import { ModelReroutes, type ModelWaitCause } from "./modelReroutes";
import { moveAccount } from "./moveAccount";
import { ModelWaitError, NotAcceptedError, notAccepted, OpenedNothingError } from "./moveErrors";
import { repairShape } from "./repairLane";
import { reviewAvoids } from "./reviewAvoids";
import { describeStatus } from "./settleService";
import {
  askOf,
  carryOnAskedLine,
  modelSwitchedLine,
  noSwitchWaiting,
  spentMoveLine,
  switchAskedLine,
  switchChoice,
  switchedShape,
  switchKeptLine,
  whoAsked,
} from "./switchLines";
import {
  choiceKeptLine,
  keepsChoice,
  levelPart,
  slotPart,
  switchLevelOf,
  switchOptionsOf,
} from "./switchOptions";
import type { TaskPlacement } from "./taskPlacement";
import type { TypedWake } from "./wakes";

export {
  ModelWaitError,
  modelSwitchedLine,
  NotAcceptedError,
  notAccepted,
  OpenedNothingError,
  switchAskedLine,
  switchKeptLine,
};

const AUTO_OFF = "Automatic model choice is off, so the app cannot pick another model.";

export type { ReadDestination, ReadMoveOptions } from "./computerMoves";
export type { ModelWaitCause, OpenedOn, RerouteOutcome, RoutedAgain } from "./modelReroutes";

/** A move that does not go ahead, in words for its asker. */
type MoveRefusal = {
  refused: string;
  /** The refusal as a fact, for the Activity line a waiting carry-on's refusal writes. */
  said?: Said;
  already?: true;
  choice?: { provider: string; id: string };
};

/** What a carry-on move would do with a started task now (`TaskMoves.planCarryOn`). */
export type CarryOnPlan = {
  /** The level the task's newest routing row served, which the move keeps; absent when no row names one. */
  level?: Slot;
  /** The model it would carry on with, by its Settings name; absent when none can take it at its level. */
  moveTo?: string;
  /** It keeps its own model and conversation, on another account with room. */
  otherAccount?: true;
};

export type TaskMovesHost = {
  now(): number;
  /** Where each task runs: the computer a move names, read as Runs on reads it. */
  readonly placement: TaskPlacement;
  runtime(taskId: string): TaskRuntime | undefined;
  releaseSession(runtime: TaskRuntime): void;
  forgetRuntime(taskId: string): void;
  /** Opens the task's conversation, as `actor` passes its door (`StayActor`). */
  resumeTask(taskId: string, actor: StayActor, move?: MoveTarget): Promise<TaskRuntime>;
  /** Hand an idle crewmate what waits on its lane. */
  deliverPendingToTask(task: TaskRuntime): void;
  /** A lane's due rows go now, resuming the task if need be. */
  deliverLane(taskId: string): void;
  /** Where a task's crewmate runs: the computer that runs work its record names, or this Mac. */
  machineOf(taskId: string): string;
  /** The task's computer refused an order for it until it is updated (`CrewUpdates.waitsForUpdateThere`). */
  waitsForUpdate(taskId: string): boolean;
  isPersonalTask(taskId: string): boolean;
  /** The work shape a task is routed by. */
  queuedShape(record: TaskRecord): WorkShape;
  /** When work the crewmate's client started on its own began running, if it still runs. */
  clientJobStart(taskId: string): number | undefined;
  /** The background tasks the task's Claude client runs on this Mac now. */
  clientTaskCount(taskId: string): number;
  /** A model by its Settings name. */
  modelName(model: { provider: string; id: string }): string;
  beingUpdated(deviceId: string): boolean;
  /** Something holds the task's lane now (`CrewFacts.laneHeld`), so it takes no new turn. */
  laneHeld(taskId: string): boolean;
  /** The spent allowance holding the task's lane now (`CrewFacts.spentHold`). */
  spentHold(taskId: string): SpentHold | undefined;
  /** The account the started task is bound to on its computer, by `accountKeyOn`. */
  boundAccount(taskId: string): string | undefined;
  /** The task's account refused this model, and it has not answered there since (`RefusedModels`). */
  modelRefused(taskId: string, model: { provider: string; id: string }): boolean;
  clearSignInCard(taskId: string): void;
  /** The app is quitting: no move starts now. */
  disposed(): boolean;
  broadcastCrewCounts(): void;
  /** The record's Switch now: the Crewmate tab's Stop, keeping a kept merge approval. */
  stopForSwitch(taskId: string): Promise<{ ok: boolean; text?: string }>;
  /**
   * Hand a reopened crewmate what waits on its lane, or else a turn that carries on its work.
   * A held lane (a cost limit, an update, a computer out of reach) takes no new turn.
   */
  carryOn(task: TaskRuntime): void;
  /** Wakes the first mate with a typed fact about the task (`FirstmateHooks.notifyOp`). */
  tellFirstmate(taskId: string, wake: TypedWake): void;
};

/**
 * A started task's moves (docs/helper.md, "Moving a started task"; INF-849):
 * to another provider between turns, and to another computer at a safe
 * pause, with its key, branch, working copy and record kept, and each
 * standing move driven one step further on the shared tick.
 *
 * The moves to another computer live in `ComputerMoves`, which it builds;
 * callers reach them through the public methods it keeps.
 */
export class TaskMoves {
  /** Tasks moving to another provider now (INF-849). */
  private readonly moving = new Set<string>();
  /**
   * Each switch to another model running now, by task (`runMove`): a second
   * ask to run it joins this one, and the record reads Switching model
   * until it reopened on the new model.
   */
  private readonly switches = new Map<string, { run: Promise<void>; view: ModelSwitchView }>();
  /** Switches the record's Switch now asked, whose work carries on once reopened (`switchNowAsked`). */
  private readonly carrying = new Set<string>();
  /** A waiting carry-on move whose account way runs now (`carryOnWaiting`). */
  private readonly carriedOn = new Map<string, Promise<void>>();
  private readonly computers: ComputerMoves;
  readonly eligibility: ComputerMoveEligibility;
  private readonly reroutes: ModelReroutes;
  /** Changes of a started task's effort (`EffortSwitches`), sharing `moving` and `carrying`. */
  readonly efforts: EffortSwitches;

  constructor(
    private readonly options: CrewSupervisorOptions,
    private readonly host: TaskMovesHost,
  ) {
    this.computers = new ComputerMoves(options, host, {
      switchingModel: (id) => this.moving.has(id) || this.switches.has(id),
      waitsForModel: (id) => this.waitsForModel(id),
    });
    this.eligibility = this.computers.eligibility;
    this.reroutes = new ModelReroutes(options, {
      machineOf: (id) => host.machineOf(id),
      queuedShape: (record) => host.queuedShape(record),
      modelName: (model) => host.modelName(model),
      disposed: () => host.disposed(),
      isMoving: (id) => this.isMoving(id),
      servedThere: (machine, id, fresh) => this.servedThere(machine, id, fresh),
      providerName: (provider) => this.providerName(provider),
      computerName: (id) => this.computerName(id),
      refuseOpened: (id, machine) => this.refuseOpened(id, machine),
    });
    this.efforts = new EffortSwitches({
      options,
      host,
      moving: this.moving,
      carrying: this.carrying,
      otherMove: (id) =>
        this.moving.has(id) || this.switches.has(id) || this.stayRefuses(id, "effort-switch"),
      providerName: (provider) => this.providerName(provider),
    });
  }

  private servedThere(machine: string, taskId: string, fresh = false) {
    return this.options.machines?.served(machine, fresh, taskId);
  }

  /**
   * What a task routes among where it runs: on a computer that runs work,
   * that computer's own sign-ins, never this Mac's (docs/helper.md, "Its own
   * sign-ins"), where one that has said nothing of them serves an empty pool.
   */
  private async poolWhere(taskId: string) {
    const machine = this.host.machineOf(taskId);
    return machine === LOCAL_MACHINE_ID ? undefined : await this.servedThere(machine, taskId);
  }

  /** The account a new model takes: on another computer its own account binds when it reopens, and the comparison is recorded. */
  private async accountWhere(taskId: string, model: { provider: string; id: string }) {
    const machine = this.host.machineOf(taskId);
    const there = machine === LOCAL_MACHINE_ID ? null : machine;
    const pick = await moveAccount(this.options.accounts, taskId, model, undefined, there);
    return { pick, accountId: there ? undefined : pick?.accountId };
  }

  /**
   * Whether `actor`'s door refuses it now: the stay is not open, or the move
   * that landed has not opened its new conversation yet (`moveHoldsLane`).
   */
  stayRefuses(taskId: string, actor: StayActor): boolean {
    const record = this.options.tasks.get(taskId);
    if (this.options.tasks.stays.door(taskId, actor).kind !== "pass") return true;
    return moveHoldsLane(record?.shape?.computer_move, false);
  }

  isMoving(taskId: string): boolean {
    return this.moving.has(taskId) || this.computers.isCrossing(taskId);
  }

  isCrossing(taskId: string): boolean {
    return this.computers.isCrossing(taskId);
  }

  /** Every move operation still writing, for the quit to wait on. */
  operations(): Iterable<Promise<void>> {
    return this.computers.operations();
  }

  /**
   * The effort a move or a reopen asks for on `model` at `level`: the
   * captain's word on the task, else the model's Settings choice, else the
   * level's default.
   */
  private effortFor(
    record: TaskRecord,
    model: { provider: string; id: string },
    level: Slot,
  ): NonNullable<CrewmateSpec["thinkingLevel"]> {
    return (
      record.shape?.override_reasoning ??
      this.options.router?.reasoningChoice(model, level) ??
      levelDefaultReasoning(level)
    );
  }

  /** A provider as the captain names it, for words outside the move. */
  providerLabel(provider: string): string {
    return this.providerName(provider);
  }

  private providerName(provider: string): string {
    return PROVIDER_CATALOG.find((entry) => entry.id === provider)?.name ?? provider;
  }

  private signedInWhere(taskId: string): string {
    const machine = this.host.machineOf(taskId);
    return machine === LOCAL_MACHINE_ID
      ? "signed-in provider"
      : `provider signed in on ${this.computerName(machine)}`;
  }

  private offerGone(
    plan: { record: TaskRecord; choice: { provider: string; id: string } },
    ask: MoveAsk,
  ): string | undefined {
    if (!ask.offered || offeringKey(plan.choice) === ask.offered) return undefined;
    const handle = `${plan.record.key || plan.record.id} "${plan.record.title}"`;
    return `${handle} did not move: the app would now pick ${this.host.modelName(plan.choice)}, not the model its card offered.`;
  }

  /**
   * Where a move would take a started task now (INF-849): the router's
   * evaluation for its own shape, with its current provider left out - or
   * the model named, as R0 pins one - never recorded. A task on a computer
   * that runs work is routed among that computer's own sign-ins. A task
   * whose brief carries the captain's pictures moves only to a model that
   * reads them (docs/routing.md, "Pictures"). A refusal is text: a task not
   * started or closed, one whose computer is out of reach, none that serves.
   */
  async planMove(taskId: string, model?: string, level?: Slot, mode?: "carry-on" | "off-refused") {
    const source = this.modelMoveSource(taskId);
    if ("refused" in source) {
      const refusal: MoveRefusal = source;
      return refusal;
    }
    const prepared = await this.prepareMoveRoute(taskId, source.record);
    return this.preparedMove(
      taskId,
      {
        model,
        level,
        ...(mode === "carry-on" ? { carryOn: true as const } : {}),
        ...(mode === "off-refused" ? { offRefused: true as const } : {}),
      },
      prepared && { ...prepared, taskId },
    );
  }

  /**
   * The route options every move of a started task prepares: the sign-ins
   * where it runs, pictures its brief carries, and for a review the rule R9
   * placement away from its builder's provider, as a reopen and an account
   * switch prepare it (docs/routing.md, "Which model reviews"). The router keeps
   * a named model on R0 whatever this placement says.
   */
  private async prepareMoveRoute(taskId: string, record: TaskRecord) {
    const router = this.options.router;
    if (!router) return undefined;
    const pool = await this.poolWhere(taskId);
    const images = briefCarriesPictures(this.options.tasks, taskId, record.shape ?? undefined);
    const shape = this.host.queuedShape(record);
    return router.prepare({
      ...(pool ? { pool } : {}),
      ...reviewAvoids(router, { shape, parentId: record.parentId }),
      images,
    });
  }

  /** What the record's model menu lists for a started task (`switchOptionsOf`); a refusal is text. */
  async switchOptions(taskId: string): Promise<SwitchOptions> {
    const source = this.modelMoveSource(taskId);
    if ("refused" in source) return { ok: false, text: source.refused };
    const { record } = source;
    const router = this.options.router;
    const prepared = await this.prepareMoveRoute(taskId, record);
    if (!router || !prepared) return { ok: false, text: AUTO_OFF };
    const options = { ...prepared, taskId };
    const { override_model_id: _named, ...shape } = this.host.queuedShape(record);
    return switchOptionsOf({
      record,
      shape,
      router,
      prepared: options,
      pickAt: (level) => this.preparedMove(taskId, { level }, options).choice,
      modelName: (model) => this.host.modelName(model),
      providerName: (provider) => this.providerName(provider),
    });
  }

  /**
   * Where a repair of an approved change opens (INF-10951 part 2,
   * `repairLane.ts`): the router's choice for the task's shape as a grounded
   * fix (rule R6), the captain's named model, premium ask and escalation
   * floor still winning, among the sign-ins where the task runs. The choice
   * is recorded as the task's newest routing row, and the record names its
   * model and account, before the fresh conversation opens on it. Undefined
   * when nothing routes here (automatic choice off, or no model serves the
   * level): the repair then opens on the level the task's newest routing
   * names, as a reopen would.
   */
  async planRepair(taskId: string): Promise<MoveTarget | undefined> {
    const router = this.options.router;
    const record = this.options.tasks.get(taskId);
    if (!router || !record) return undefined;
    const pool = await this.poolWhere(taskId);
    const images = briefCarriesPictures(this.options.tasks, taskId, record.shape ?? undefined);
    return router.inOrder(async () => {
      const current = this.options.tasks.get(taskId);
      if (!current || current.status !== "active") return undefined;
      const prepared = await router.prepare({ ...(pool ? { pool } : {}), images });
      const shape = repairShape(this.host.queuedShape(current), taskId);
      const preview = router.preview(current.prompt, shape, { ...prepared, taskId });
      const choice = preview.result.choice;
      if (!choice || preview.requiresReasoningWait) return undefined;
      const model = { provider: choice.provider, id: choice.id };
      const { pick, accountId } = await this.accountWhere(taskId, model);
      this.options.tasks.atomic(
        () => {
          pick?.record();
          router.commit(taskId, preview);
          this.options.tasks.placement.recordConversation(taskId, {
            model,
            accountId: accountId ?? null,
          });
        },
        () => pick?.selected(),
      );
      const level = preview.result.servedBucket ?? preview.result.bucket;
      return {
        model,
        ...(accountId ? { accountId } : {}),
        thinkingLevel: this.effortFor(current, model, level),
        providerName: this.providerName(model.provider),
        fresh: true as const,
      };
    });
  }

  /** The record's switch to a named model or a Difficulty level, its Switch now, or with null its Keep. */
  async switchModel(
    taskId: string,
    to: { model?: string; level?: Slot } | "now" | null,
  ): Promise<Answer> {
    if (to === null) return this.keepModel(taskId, "captain");
    if (to === "now") return this.switchNowAsked(taskId);
    const { model, level } = to;
    return this.requestMove(taskId, {
      by: "captain",
      ...(model ? { model } : {}),
      ...(level ? { level } : {}),
    });
  }

  /** The record's Change now for a waiting change of effort, or with null its Keep (`EffortSwitches`). */
  switchEffort(taskId: string, to: "now" | null): Promise<Answer> | Answer {
    return to === "now" ? this.efforts.now(taskId) : this.efforts.keep(taskId, "captain");
  }

  /**
   * The record's Switch now, the captain's choice: the running turn ends as
   * the Crewmate tab's Stop ends it, keeping a kept merge approval, the
   * waiting switch runs at that turn's end, and the work carries on on the
   * new model (`carrying`). With no turn running, the switch runs at once.
   */
  private async switchNowAsked(taskId: string): Promise<Answer> {
    const record = this.options.tasks.get(taskId);
    if (!record) return { ok: false, text: `Unknown task "${taskId}".` };
    const handle = `${record.key || record.id} "${record.title}"`;
    const ok = { ok: true as const, text: `${handle} switches once its turn ends.` };
    if (this.switches.has(taskId) || this.carriedOn.has(taskId)) return ok;
    if (!record.shape?.model_switch) return { ok: false, text: noSwitchWaiting(handle) };
    this.carrying.add(taskId);
    if (this.host.runtime(taskId)?.turn.busy) {
      const stopped = await this.host.stopForSwitch(taskId);
      if (stopped.ok) return ok;
      this.carrying.delete(taskId);
      return { ok: false, text: stopped.text || noSwitchWaiting(handle) };
    }
    void this.runWaitingSwitch(taskId);
    return ok;
  }

  async requestMove(taskId: string, asked: MoveAsk): Promise<Answer> {
    const ranOut = asked.carryOn ? this.host.spentHold(taskId) : undefined;
    const ask: MoveAsk = ranOut ? { ...asked, ranOut } : asked;
    const to = ask.carryOn ? this.carryOnTarget(taskId) : undefined;
    if (to && this.host.runtime(taskId)?.turn.busy) return this.carryOnAfterTurn(taskId, ask);
    if (to) {
      const switched = await this.carryOnAccount(taskId, ask, to);
      if (switched.ok) return switched;
    }
    return this.requestPreparedMove(taskId, ask, await this.planAsked(taskId, ask));
  }

  /**
   * A carry-on move asked mid-turn whose account way has an account now:
   * it waits on the record as any switch does, so a quit keeps it, and its
   * run then tries both ways again (`runWaitingSwitch`).
   */
  private carryOnAfterTurn(taskId: string, ask: MoveAsk): Answer {
    const record = this.options.tasks.get(taskId);
    // i18n-exempt: a carry-on move's answer, served only to the first mate as a tool answer (docs/i18n.md, "What stays English")
    if (!record) return { ok: false, text: `Unknown task "${taskId}".` };
    const handle = `${record.key || record.id} "${record.title}"`;
    // i18n-exempt: a carry-on move's answer, served only to the first mate as a tool answer (docs/i18n.md, "What stays English")
    if (this.alreadyMoving(taskId)) return { ok: false, text: `${handle} is already moving.` };
    this.waitForTurn(taskId, ask, undefined);
    // i18n-exempt: a carry-on move's answer, served only to the first mate as a tool answer (docs/i18n.md, "What stays English")
    return { ok: true, text: `${handle} carries on at its level once its crewmate's turn ends.` };
  }

  /**
   * What a carry-on move would do now, by its own two ways in its own order
   * (`requestMove`), changing nothing: what a wake offers and what the move
   * then does are one rule.
   */
  async planCarryOn(taskId: string): Promise<CarryOnPlan> {
    const routed = this.options.router?.servedChoice(taskId);
    const level = routed ? { level: routed.slot } : {};
    if ("refused" in this.modelMoveSource(taskId)) return level;
    if (routed && this.carryOnTarget(taskId))
      return { ...level, moveTo: this.host.modelName(routed.model), otherAccount: true };
    const plan = await this.planMove(taskId, undefined, undefined, "carry-on");
    return "refused" in plan ? level : { ...level, moveTo: this.host.modelName(plan.choice) };
  }

  private planAsked(taskId: string, ask: MoveAsk) {
    const mode = ask.carryOn ? "carry-on" : ask.offRefused ? "off-refused" : undefined;
    return this.planMove(taskId, ask.model, ask.level, mode);
  }

  /**
   * A carry-on move's first way (docs/task-record.md, "Carrying on at the
   * same level"): another account of the provider the task's newest routing
   * row chose, serving that model now with room. Undefined when none does,
   * so the move routes the task's own shape instead.
   */
  private carryOnTarget(taskId: string): string | undefined {
    const routed = this.options.router?.servedChoice(taskId);
    const from = this.host.boundAccount(taskId);
    if (!routed || !from) return undefined;
    return this.options.accounts?.runOutTarget?.(
      taskId,
      routed.model.provider,
      from,
      routed.model.id,
    );
  }

  /** The account way itself, on the same model and conversation (`switchAccount`), as the asker's move. */
  private async carryOnAccount(
    taskId: string,
    ask: MoveAsk,
    to: string,
    deliver = true,
  ): Promise<Answer> {
    const asked = {
      by: ask.by,
      ...(ask.keepCrashHold ? { keepCrashHold: true as const } : {}),
      ...(ask.ranOut ? { ranOut: ask.ranOut } : {}),
    };
    const switched = await this.switchAccount(taskId, to, {
      asked,
      ...(deliver ? {} : { deliver: false as const }),
    });
    return { ok: switched.ok, text: englishOf(switched.said) };
  }

  /**
   * A carry-on move waiting on the record runs: the account way first, and
   * routing when it finds no account or its switch is refused. Joined while
   * its account way runs, so a second boundary never starts another.
   */
  private carryOnWaiting(taskId: string, ask: MoveAsk, waitingAt: number, deliver: boolean) {
    const run = (async () => {
      const to = this.carryOnTarget(taskId);
      if (to) {
        // Switch now's work carries on once reopened, as `switchNow` carries it.
        const carries = this.carrying.has(taskId);
        const switched = await this.carryOnAccount(taskId, ask, to, deliver && !carries);
        if (switched.ok) {
          this.carrying.delete(taskId);
          const now = this.options.tasks.get(taskId)?.shape?.model_switch;
          if (now?.at === waitingAt) this.options.tasks.placement.setModelSwitch(taskId, null);
          const resumed = this.host.runtime(taskId);
          if (carries && resumed) this.host.carryOn(resumed);
          return;
        }
      }
      await this.runMove(taskId, ask, deliver);
    })();
    this.carriedOn.set(taskId, run);
    const ended = () => {
      if (this.carriedOn.get(taskId) === run) this.carriedOn.delete(taskId);
    };
    run.then(ended, ended);
    return run;
  }

  private modelMoveSource(taskId: string): { record: TaskRecord } | { refused: string } {
    const record = this.options.tasks.get(taskId);
    if (!record) return { refused: `Unknown task "${taskId}".` };
    const handle = `${record.key || record.id} "${record.title}"`;
    if (record.kind !== "work" || record.status !== "active")
      return { refused: `${handle} is ${describeStatus(record)}; only started work moves.` };
    const machine = this.host.machineOf(taskId);
    // Its conversation reopens there on the new model, so that computer must be in reach.
    if (machine !== LOCAL_MACHINE_ID && this.options.machines?.ready(machine, taskId) !== true)
      return {
        refused: `${handle} stays where it runs: ${moveOutOfReach(this.computerName(machine))}`,
      };
    return { record };
  }

  private preparedMove(
    taskId: string,
    asked: {
      model?: string | undefined;
      level?: Slot | undefined;
      carryOn?: true;
      offRefused?: true;
    },
    prepared: PreparedRouteOptions | undefined,
  ):
    | MoveRefusal
    | {
        record: TaskRecord;
        from: string | undefined;
        preview: RoutePreview;
        choice: { provider: string; id: string };
      } {
    const source = this.modelMoveSource(taskId);
    if ("refused" in source) return source;
    const { record } = source;
    const handle = `${record.key || record.id} "${record.title}"`;
    const router = this.options.router;
    const from =
      router?.servedProvider(taskId) ??
      (record.model ? parseOfferingKey(record.model).provider || undefined : undefined);
    const { model, level, carryOn } = asked;
    // A carry-on move routes the task's own shape where it runs, so a spent
    // allowance is passed over as any start passes over it, and keeps the
    // level its newest routing row served.
    const routed = carryOn ? router?.servedChoice(taskId) : undefined;
    const kept = routed?.slot;
    // The hold is the fact: the model it holds never takes the task again,
    // whatever its account's reading still shows or its one model's limit is.
    const held = routed && this.host.spentHold(taskId) ? offeringKey(routed.model) : undefined;
    // Routing reads no hold on one model, so a carry-on passes over each model
    // whose accounts hold it: its lane would be held again at once.
    const free = (model: { provider: string; id: string }) =>
      offeringKey(model) !== held &&
      this.options.accounts?.onlyHeld?.(taskId, model.provider, model.id, record.deviceId) !== true;
    if (carryOn && router && !kept)
      return {
        // i18n-exempt: the first mate's tool answer, which stays English; Activity shows `said` (docs/i18n.md, "What stays English")
        refused: `${handle} has no level on its record to carry on at.`,
        said: said("crewmateCarryOnNoLevel", { task: handle }),
      };
    const routes = model !== undefined || level !== undefined || carryOn === true;
    if (!routes && !from)
      return { refused: `${handle} has no provider on its record to move off.` };
    const { override_model_id: _named, ...shape } = this.host.queuedShape(record);
    const previewed = (among: Partial<PreparedRouteOptions>) =>
      router && prepared
        ? router.preview(record.prompt, switchedShape(shape, asked), { ...prepared, ...among })
        : undefined;
    let preview = previewed({
      ...(routes || !from ? {} : { withoutProvider: from }),
      ...(carryOn ? { only: free } : {}),
    });
    // Another model of the provider it is on comes last: an account that
    // refused one model of its plan may refuse the next for the same reason.
    if (asked.offRefused && preview && !preview.result.choice)
      preview = previewed({
        only: (model) =>
          servedProviderOf(model.provider) === from &&
          servedModelKey(model) !== record.model &&
          !this.host.modelRefused(taskId, model),
      });
    if (!preview) return { refused: AUTO_OFF };
    const choice = preview.result.choice;
    if (carryOn && kept) {
      const served = preview.result.servedBucket ?? preview.result.bucket;
      if (!choice || isDowngrade(kept, served)) return this.carryOnRefused(taskId, handle, kept);
    }
    const named = choice && model ? (preview.named?.served ?? namesOffering(model, choice)) : true;
    if (!choice || !named)
      return {
        refused: model
          ? `${model} cannot take ${handle} now, so it stays where it runs.`
          : level
            ? `No model for ${level} work can take ${handle} now, so it stays where it runs.`
            : `No other ${this.signedInWhere(taskId)} can take ${handle} now, so it stays on ${this.providerName(from ?? "")}.`,
      };
    if (record.model === offeringKey(choice))
      return {
        refused: `${handle} already runs on ${offeringKey(choice)}.`,
        already: true,
        choice,
      };
    return { record, from, preview, choice: { provider: choice.provider, id: choice.id } };
  }

  /** A carry-on move that found nothing at the task's level: it waits, and the words name the reset. */
  private carryOnRefused(
    taskId: string,
    handle: string,
    level: Slot,
  ): { refused: string; said: Said } {
    const reset = this.host.spentHold(taskId)?.resetsAt;
    // i18n-exempt: the first mate's tool answer, which stays English; Activity shows `said` (docs/i18n.md, "What stays English")
    const when =
      reset !== undefined
        ? `its allowance resets at ${formatServedLocalTime(reset)}`
        : "its allowance's reset is not known";
    const task = handle;
    return {
      // i18n-exempt: the first mate's tool answer, which stays English; Activity shows `said` (docs/i18n.md, "What stays English")
      refused: `No model for ${level} work can take ${handle} now, so it stays where it runs and ${when}.`,
      said:
        reset !== undefined
          ? said("crewmateCarryOnWaitsReset", {
              level: slotPart(level),
              task,
              // A weekly or monthly reset names its day, so it never reads as today's.
              time: resetWhen(reset, this.host.now()),
            })
          : said("crewmateCarryOnWaitsResetUnknown", { level: slotPart(level), task }),
    };
  }

  /**
   * Move a started task to another provider (INF-849): the sign-in card's
   * Move, update_task's model on started work, or the record's switch. It
   * keeps its key, branch, working copy and record. A crewmate mid-turn
   * switches once that turn ends, and is never cut short: the switch waits
   * on the record (`model_switch`), so a quit keeps it, and a new ask
   * replaces it. An ask for the model it already runs on ends a switch
   * waiting, as Keep does. A refusal is text and changes nothing.
   */
  private requestPreparedMove(
    taskId: string,
    ask: MoveAsk,
    plan: Awaited<ReturnType<TaskMoves["planMove"]>>,
  ): Answer {
    if ("refused" in plan) {
      const kept = "already" in plan && ask.by === "captain" && this.keepChoice(taskId, ask);
      if (kept) return kept;
      if ("already" in plan && this.options.tasks.get(taskId)?.shape?.model_switch)
        return this.keepModel(taskId, ask.by);
      return { ok: false, text: plan.refused };
    }
    const { record, from, choice } = plan;
    const handle = `${record.key || record.id} "${record.title}"`;
    if (ask.from && from !== ask.from)
      return { ok: false, text: `${handle} already moved off ${this.providerName(ask.from)}.` };
    const gone = this.offerGone(plan, ask);
    if (gone) return { ok: false, text: gone };
    if (this.alreadyMoving(taskId)) return { ok: false, text: `${handle} is already moving.` };
    const to = `${this.host.modelName(choice)} on ${this.providerName(choice.provider)}`;
    const runtime = this.host.runtime(taskId);
    if (runtime && runtime.turn.busy) {
      this.waitForTurn(taskId, ask, offeringKey(choice));
      return { ok: true, text: `${handle} moves to ${to} once its crewmate's turn ends.` };
    }
    void this.runMove(taskId, ask);
    return {
      ok: true,
      text: `Moving ${handle} to ${to}; it keeps its key, branch and working copy.`,
    };
  }

  /**
   * A move or switch under way, or a move to another computer. One that holds
   * the stay carries the conversation between computers, and one that landed
   * opens its new conversation first, so a switch waits for no turn there and
   * is refused (the `model-switch` door, docs/helper/stay-holder.md).
   */
  private alreadyMoving(taskId: string): boolean {
    return (
      this.moving.has(taskId) ||
      this.switches.has(taskId) ||
      this.carriedOn.has(taskId) ||
      this.stayRefuses(taskId, "model-switch")
    );
  }

  /**
   * Saves a switch asked while the crewmate's turn runs, replacing one that
   * waited, with one Activity line naming who asked and where it goes.
   */
  private waitForTurn(taskId: string, ask: MoveAsk, to: string | undefined): void {
    const record = this.options.tasks.get(taskId);
    if (!record) return;
    const next: ModelSwitch = {
      at: this.host.now(),
      by: ask.by,
      ...(to ? { to } : {}),
      ...(record.model ? { running: record.model } : {}),
      ...(ask.model ? { model: ask.model } : {}),
      ...(ask.level ? { level: ask.level } : {}),
      ...(ask.from ? { from: ask.from } : {}),
      ...(ask.offered ? { offered: ask.offered } : {}),
      ...(ask.keepCrashHold ? { keepCrashHold: true as const } : {}),
      ...(ask.carryOn ? { carryOn: true as const } : {}),
      ...(ask.offRefused ? { offRefused: true as const } : {}),
      ...(ask.ranOut ? { ranOut: ask.ranOut } : {}),
    };
    this.options.tasks.placement.setModelSwitch(taskId, next, {
      actor: ask.by,
      ...spentMoveLine(
        ask.carryOn && !to && ask.by === "firstmate"
          ? carryOnAskedLine()
          : switchAskedLine(ask.by, this.switchTarget(to)),
        ask.ranOut,
        this.host.now(),
      ),
    });
  }

  /**
   * Keep: ends the switch waiting for the turn's end, so the task goes on
   * on the model it runs on (the record's Keep, or the first mate's
   * update_task with an empty model). A switch already under way is past
   * keeping.
   */
  keepModel(taskId: string, by: "captain" | "firstmate"): Answer {
    const record = this.options.tasks.get(taskId);
    if (!record) return { ok: false, text: `Unknown task "${taskId}".` };
    const handle = `${record.key || record.id} "${record.title}"`;
    const waiting = record.shape?.model_switch;
    if (!waiting || this.switches.has(taskId)) return { ok: false, text: noSwitchWaiting(handle) };
    const running = this.offeringName(record.model ?? waiting.running);
    this.carrying.delete(taskId);
    const line = switchKeptLine(by, running, this.switchTarget(waiting.to));
    this.options.tasks.placement.setModelSwitch(taskId, null, { actor: by, ...line });
    return { ok: true, text: `${handle} keeps ${running}; its switch to another model ended.` };
  }

  /**
   * The captain's choice whose route lands on the model the task runs on
   * (the menu's Running model, or a level whose pick it is): kept on the
   * shape with no switch, ending one that waits, so the menu checks it and
   * a later reopen routes by it. Nothing when the shape already keeps it, or
   * while a switch is under way, which goes on with its own choice as Keep leaves it.
   */
  private keepChoice(taskId: string, ask: MoveAsk) {
    const record = this.options.tasks.get(taskId);
    const { choice } = switchChoice(ask);
    if (!record || !choice || keepsChoice(record.shape ?? undefined, choice)) return undefined;
    if (this.switches.has(taskId) || this.isMoving(taskId)) return undefined;
    const waiting = record.shape?.model_switch;
    const running = this.offeringName(record.model);
    const chose = choice.override_model_id
      ? this.offeringName(choice.override_model_id)
      : levelPart(choice);
    this.carrying.delete(taskId);
    const line = choiceKeptLine(chose, running, waiting && this.switchTarget(waiting.to));
    this.options.tasks.placement.setModelSwitch(
      taskId,
      null,
      { actor: "captain", ...line },
      choice,
    );
    return { ok: true as const, text: line.text };
  }

  /** A switch's target as its lines name it, or as another model when the ask named none. */
  private switchTarget(key: string | undefined): string | SaidPart {
    return key ? this.offeringName(key) : saidPart("crewmateModelSwitchAnother");
  }

  /** A model as the record names it (`provider/id`), by its Settings name. */
  private offeringName(key: string | null | undefined, none = "its model"): string {
    if (!key) return none;
    const { provider, id } = parseOfferingKey(key);
    return provider ? this.host.modelName({ provider, id }) : key;
  }

  /**
   * A switch to another model as the record shows it (`TaskView.modelSwitch`):
   * the one waiting for its turn to end, or the one running now.
   */
  modelSwitchFacts(
    record: TaskRecord,
  ): Pick<TaskView, "modelSwitch" | "modelSwitchable" | "effortSwitch"> {
    const effort = this.efforts.view(record);
    const switchable = {
      ...(record.model && !("refused" in this.modelMoveSource(record.id))
        ? { modelSwitchable: true as const }
        : {}),
      ...(effort ? { effortSwitch: effort } : {}),
    };
    const running = this.switches.get(record.id);
    if (running) return { ...switchable, modelSwitch: running.view };
    const waiting = record.shape?.model_switch;
    if (!waiting || record.status !== "active") return switchable;
    const level =
      waiting.level ?? (waiting.to ? switchLevelOf(this.options.router, waiting.to) : undefined);
    return {
      ...switchable,
      modelSwitch: {
        ...(waiting.to ? { to: this.offeringName(waiting.to) } : {}),
        ...(level ? { level } : {}),
        running: this.offeringName(record.model ?? waiting.running),
        state: "waiting",
      },
    };
  }

  /**
   * The switch to run before a task with no crewmate opens again: one under
   * way, which the open joins, or one saved that a quit kept from its turn's
   * end. None while the task moves otherwise or the app quits, so an open
   * that asks again after it reaches its own open.
   */
  switchBeforeOpen(taskId: string): Promise<void> | undefined {
    if (this.switches.has(taskId)) return this.switches.get(taskId)?.run;
    if (this.carriedOn.has(taskId)) return this.carriedOn.get(taskId);
    if (this.isMoving(taskId) || this.host.disposed()) return undefined;
    return this.options.tasks.get(taskId)?.shape?.model_switch
      ? this.runWaitingSwitch(taskId, false)
      : undefined;
  }

  /**
   * The switch waiting on the record runs now: at its turn's end, or before
   * a task with no crewmate here opens again, as after a restart. `deliver`
   * hands the reopened crewmate what waits on its lane; an open that
   * delivers its own rows passes false. A run already under way is joined.
   */
  runWaitingSwitch(taskId: string, deliver = true): Promise<void> {
    const joined = this.switches.get(taskId)?.run ?? this.carriedOn.get(taskId);
    if (joined) return joined;
    const waiting = this.options.tasks.get(taskId)?.shape?.model_switch;
    if (!waiting) return Promise.resolve();
    const ask = askOf(waiting);
    if (ask.carryOn) return this.carryOnWaiting(taskId, ask, waiting.at, deliver);
    return this.runMove(taskId, ask, deliver);
  }

  /**
   * The move itself, between turns: route again and record why, pick the
   * account, let go of the old session, write the record, take the sign-in
   * card down, end the lane's outage, and reopen in the same working copy -
   * the same conversation between two Pi providers, a new one told it moved
   * otherwise - then deliver what waited. A failure is a feed line and a
   * timeline row; the record then reopens on its new provider when next asked.
   */
  runMove(taskId: string, ask: MoveAsk, deliver = true): Promise<void> {
    const joined = this.switches.get(taskId);
    if (joined) return joined.run;
    if (this.moving.has(taskId)) return Promise.resolve();
    const record = this.options.tasks.get(taskId);
    const waiting = record?.shape?.model_switch;
    const named = waiting?.to ?? ask.model;
    const level = ask.level ?? (named ? switchLevelOf(this.options.router, named) : undefined);
    const view: ModelSwitchView = {
      ...(named ? { to: this.offeringName(named) } : {}),
      ...(level ? { level } : {}),
      running: this.offeringName(record?.model),
      state: "switching",
    };
    const run = this.switchNow(taskId, ask, waiting?.at, deliver);
    this.switches.set(taskId, { run, view });
    const ended = () => {
      if (this.switches.get(taskId)?.run === run) this.switches.delete(taskId);
      this.host.broadcastCrewCounts();
    };
    run.then(ended, ended);
    this.host.broadcastCrewCounts();
    return run;
  }

  private async switchNow(
    taskId: string,
    ask: MoveAsk,
    /** The waiting switch this run carries out, by when it was asked. */
    waitingAt: number | undefined,
    deliver: boolean,
  ): Promise<void> {
    this.moving.add(taskId);
    /** The turn began again first: the switch keeps waiting on the record. */
    let waits = false;
    try {
      const busy = () => {
        const runtime = this.host.runtime(taskId);
        if (!runtime?.turn.busy) return false;
        if (waitingAt === undefined) this.waitForTurn(taskId, ask, ask.model ?? ask.offered);
        waits = true;
        return true;
      };
      const move = async () => {
        if (busy()) return;
        const plan = await this.planAsked(taskId, ask);
        const refused = "refused" in plan ? plan.refused : this.offerGone(plan, ask);
        if (refused || "refused" in plan) {
          const words = "refused" in plan ? plan.said : undefined;
          this.options.broadcastEvent({
            type: "firstmate_note",
            text: refused ?? "",
            taskId,
            ...(words ? { said: words } : {}),
          });
          return;
        }
        if (busy()) return;
        const { record, from, preview, choice } = plan;
        // The footer names the pick once planning has it, not the ask's words.
        const live = this.switches.get(taskId);
        if (live) live.view = { ...live.view, to: this.host.modelName(choice) };
        this.host.broadcastCrewCounts();
        const who = whoAsked(ask.by);
        preview.reasons.push(
          // i18n-exempt: a routing ledger reason, which no view shows (docs/routing.md, "Why this model")
          ask.model
            ? `moved by ${who} to the model named`
            : ask.level
              ? `moved by ${who} to ${ask.level} work`
              : ask.carryOn
                ? `moved by ${who} to carry on at its level`
                : `moved by ${who} off ${from === choice.provider ? record.model : (from ?? "its provider")}`,
        );
        const { pick, accountId } = await this.accountWhere(taskId, choice);
        if (busy()) return;
        const runtime = this.host.runtime(taskId);
        const current = this.options.tasks.get(taskId);
        if (current?.status !== "active") return;
        if (this.host.disposed()) {
          // A quit keeps the switch for the next start.
          waits = true;
          return;
        }
        if (runtime) {
          this.host.releaseSession(runtime);
          this.host.forgetRuntime(taskId);
        }
        const toName = this.providerName(choice.provider);
        const fromModel = record.model
          ? this.offeringName(record.model)
          : this.providerName(from ?? choice.provider);
        // The account decision, the routing row and the record move together;
        // the account is marked selected only once they committed.
        this.options.tasks.atomic(
          () => {
            pick?.record();
            this.options.router?.commit(taskId, preview);
            this.options.tasks.placement.recordMove(taskId, {
              model: choice,
              accountId: accountId ?? null,
              actor: ask.by,
              ...spentMoveLine(
                modelSwitchedLine(ask.by, fromModel, this.host.modelName(choice), {
                  provider: from === choice.provider ? undefined : toName,
                }),
                ask.ranOut,
                this.host.now(),
              ),
              data: {
                moved: {
                  from: record.model,
                  to: offeringKey(choice),
                  ...(accountId ? { accountId } : {}),
                },
              },
              ...switchChoice(ask),
            });
          },
          () => pick?.selected(),
        );
        const level = preview.result.servedBucket ?? preview.result.bucket;
        return {
          model: choice,
          ...(accountId ? { accountId } : {}),
          thinkingLevel: this.effortFor(record, choice, level),
          providerName: toName,
        };
      };
      const router = this.options.router;
      const prepared = router ? await router.inOrder(move) : await move();
      if (!prepared) return;
      this.host.clearSignInCard(taskId);
      this.options.inbox.movedProvider(taskId, { keepCrashHold: ask.keepCrashHold === true });
      const resumed = await this.host.resumeTask(taskId, "switch-reopen", prepared);
      if (this.carrying.has(taskId)) this.host.carryOn(resumed);
      else if (deliver) this.host.deliverPendingToTask(resumed);
    } catch (caught) {
      // Its computer must be updated before it reopens: the task waits for
      // that, and the wait already said so (`CrewUpdates.waitForUpdate`).
      if (computerBehind(caught) && this.host.waitsForUpdate(taskId)) return;
      const message = caught instanceof Error ? caught.message : String(caught);
      this.options.tasks.note(taskId, said("recordNoteCrewMoveNotReopened", { message }), {
        news: true,
      });
      this.options.broadcastEvent({
        type: "firstmate_note",
        text: `Task ${this.options.tasks.get(taskId)?.title ?? taskId} could not move: ${message}`,
        taskId,
      });
    } finally {
      // The switch this run carried out is spent whatever happened, unless
      // it waits for a turn or a start again; one asked since stays.
      if (!waits) this.carrying.delete(taskId);
      if (!waits && waitingAt !== undefined) {
        const now = this.options.tasks.get(taskId)?.shape?.model_switch;
        if (now?.at === waitingAt) this.options.tasks.placement.setModelSwitch(taskId, null);
      }
      this.moving.delete(taskId);
      this.host.broadcastCrewCounts();
    }
  }

  /** Even with no allowed replacement, the old account's failure is not a request to sign back in. */
  noteDisconnect(taskId: string): void {
    this.host.runtime(taskId)?.turn.noteDisconnect();
  }

  switchAccount(...move: SwitchMove): ReturnType<typeof switchTaskAccount> {
    const { options, host, moving } = this;
    const effortFor = this.effortFor.bind(this);
    const providerName = this.providerName.bind(this);
    const servedThere = this.servedThere.bind(this);
    const moveToProvider = this.runMove.bind(this);
    const deps = {
      options,
      host,
      moving,
      effortFor,
      providerName,
      servedThere,
      moveToProvider,
    };
    return switchTaskAccount(deps, ...move);
  }
  runQueuedAccountSwitch(task: TaskRuntime, onFallback: () => void): boolean {
    const sw = this.switchAccount.bind(this);
    return runQueuedTaskAccountSwitch(this.options, sw, task, onFallback);
  }

  mayRouteAgain(taskId: string): boolean {
    return this.reroutes.mayRouteAgain(taskId);
  }

  keepsModel(...asked: Parameters<ModelReroutes["keepsModel"]>): Promise<boolean> {
    return this.reroutes.keepsModel(...asked);
  }

  refuseOpened(taskId: string, machine: string): void {
    this.reroutes.refuseOpened(taskId, machine);
  }

  refusedThere(taskId: string): boolean {
    return this.reroutes.refusedThere(taskId);
  }

  openedThere(taskId: string): void {
    this.reroutes.openedThere(taskId);
  }

  routeAgainIfLeft(
    ...asked: Parameters<ModelReroutes["routeAgainIfLeft"]>
  ): ReturnType<ModelReroutes["routeAgainIfLeft"]> {
    return this.reroutes.routeAgainIfLeft(...asked);
  }

  waitsForModel(taskId: string): boolean {
    return this.reroutes.waitsForModel(taskId);
  }

  modelWaitCause(taskId: string): ModelWaitCause | undefined {
    return this.reroutes.modelWaitCause(taskId);
  }

  modelWaitWords(taskId: string): string {
    return this.reroutes.modelWaitWords(taskId);
  }

  firstUseOnWait(taskId: string): boolean {
    return this.reroutes.firstUseOnWait(taskId);
  }

  forgetUseOnWait(taskId: string): void {
    this.reroutes.forgetUseOnWait(taskId);
  }

  moveOptions(taskId: string): Promise<MoveOptions> {
    return this.computers.moveOptions(taskId);
  }

  readMoveOptions(taskId: string, only?: ReadonlySet<string>): Promise<ReadMoveOptions> {
    return this.computers.readMoveOptions(taskId, only);
  }

  requestComputerMove(
    ...asked: Parameters<ComputerMoves["requestComputerMove"]>
  ): ReturnType<ComputerMoves["requestComputerMove"]> {
    return this.computers.requestComputerMove(...asked);
  }

  awayFact(record: TaskRecord): string | undefined {
    return this.computers.awayFact(record);
  }

  cancelComputerMove(
    taskId: string,
    by: "captain" | "firstmate",
  ): Promise<{ ok: boolean; text: string }> {
    return this.computers.cancelComputerMove(taskId, by);
  }

  computerMoveFacts(record: TaskRecord): Pick<TaskView, "movable" | "computerMove"> {
    return this.computers.computerMoveFacts(record);
  }

  computerOf(record: TaskRecord): string {
    return this.computers.computerOf(record);
  }

  computerName(id: string): string {
    return this.computers.computerName(id);
  }

  /** Sets the rule each move the app asked itself is read against again before it lands. */
  checksAppMoves(check: AppMoveCheck): void {
    this.computers.appMoveCheck = check;
  }

  driveComputerMoves(): Promise<void> {
    return this.computers.driveComputerMoves();
  }

  /** The close on a computer the open task left ran or kept something there (`PlacedCloses.closeThere`): its crewmate hears what, once per close. */
  tellLeftComputer(taskId: string, deviceId: string, report: LeftoversReport, order: string): void {
    this.computers.tellLeftComputer(taskId, deviceId, report, order);
  }

  tellAwayCopies(taskId: string): void {
    this.computers.tellAwayCopies(taskId);
  }

  runComputerMove(taskId: string, stays?: () => void): Promise<void> {
    return this.computers.runComputerMove(taskId, stays);
  }
}

/** A request's answer, which a refusal carries as its text. */
type Answer = { ok: true; text: string } | { ok: false; text: string };
