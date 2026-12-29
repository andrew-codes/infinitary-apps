import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { speaksSince } from "@shared/contractFeatures";
import { HERE } from "@shared/deviceNames";
import { type ComputerReach, type DeviceView, deviceLabel, deviceTakesWork } from "@shared/devices";
import { forgeOf, forgePlace, type KnownForgeHost, withoutSignIn } from "@shared/forge";
import type { SaidPart } from "@shared/i18n/said";
import type { ComputerLoadReading } from "@shared/load";
import { namesOffering, offeringKey } from "@shared/modelSlots";
import {
  directionQuote,
  MODEL_WAIT,
  ONE_TASK_ROOM_WAIT,
  PLACEMENT_FACT_MAX_AGE_MS,
  PLACEMENT_FACTS_ORDER,
  PLACEMENT_FACTS_SINCE,
  type PlacementFacts,
  type PlacementSnapshot,
  type PlacementWait,
  placementDirectedHoldWait,
  placementFactsAnswerSchema,
  placementNamedModelWait,
  placementPickedWait,
  placementReasonNote,
  placementWait,
  publishedSystems,
} from "@shared/placement";
import type { ProjectBlock } from "@shared/projectBlocks";
import type { RepoView } from "@shared/repos";
import { type ComputerResourceReading, RESOURCE_READ_TIMEOUT_MS } from "@shared/resources";
import type { WorkShape } from "@shared/routingPolicy";
import type { ComputerForges, ComputerSignIns } from "@shared/signIns";
import type { WorkHours } from "@shared/workHours";
import {
  type AccountSelectors,
  choiceThere,
  choiceWhateverUseOn,
} from "../computers/accountChoice";
import { contractChange, listsChange } from "../connection/contractChanges";
import type { ProjectReading } from "../forge/forge";
import type { HomeForges } from "../forge/homeForges";
import { narrowServedThere } from "../models/piAccountLists";
import { thisDeviceSystem } from "../platform";
import type { QuotaCatalogModel } from "../quota/auth";
import { actualComputerPool, type PoolChoice, withLeftOut } from "../routing/computerPool";
import {
  evaluatePlacement,
  floorHold,
  keptByUseOn,
  type LeftOut,
  leftOutComputers,
  leftOutHold,
  type PlacementCandidate,
  pickable,
  resolvePlacementRequirements,
  type SystemUnserved,
  signInHold,
  unservedSystems,
} from "../routing/placementEngine";
import type { RouteResult, Router } from "../routing/router";
import type { TaskRecord } from "../storage/taskRecords";
import { runsInOf } from "../tasks/taskRunsIn";
import type { TaskService } from "../tasks/taskService";
import {
  type ComputerAnswer,
  type ComputerAnswerDepends,
  type ComputerChoiceComputer,
  type ComputerPick,
  quarterHourOf,
} from "./computerChoice";
import type { ComputerResourceFeed } from "./computerResourceFeed";
import {
  missingPrograms,
  notSignedIn,
  otherChip,
  otherSystem,
  platformUnread,
  signInUnread,
} from "./moveReasons";
import { projectReadingOf, readPlacementFacts } from "./placementFacts";
import { resourceCapacity } from "./resourceCapacity";
import type { WorkDevices } from "./workDevices";
import { nextOpening } from "./workHours";

type Facts = {
  facts: PlacementFacts;
  /** What a computer that runs work said it is signed in to; absent for this computer. */
  signIns?: ComputerSignIns | null;
  /** What it serves one task, its accounts' Use on read for the task's project; absent for this computer. */
  poolFor?: (taskId: string) => ReturnType<typeof actualComputerPool>;
  started: number;
  generation: number;
};
type TaskFacts = Omit<Facts, "poolFor"> & { pool?: ReturnType<typeof actualComputerPool> };
type Read = { result: Promise<Facts | null>; started: number };

/** The shortest processor window that may leave a computer short of processors for a start. */
const DECIDING_SAMPLE_MS = 1_000;

/**
 * Why a started task cannot move to a computer: the words, the fact they were
 * worded from, absent only for words that came from outside the app, and whether that computer did not answer
 * while it was asked, which says nothing of the task.
 */
export type MoveRefusal = { text: string; said?: SaidPart; unanswered?: true };

export type AutomaticChoice = {
  computerId: string | null;
  routed?: RouteResult;
  accountId?: string;
  /** Added computers this comparison left out for a reason only a change ends (`leftOutComputers`). */
  leftOut?: NamedLeftOut[];
};

/** A left-out computer by the name Task Details gives it, and the computer that took the task. */
export type NamedLeftOut = LeftOut & { name: string; took?: string };

/**
 * Why a new Automatic task waits, once every computer was compared. `held` is
 * the route of a wait for the level the task asked for (`floorHold`), which
 * the supervisor holds on that level's reset as it holds a This computer start.
 * `unserved` says no computer runs a system the task requires
 * (`unservedSystems`), which no room or reading ends.
 */
export type AutomaticWait = {
  wait: PlacementWait;
  held?: RouteResult;
  unserved?: SystemUnserved;
  /**
   * The model the captain named, which no computer whose models were read
   * serves now: the first mate asks the captain instead of a silent swap.
   */
  namedUnserved?: string;
  /**
   * The computer that would take it once signed in where the project lives
   * (`signInHold`): the supervisor holds it on that sign-in and asks for it,
   * as a start refused for it is held. `place` is the host in a person's words.
   * With `block`, that computer is signed in and an organization stops it.
   */
  signIn?: { computerId: string | null; host: string; place: string; block?: ProjectBlock };
  /** Use on alone keeps the task from a model (`leftOutHold`): the start words the wait (`heldForUseOn`). */
  useOnOnly?: true;
  leftOut?: NamedLeftOut[];
};

/** The placement ask names the account the project uses (`project-organization-block.md`). */
const PROJECT_ACCOUNT_ASKED = contractChange("project-organization-block");

/** The one start-time admission owner. Resource demand uses the screen/panel feed,
 * not a second sampler. Fresh compatibility is transient; only commitments persist.
 */
export class AutomaticPlacement {
  private readonly generations = new Map<string, number>();
  private readonly reads = new Map<string, Read>();
  private readonly runningSince = new Map<string, number>();
  /**
   * The decision model's answer for each task waiting to start, with what it
   * was asked about: the computers in reach, the task's priority and the
   * directions that apply (`computerAskKey`), and, only for an answer that
   * depends on them, the local quarter hour and who was using each computer.
   * Asked again only when one of those changes. Undefined is unsure or no
   * answer. A signals answer is read again against each computer's room on
   * every pass (`reread`).
   */
  private readonly picks = new Map<
    string,
    {
      asked: string;
      pick: ComputerPick | undefined;
      depends: ComputerAnswerDepends;
      direction?: string;
      quarter: number;
      using: string;
    }
  >();
  /** The computer question's answer for each task the app would move for a wait (`moveTarget`). */
  private readonly moveAnswers = new Map<
    string,
    { asked: string; quarter: number; lasts: boolean; answer: ComputerAnswer }
  >();
  /**
   * The computers whose person said Not now to a task's start
   * (docs/managed-policy.md, "A yes on this computer"), by task: Automatic
   * placement chooses among the others for that task while this run lasts.
   */
  private readonly notNow = new Map<string, Set<string>>();
  /** Each computer's physical identity as it last answered it, this one under "". */
  private readonly physicalIds = new Map<string, string>();
  /**
   * The physical computer of each start on the runtime default, by task,
   * until that start has run (`startRan`): it commits no reservation, so
   * another comparison between its choice and its first turn reads it here.
   */
  private readonly defaultStarts = new Map<string, string>();
  private readonly stop: (() => void)[];

  constructor(
    private readonly options: {
      tasks: TaskService;
      resources: ComputerResourceFeed;
      work: WorkDevices;
      devices: () => readonly DeviceView[];
      /** Whether a computer is connected on an older Firstmate and takes no new work. */
      takesNoWorkUntilUpdated?: (deviceId: string) => boolean;
      /** The one reach value (`reachFrom`). Absent, out of reach. */
      reachOf?: (deviceId: string) => ComputerReach;
      /** Whether the home follows that computer's update now (`Computers.updatingOf`). */
      updatingOf?: (deviceId: string) => boolean;
      /** Whether that followed update is a restart (`Computers.restartingOf`). */
      restartingOf?: (deviceId: string) => boolean;
      router: Router;
      repo: (id: string) => RepoView | undefined;
      catalog: () => readonly QuotaCatalogModel[];
      /** This Mac's rail, which narrows a computer's Codex and Grok lists (`narrowServedThere`). */
      protectedIds?: (providerId: string) => readonly string[];
      /** What this Mac lays over what a computer said (`DeviceSignInsOptions.laid`). */
      laid?: (signIns: ComputerSignIns | null) => ComputerSignIns | null;
      /** Every computer's account selector: a computer's pool binds by the one rule over the facts it answered (`choiceThere`). */
      selectors: () => Pick<AccountSelectors, "over">;
      /** The resource receiver's clock: a witness is compared with when its samples began. */
      now?: () => number;
      /** The wall clock a kept answer's quarter hour and each computer's hours are read from; absent, `Date.now`. */
      clock?: () => number;
      /**
       * The hours a computer takes work the app places (docs/devices.md,
       * "Work hours"), null for this computer; absent or undefined, any time.
       */
      hoursOf?: (computerId: string | null) => WorkHours | undefined;
      /** Evidence that the conversation is running, including one reconciled after restart. */
      running: (task: TaskRecord) => boolean;
      localFacts?: typeof readPlacementFacts;
      /**
       * This computer's own sign-ins where projects live, with each one's
       * health, as it lists them for a home (`ForgeSignIns.view`): the same
       * facts a computer that runs work answers with.
       */
      forgeSignIns?: () => ComputerForges["signIns"];
      /** The forge hosts on the person's own servers this computer knows. */
      knownForgeHosts?: () => readonly KnownForgeHost[];
      /** Whether this computer's own sign-in opens a project, and what its host names as stopping it. */
      projectReading?: HomeForges["projectReading"];
      /** This computer's system and chip; absent, the running process's. */
      home?: () => ReturnType<typeof thisDeviceSystem>;
      /** Re-read inherited choices after asynchronous compatibility reads. */
      eligible?: (record: TaskRecord) => boolean;
      /** This computer's own name, as the computer question names it; absent, "This computer". */
      homeName?: () => string;
      /**
       * The computer question (`computerChoice.ts`): whether its use is on,
       * and the decision model's pick among the computers that can run the
       * task. Absent, or off, the ordinary rules choose.
       */
      chooser?: {
        allowed(): boolean;
        /** What the answer depends on besides reach (`computerAskKey`); absent, reach alone. */
        askKey?(record: TaskRecord, repo: RepoView): string;
        /** Whether a task only one computer can run is asked too; absent, never. */
        alone?(repo: RepoView): boolean;
        pick(
          record: TaskRecord,
          repo: RepoView,
          shape: WorkShape,
          computers: ComputerChoiceComputer[],
        ): Promise<ComputerAnswer>;
      };
    },
  ) {
    this.stop = [
      options.work.onWorkDevice(({ deviceId }) => {
        this.generations.set(deviceId, (this.generations.get(deviceId) ?? 0) + 1);
        for (const key of this.reads.keys())
          if (key.startsWith(`${deviceId}\n`)) this.reads.delete(key);
        for (const record of options.tasks.placement.pendingPlacements())
          if (record.deviceId === deviceId) this.runningSince.delete(record.id);
      }),
      // Witnessed before every sample, so the next reading can free a running
      // task's room, however long since the last start (FI3-1757).
      options.resources.onSample(() => this.witness()),
    ];
  }

  /** A compared computer the home follows the update of now: its words say updating. */
  private updating(computerId: string | null): boolean {
    return computerId !== null && this.options.updatingOf?.(computerId) === true;
  }

  /** That update is a restart (`DeviceView.restarting`): its words say restarting. */
  private restarting(computerId: string | null): boolean {
    return this.updating(computerId) && this.options.restartingOf?.(computerId ?? "") === true;
  }

  dispose(): void {
    for (const stop of this.stop) stop();
    this.reads.clear();
    this.runningSince.clear();
    this.picks.clear();
    this.moveAnswers.clear();
    this.notNow.clear();
    this.physicalIds.clear();
    this.defaultStarts.clear();
  }

  /** The task's start has run, whatever came of it: from here its turn, if any, says it is at work. */
  startRan(taskId: string): void {
    this.defaultStarts.delete(taskId);
  }

  /**
   * The physical computers with a crewmate's turn starting or running now,
   * tasks a person sent to a computer included, and those of starts on the
   * runtime default. A computer in reach that has not said which physical
   * computer it is reads null, since it may be another user of one compared;
   * one that last said it runs another system than macOS, or that is out of
   * reach and never said, is left out.
   */
  private atWork(taskId: string): (string | null)[] {
    const devices = this.options.devices();
    return [
      ...this.options.tasks.workingDevices().flatMap((id) => {
        const known = this.physicalIds.get(id ?? "");
        if (known) return [known];
        const system = devices.find((device) => device.id === id)?.system;
        return id === null || (this.options.work.inReach(id) && (!system || system === "macos"))
          ? [null]
          : [];
      }),
      ...[...this.defaultStarts].flatMap(([id, physical]) => (id === taskId ? [] : [physical])),
    ];
  }

  /**
   * Reads who each computer at work is when no comparison of this task will:
   * one whose Can take work is off, or whose person said Not now, may be
   * another user of a Mac that is compared.
   */
  private async identifyAtWork(
    compared: readonly { computerId: string | null }[],
    cwd: string,
  ): Promise<void> {
    const unread = new Set(
      this.options.tasks
        .workingDevices()
        .filter(
          (id) =>
            id !== null &&
            !this.physicalIds.has(id) &&
            this.options.work.inReach(id) &&
            !compared.some((computer) => computer.computerId === id),
        ),
    );
    await Promise.all([...unread].map((id) => this.facts(id, cwd, [])));
  }

  /** The person at a computer said Not now to this task's start: the task is placed elsewhere. */
  refusedThere(taskId: string, computerId: string): void {
    const kept = this.notNow.get(taskId) ?? new Set<string>();
    kept.add(computerId);
    this.notNow.set(taskId, kept);
    this.picks.delete(taskId);
  }

  /**
   * The chosen computer never changes, including when the first answer was lost.
   * A wait carries its words when every computer was compared and none chosen,
   * and the held route when it waits for the level its task asked for.
   * `images` says the captain's pictures ride its first turn, so each
   * computer's model is one that reads them (docs/routing.md, "Pictures").
   */
  async choose(
    record: TaskRecord,
    repo: RepoView,
    prompt: string,
    shape: WorkShape,
    options: {
      ignoreAsk?: boolean;
      images?: boolean;
      /**
       * The captain started it with Start now: it starts as it did before
       * directions could keep a task off every computer, never held for
       * their hours, and an only computer is not asked about.
       */
      captainStart?: boolean;
    } = {},
  ): Promise<AutomaticChoice | AutomaticWait | undefined> {
    const needs = options.images ? { images: true } : {};
    const existing = this.options.tasks.get(record.id)?.placement;
    if (existing && existing.reservation !== "ended") {
      // Reconcile the SAME preparation. Saved readings are never scheduling inputs.
      const id = existing.snapshot.computerId;
      const facts = await this.factsFor(
        record.id,
        id,
        repo.path,
        existing.snapshot.requirements.tools ?? [],
        repo.origin ? withoutSignIn(repo.origin) : undefined,
        repo.forgeAccount,
      );
      if (
        !facts ||
        facts.facts.physicalComputerId !== existing.snapshot.physicalComputerId ||
        this.now() - facts.started > PLACEMENT_FACT_MAX_AGE_MS ||
        this.now() < facts.started ||
        (id &&
          (!this.options.work.inReach(id) ||
            facts.generation !== (this.generations.get(id) ?? 0))) ||
        (id && !facts.pool)
      )
        return undefined;
      if (!this.stillCurrent(record, repo)) return undefined;
      return this.options.router.inOrder(async () => {
        const prepared = await this.options.router.prepare({
          ...needs,
          ...(facts.pool ? { pool: facts.pool } : {}),
        });
        if (
          !this.stillCurrent(record, repo) ||
          this.now() - facts.started > PLACEMENT_FACT_MAX_AGE_MS ||
          (id &&
            (!this.options.work.inReach(id) ||
              facts.generation !== (this.generations.get(id) ?? 0)))
        )
          return undefined;
        const preview = this.options.router.preview(prompt, shape, {
          ...prepared,
          taskId: record.id,
        });
        // The computer it chose no longer serves the model the captain named:
        // it waits there for it, as a new start waits, and never swaps. That
        // includes a computer that lost the named whole key and now serves
        // only another model whose own id is that text. Only such an own-id
        // match can be a swap: the name's exact whole key is the model named,
        // whatever was committed, and a committed model the name no longer
        // reaches was renamed (`update_task`); either starts there. The
        // snapshot keeps the model, not the name it was committed under.
        const committed = existing.snapshot.model;
        const swapped =
          preview?.result.choice !== undefined &&
          !preview.named?.exact &&
          offeringKey(preview.result.choice) !== offeringKey(committed) &&
          namesOffering(preview.named?.model ?? "", committed);
        if (preview && keptByUseOn(preview))
          return { wait: MODEL_WAIT, useOnOnly: true } satisfies AutomaticWait;
        if (preview?.named && (!preview.named.served || swapped))
          return {
            wait: placementNamedModelWait(preview.named.model),
            namedUnserved: preview.named.model,
          } satisfies AutomaticWait;
        // Only the home starts on its runtime default when routing names no model.
        if (
          !preview ||
          (!preview.result.choice && id !== null) ||
          (preview.requiresReasoningWait && !options.ignoreAsk)
        )
          return undefined;
        const choice = preview.result.choice;
        return {
          computerId: id,
          routed: this.options.router.commit(record.id, preview),
          ...(choice
            ? { accountId: facts.pool?.modelAccounts.get(`${choice.provider}/${choice.id}`) }
            : {}),
        };
      });
    }
    const home = this.options.home?.() ?? thisDeviceSystem();
    const requirements = resolvePlacementRequirements({
      project: repo.placementRequirements,
      task: shape.placement_requirements,
      home,
      workingCopy: true,
      runsIn: runsInOf(record, repo),
    });
    // The same round that views use, finished before the probes below start: a
    // quiet feed's first window is a quarter second, which the processes those
    // probes start can fill.
    await this.options.resources.readCurrent();
    // A quarter second can also fall wholly inside a short burst of other
    // work: a Windows 11 PC read nearly no idle processor in one as a task was
    // created, then a third or more idle over the next two seconds. So a
    // computer such a window leaves short of processors is read again over the
    // feed's next round before it can be refused.
    const brief = this.options.resources.snapshot().computers.flatMap(({ computerId, reading }) => {
      const room = resourceCapacity(reading);
      return reading.status === "fresh" &&
        reading.observation.sampleMs < DECIDING_SAMPLE_MS &&
        room &&
        room.cpu < requirements.demand.cpu
        ? [computerId]
        : [];
    });
    if (brief.length > 0) await this.options.resources.readNext(brief);
    const computers = [
      {
        computerId: null as string | null,
        name: HERE.This,
        inReach: true,
        system: home.system,
      },
      ...this.options
        .devices()
        .filter(deviceTakesWork)
        .filter((device) => !this.notNow.get(record.id)?.has(device.id))
        .map((device) => ({
          computerId: device.id,
          name: deviceLabel(device),
          inReach: this.options.work.inReach(device.id),
          // What it last said it runs, for a computer out of reach now.
          system: device.system,
        })),
    ];
    const origin = repo.origin ? withoutSignIn(repo.origin) : undefined;
    const [facts] = await Promise.all([
      Promise.all(
        computers.map((computer) =>
          computer.inReach
            ? this.factsFor(
                record.id,
                computer.computerId,
                repo.path,
                requirements.tools,
                origin,
                repo.forgeAccount,
              )
            : null,
        ),
      ),
      this.identifyAtWork(computers, repo.path),
    ]);
    if (existing) {
      const bound =
        facts[
          computers.findIndex((computer) => computer.computerId === existing.snapshot.computerId)
        ];
      if (bound?.facts.physicalComputerId !== existing.snapshot.physicalComputerId)
        return undefined;
    }
    if (!this.stillCurrent(record, repo)) return undefined;
    // Each computer whose hours are closed now, with when they next open.
    // Read once per comparison, before the question, so a computer outside
    // its hours is refused for that reason and never offered to the model.
    const clockNow = this.options.clock?.() ?? Date.now();
    const closed = new Map<string | null, number | null>();
    for (const computer of computers) {
      const hours = this.options.hoursOf?.(computer.computerId);
      const opens = nextOpening(hours, clockNow);
      if (opens !== clockNow) closed.set(computer.computerId, opens);
    }
    const allowed = this.options.chooser?.allowed() ?? false;
    // What an answer is asked about: the computers in reach and, while the
    // use is on, the ask key. A kept answer counts only while this matches.
    const asked = computers
      .filter(
        (computer) =>
          computer.computerId === null || this.options.work.inReach(computer.computerId),
      )
      .map((computer) => computer.computerId ?? "")
      .sort()
      .join("\n")
      .concat(`\n#${allowed ? (this.options.chooser?.askKey?.(record, repo) ?? "") : ""}`)
      // An hour that opens or closes a computer changes what the question sees.
      .concat(
        `\n@${[...closed.keys()]
          .map((id) => id ?? "")
          .sort()
          .join(",")}`,
      );
    const saved = this.picks.get(record.id);
    const quarter = quarterHourOf(this.options.clock?.() ?? Date.now());
    // An answer that keeps the task off a computer for now is asked again
    // once its quarter hour ends, and one that depends on who uses a computer
    // once that changed too: at most once a quarter hour.
    const current =
      saved !== undefined &&
      saved.asked === asked &&
      (saved.quarter === quarter ||
        (!saved.depends.notNow &&
          (!saved.depends.someone || saved.using === this.usingNow(computers))));
    const reading = { captainStart: options.captainStart === true };
    let ask: ComputerChoiceComputer[] | undefined;
    const result = await this.options.router.inOrder(async () => {
      const routingOptions = await Promise.all(
        facts.map((read) =>
          this.options.router.prepare({ ...needs, ...(read?.pool ? { pool: read.pool } : {}) }),
        ),
      );
      if (!this.stillCurrent(record, repo)) return undefined;
      let now = this.now();
      const live = this.options.resources.snapshot();
      this.reconcile();
      let candidates: PlacementCandidate[] = computers.map((computer, index) => {
        const read = facts[index];
        const valid =
          read &&
          now >= read.started &&
          now - read.started <= PLACEMENT_FACT_MAX_AGE_MS &&
          (computer.computerId === null ||
            (this.options.work.inReach(computer.computerId) &&
              read.generation === (this.generations.get(computer.computerId) ?? 0)));
        const prepared = routingOptions[index];
        const model =
          valid && prepared && (computer.computerId === null || read.pool)
            ? (this.options.router.preview(prompt, shape, { ...prepared, taskId: record.id }) ??
              null)
            : null;
        // An explicit start_now already owns acceptance of the existing fallback.
        if (model && options.ignoreAsk) model.requiresReasoningWait = false;
        return {
          computerId: computer.computerId,
          inReach: computer.computerId === null || this.options.work.inReach(computer.computerId),
          ...(computer.computerId !== null &&
          this.options.takesNoWorkUntilUpdated?.(computer.computerId)
            ? { olderFirstmate: true }
            : {}),
          ...(computer.computerId !== null && this.options.reachOf
            ? { reach: this.options.reachOf(computer.computerId) }
            : {}),
          workEnabled: true,
          ...(closed.has(computer.computerId) ? { outsideHours: true as const } : {}),
          ...(valid ? { system: read.facts.system, chip: read.facts.chip } : {}),
          physicalComputerId: valid ? read.facts.physicalComputerId : null,
          tools: valid ? read.facts.tools : {},
          projectAccess: valid ? read.facts.projectAccess : "unknown",
          ...(valid && read.facts.projectSignIn ? { projectSignIn: read.facts.projectSignIn } : {}),
          ...(valid && read.facts.projectBlock ? { projectBlock: read.facts.projectBlock } : {}),
          ...(valid && read.facts.projectUnanswered ? { projectUnanswered: true } : {}),
          resources: live.computers.find((row) => row.computerId === computer.computerId)
            ?.reading ?? { status: "unknown", reason: "missing" },
          model,
          // The home starts a task with no routed model on its runtime default;
          // a computer that runs work refuses one (`CrewStarts.startTask`).
          runtimeDefault: computer.computerId === null,
        };
      });
      // With the use off, no kept answer counts: today's rules choose alone.
      const kept = saved?.asked === asked && allowed ? saved.pick : undefined;
      const keptPick = kept?.reread
        ? kept.reread(this.choices(record, requirements, computers, candidates), reading)
        : kept;
      // A captain's Start now is never held for a direction.
      const pick = keptPick?.mode === "hold" && reading.captainStart ? undefined : keptPick;
      // Ask once per task, and again only when what it was asked about
      // changed, or its quarter hour or who uses a computer for an answer
      // that depends on them, while two or more computers can run it; one
      // computer too while a direction applies, unless the captain started
      // it. A committed task is never asked about.
      if (!existing && !current && allowed) {
        const choices = this.choices(record, requirements, computers, candidates);
        const alone = !reading.captainStart && (this.options.chooser?.alone?.(repo) ?? false);
        if (choices.length >= (alone ? 1 : 2)) {
          ask = choices;
          return undefined;
        }
      }
      let routed: RouteResult | undefined;
      let wait: AutomaticWait | undefined;
      let onDefault: { computerId: string | null; name: string; oneTask?: true } | undefined;
      let leftOut: NamedLeftOut[] = [];
      const committed = this.options.tasks.placement.commitPlacement(record.id, (pending) => {
        now = this.now();
        const atCommit = this.options.resources.snapshot();
        for (const [index, candidate] of candidates.entries()) {
          candidate.resources = atCommit.computers.find(
            (row) => row.computerId === candidate.computerId,
          )?.reading ?? { status: "unknown", reason: "missing" };
          const read = facts[index];
          if (!read || now < read.started || now - read.started > PLACEMENT_FACT_MAX_AGE_MS) {
            candidate.physicalComputerId = null;
            candidate.projectAccess = "unknown";
            delete candidate.projectSignIn;
            delete candidate.projectBlock;
            delete candidate.projectUnanswered;
            candidate.model = null;
          }
        }
        // Read the direct relationship and CURRENT execution inside the synchronous
        // commitment, after all asynchronous facts. A null device is home only
        // once execution is recorded; an unstarted answer supplies no locality.
        const current = this.options.tasks.get(record.id);
        const continued = current && !existing ? this.continuedOn(current) : undefined;
        const basis = continued?.task;
        const basisComputer = continued ? { computerId: continued.computerId } : undefined;
        const approvedBaseReaders = this.approvedBaseReaders(current);
        const atWork = this.atWork(record.id);
        const evaluate = (compared: PlacementCandidate[]) =>
          evaluatePlacement({
            requirements,
            candidates: compared,
            atWork,
            ...(basisComputer ? { basisComputer } : {}),
            ...(approvedBaseReaders ? { approvedBaseReaders } : {}),
            reservations: pending.flatMap((task) =>
              task.placement
                ? [
                    {
                      orderId: task.placement.snapshot.orderId,
                      physicalComputerId: task.placement.snapshot.physicalComputerId,
                      demand: task.placement.snapshot.demand,
                    },
                  ]
                : [],
            ),
            ...(existing ? { boundComputer: { computerId: existing.snapshot.computerId } } : {}),
            ...(pick && !existing ? { pick } : {}),
          });
        let decision = evaluate(candidates);
        // A captain's Start now starts at once: inside its computer's hours
        // when one has room, else on one outside them, and on a Mac short on
        // memory that takes one task only when neither has.
        if ((!decision.chosen || decision.oneTask) && reading.captainStart && closed.size > 0) {
          const opened = candidates.map(({ outsideHours: _closed, ...open }) => open);
          const anyHour = evaluate(opened);
          if (!decision.chosen || (anyHour.chosen && !anyHour.oneTask)) {
            candidates = opened;
            decision = anyHour;
          }
        }
        const chosen = decision.chosen;
        const nameOf = (id: string | null) =>
          computers.find((row) => row.computerId === id)?.name ?? "The other computer";
        leftOut = leftOutComputers({
          project: repo.placementRequirements,
          requirements,
          candidates,
          evaluations: decision.candidates,
        }).map((left) => ({
          ...left,
          name: nameOf(left.computerId),
          ...(chosen ? { took: nameOf(chosen.computerId) } : {}),
        }));
        if (!chosen && decision.picked === "wait" && pick) {
          const away =
            !this.options.work.inReach(pick.computerId ?? "") && pick.computerId !== null;
          const direction = saved?.direction;
          const waitingFor = pick.computerId === null ? null : nameOf(pick.computerId);
          const oneTaskTaken = decision.candidates.some(
            (row) => row.computerId === pick.computerId && row.oneTaskTaken,
          );
          wait = {
            wait:
              pick.mode === "hold"
                ? placementDirectedHoldWait(waitingFor, direction)
                : // A direction that decided is the reason it waits for this one computer.
                  oneTaskTaken && !direction
                  ? ONE_TASK_ROOM_WAIT
                  : placementPickedWait(waitingFor, away, direction),
            ...(leftOut.length ? { leftOut } : {}),
          };
          return undefined;
        }
        if (!chosen) {
          const held = floorHold(decision.candidates);
          // A fresh reading's system, else the one the computer last said.
          const unserved = unservedSystems(
            requirements.systems,
            computers.map((computer, index) => ({
              name: computer.name,
              system: candidates[index]?.system ?? computer.system,
            })),
          );
          // The model the captain named, served on no computer whose models were read.
          const named = decision.candidates.find((row) => row.model?.named)?.model?.named?.model;
          const namedUnserved =
            named && !decision.candidates.some((row) => row.model?.named?.served)
              ? named
              : undefined;
          const shown = placementWait(
            decision.candidates.map((row) => ({
              name: nameOf(row.computerId),
              ...(row.computerId === null ? { here: true as const } : {}),
              rejections: row.rejections,
              ...(row.reach ? { reach: row.reach } : {}),
              ...(this.updating(row.computerId) ? { updating: true as const } : {}),
              ...(this.restarting(row.computerId) ? { restarting: true as const } : {}),
              capacity: row.capacity,
              ...(row.oneTaskTaken ? { oneTaskTaken: true as const } : {}),
              opensAt: closed.get(row.computerId) ?? undefined,
            })),
            requirements.demand,
            namedUnserved,
          );
          // A wait for the level is held on that level's reset alone.
          const signIn = held ? undefined : signInHold(candidates, decision.candidates);
          const useOnOnly =
            shown.kind === "model" && !held && !signIn && leftOutHold(decision.candidates);
          wait = {
            wait: shown,
            ...(useOnOnly ? { useOnOnly } : {}),
            ...(held ? { held } : {}),
            ...(signIn
              ? { signIn: { ...signIn, place: this.forgeWord(origin, signIn.host) } }
              : {}),
            ...(unserved ? { unserved } : {}),
            ...(namedUnserved && shown.kind === "model" ? { namedUnserved } : {}),
            ...(leftOut.length ? { leftOut } : {}),
          };
          return undefined;
        }
        routed = this.options.router.commit(record.id, chosen.model);
        const model = chosen.model.result.choice;
        // A commitment names its model. The runtime default names none, so that
        // start takes the existing unrouted start there, the way it would with
        // routing off, and holds no reservation.
        if (!model) {
          onDefault = {
            computerId: chosen.computerId,
            name: nameOf(chosen.computerId),
            ...(decision.oneTask ? { oneTask: true as const } : {}),
          };
          this.defaultStarts.set(record.id, chosen.physicalComputerId);
          return undefined;
        }
        // The chosen candidate is retained even for a fleet exceeding the explanation cap.
        const rows = [...decision.candidates]
          .sort(
            (a, b) =>
              Number(b.computerId === chosen.computerId) -
              Number(a.computerId === chosen.computerId),
          )
          .slice(0, 64);
        // A Windows home's own system has no published word: its row says it.
        const systems = publishedSystems(requirements.systems);
        const snapshot: PlacementSnapshot = {
          version: 1,
          at: Date.now(),
          computerId: chosen.computerId,
          computerName: nameOf(chosen.computerId),
          physicalComputerId: chosen.physicalComputerId,
          orderId: `prepare:${randomUUID()}`,
          ...(origin ? { origin } : {}),
          ...(decision.basisPreferred && basis && basisComputer
            ? {
                basis: {
                  taskId: basis.id,
                  taskKey: basis.key,
                  computerId: basisComputer.computerId,
                },
              }
            : {}),
          ...(decision.picked === "start" && pick
            ? {
                picked: {
                  ...(pick.source ? { source: pick.source } : {}),
                  ...(saved?.direction ? { direction: directionQuote(saved.direction) } : {}),
                },
              }
            : {}),
          ...(decision.oneTask ? { oneTask: true as const } : {}),
          demand: requirements.demand,
          model,
          acceptedFallback: options.ignoreAsk === true,
          requirements: {
            ...(systems ? { systems } : {}),
            chips: requirements.chips,
            tools: requirements.tools,
            profile: requirements.profile,
            ...(requirements.inherited.length ? { inherited: requirements.inherited } : {}),
          },
          candidateCount: decision.candidates.length,
          candidates: rows.map((row) => {
            const read =
              facts[computers.findIndex((computer) => computer.computerId === row.computerId)];
            const said = candidates.find((each) => each.computerId === row.computerId);
            return {
              computerId: row.computerId,
              name: nameOf(row.computerId),
              physicalComputerId: row.physicalComputerId,
              rejections: row.rejections.filter((reason) => reason !== "outside-hours"),
              ...(row.rejections.includes("outside-hours") ? { outsideHours: true as const } : {}),
              ...(row.reach ? { reach: row.reach } : {}),
              ...(this.updating(row.computerId) ? { updating: true as const } : {}),
              ...(this.restarting(row.computerId) ? { restarting: true as const } : {}),
              missingTools: row.missingTools,
              ...(said?.system ? { system: said.system } : {}),
              ...(said?.chip ? { chip: said.chip } : {}),
              reading: row.resources,
              factsAgeMs: read ? Math.max(0, now - read.started) : null,
              capacity: row.capacity,
              reserved: row.reserved,
              remaining: row.remaining,
              model: row.model?.result.choice ?? null,
              preferenceRank: Number.isFinite(row.model?.preferenceRank)
                ? (row.model?.preferenceRank ?? null)
                : null,
            };
          }),
        };
        return snapshot;
      });
      if (onDefault && routed) {
        const reason = placementReasonNote({
          computerId: onDefault.computerId,
          computerName: onDefault.name,
          ...(onDefault.oneTask ? { oneTask: true as const } : {}),
        });
        this.options.tasks.note(record.id, reason.text, {
          news: true,
          feed: true,
          data: reason.data,
        });
        return {
          computerId: onDefault.computerId,
          routed,
          ...(leftOut.length ? { leftOut } : {}),
        };
      }
      if (!committed || !routed) return wait;
      const pool =
        facts[computers.findIndex((row) => row.computerId === committed.snapshot.computerId)]?.pool;
      return {
        computerId: committed.snapshot.computerId,
        ...(routed ? { routed } : {}),
        ...(leftOut.length ? { leftOut } : {}),
        accountId: pool?.modelAccounts.get(
          `${committed.snapshot.model.provider}/${committed.snapshot.model.id}`,
        ),
      };
    });
    if (ask && this.options.chooser) {
      // Asked outside the routing order, so a slow answer holds no other start.
      const answer = await this.options.chooser.pick(record, repo, shape, ask);
      this.picks.set(record.id, {
        asked,
        pick: answer.pick,
        depends: answer.depends,
        ...(answer.direction ? { direction: answer.direction } : {}),
        quarter,
        using: this.usingNow(computers),
      });
      // The readings are read again: a pick is checked against fresh facts.
      return this.choose(record, repo, prompt, shape, options);
    }
    if (result && "computerId" in result) {
      // The captain's Start now runs until the task closes, through hours its computer takes no work.
      if (options.captainStart) {
        const watch = this.options.tasks.get(record.id)?.shape?.hours_watch;
        if (!watch?.startNow)
          this.options.tasks.placement.setHoursWatch(record.id, { ...watch, startNow: true });
      }
      this.picks.delete(record.id);
    }
    return result;
  }

  /** Every computer that takes work, by id, this one first as null, for `HoursEnd`. */
  hoursComputers(): (string | null)[] {
    return [
      null,
      ...this.options
        .devices()
        .filter(deviceTakesWork)
        .map((device) => device.id),
    ];
  }

  /** The hours a computer takes work the app places (`hoursOf`), null for this one; undefined is any time. */
  hoursOf(computerId: string | null): WorkHours | undefined {
    return this.options.hoursOf?.(computerId);
  }

  /** Whether someone uses each computer now, by its fresh reading, as one comparable text. */
  private usingNow(computers: readonly { computerId: string | null }[]): string {
    const live = this.options.resources.snapshot().computers;
    return computers
      .map(({ computerId }) => `${computerId ?? ""}=${usingOf(live, computerId) ?? "?"}`)
      .sort()
      .join(",");
  }

  /**
   * The computers the decision model chooses among: each that can run the
   * task apart from room and which computer serves the better model, and
   * each out of reach that last said it runs a system the task allows and
   * is not bound elsewhere.
   */
  private choices(
    record: TaskRecord,
    requirements: ReturnType<typeof resolvePlacementRequirements>,
    computers: readonly { computerId: string | null; name: string; system?: string }[],
    candidates: readonly PlacementCandidate[],
  ): ComputerChoiceComputer[] {
    const current = this.options.tasks.get(record.id);
    const approvedBaseReaders = this.approvedBaseReaders(current);
    const decision = evaluatePlacement({
      requirements,
      candidates,
      ...(approvedBaseReaders ? { approvedBaseReaders } : {}),
      reservations: this.options.tasks.placement.pendingPlacements().flatMap((task) =>
        task.placement
          ? [
              {
                orderId: task.placement.snapshot.orderId,
                physicalComputerId: task.placement.snapshot.physicalComputerId,
                demand: task.placement.snapshot.demand,
              },
            ]
          : [],
      ),
    });
    const continued = current ? this.continuedOn(current) : undefined;
    const live = this.options.resources.snapshot().computers;
    const using = new Map(
      computers.map(({ computerId }) => [computerId, usingOf(live, computerId)]),
    );
    return decision.candidates.flatMap((row, index): ComputerChoiceComputer[] => {
      const computer = computers[index];
      if (!computer) return [];
      const base = {
        computerId: row.computerId,
        name:
          row.computerId === null ? (this.options.homeName?.() ?? computer.name) : computer.name,
        here: row.computerId === null,
        continued: continued !== undefined && continued.computerId === row.computerId,
        ...(using.get(row.computerId) !== undefined
          ? { using: using.get(row.computerId) as boolean }
          : {}),
      };
      if (pickable(row)) {
        // A heavy-run line with runs waiting is busy too. Room here reads
        // measured use while the line admits by declared needs, so a computer
        // can read room with dozens of runs waiting, and a direction allowing
        // another computer only while this one is busy would never send work on.
        const busy =
          row.rejections.some((each) => each === "cpu-busy" || each === "memory-busy") ||
          lineWaits(live, row.computerId);
        const choice = row.model?.result.choice;
        return [
          {
            ...base,
            status: busy ? "busy" : "room",
            ...(!busy && row.score !== null ? { roomFor: Math.floor(row.score) } : {}),
            ...(choice ? { model: `${choice.provider}/${choice.id}` } : {}),
            bestModel: !row.rejections.includes("model-preferred-elsewhere"),
          },
        ];
      }
      const away =
        row.rejections.includes("out-of-reach") &&
        !row.rejections.includes("bound-elsewhere") &&
        computer.system !== undefined &&
        requirements.systems.some((system) => system === computer.system);
      return away ? [{ ...base, status: "away" }] : [];
    });
  }

  /**
   * The computers whose start can read the approved version this task
   * starts on (`TaskGraph.approvedBase`); undefined when it starts on none.
   * This computer fetches that version from its pushed branch
   * (`WorkspaceService.approvedBaseAt`), while a computer that runs work
   * reads it only from the working copy it holds, by the earlier part's
   * recorded computer (`CrewStarts.placedApprovedBase`).
   */
  private approvedBaseReaders(current: TaskRecord | undefined): (string | null)[] | undefined {
    const approved = current ? this.options.tasks.graph.approvedBase(current) : undefined;
    return approved ? [null, approved.task.deviceId ?? null] : undefined;
  }

  /**
   * Where the work this task continues ran: its basis, else the task a
   * follow-up was filed from, once that one started.
   */
  private continuedOn(
    current: TaskRecord,
  ): { task: TaskRecord; computerId: string | null } | undefined {
    const relation = this.options.tasks.graph.basisOf(current);
    const basis = relation?.verified ? this.options.tasks.resolve(relation.ref) : undefined;
    const origin = basis ?? this.options.tasks.graph.discoveredOrigins(current.id)[0];
    return origin && origin.startedAt !== null
      ? { task: origin, computerId: origin.deviceId ?? null }
      : undefined;
  }

  /** A sample begun after running was confirmed includes demand; never subtract it twice.
   * After restart/reconnect running must be witnessed again, then a NEW sample must follow.
   * A sample's start is the receiver's own, never rebuilt from its age and a second clock read.
   */
  reconcile(): void {
    const now = this.now();
    for (const task of this.options.tasks.placement.pendingPlacements()) {
      const placement = task.placement;
      if (!placement || !this.options.running(task)) {
        this.runningSince.delete(task.id);
        continue;
      }
      const since = this.runningSince.get(task.id);
      if (since === undefined) {
        this.runningSince.set(task.id, now);
        continue;
      }
      const began = this.options.resources.sampledAt(placement.snapshot.computerId);
      // A witness taken just before a sample was asked for counts for that sample.
      if (began !== undefined && began >= since) {
        this.options.tasks.placement.releasePlacement(
          task.id,
          placement.snapshot.orderId,
          "observed",
        );
        this.runningSince.delete(task.id);
      }
    }
  }

  /** Notes each pending task running now, before a sample that will include it. */
  private witness(): void {
    const now = this.now();
    for (const task of this.options.tasks.placement.pendingPlacements()) {
      if (!this.options.running(task)) this.runningSince.delete(task.id);
      else if (!this.runningSince.has(task.id)) this.runningSince.set(task.id, now);
    }
  }

  /** Late facts never overrule a changed task, parent choice or project. */
  private stillCurrent(record: TaskRecord, repo: RepoView): boolean {
    const current = this.options.tasks.get(record.id);
    if (
      !current ||
      current.status !== "open" ||
      current.branch ||
      current.sessionFile ||
      current.repoId !== record.repoId ||
      current.parentId !== record.parentId ||
      current.prompt !== record.prompt ||
      JSON.stringify(current.intent) !== JSON.stringify(record.intent) ||
      JSON.stringify(current.shape) !== JSON.stringify(record.shape) ||
      this.options.eligible?.(current) === false
    )
      return false;
    const latest = this.options.repo(repo.id);
    return Boolean(
      latest &&
        JSON.stringify([
          latest.path,
          latest.origin,
          latest.runsOn,
          latest.placementRequirements,
          latest.runsIn,
        ]) ===
          JSON.stringify([
            repo.path,
            repo.origin,
            repo.runsOn,
            repo.placementRequirements,
            repo.runsIn,
          ]),
    );
  }

  /** The facts as one task reads them: tasks of many projects share a read, never its pool. */
  private async factsFor(
    taskId: string,
    ...asked: Parameters<AutomaticPlacement["facts"]>
  ): Promise<TaskFacts | null> {
    const read = await this.facts(...asked);
    if (!read) return null;
    const { poolFor, ...facts } = read;
    return { ...facts, ...(poolFor ? { pool: poolFor(taskId) } : {}) };
  }

  /**
   * Whether a computer's own sign-in opens a project now, for the tasks
   * held on the organization that stopped it (`OrganizationWaits`): asked of
   * the computer that holds the sign-in, null being the first mate's.
   */
  async projectReading(
    computerId: string | null,
    origin: string,
    account?: string,
  ): Promise<ProjectReading> {
    if (computerId)
      return projectReadingOf(
        (await this.facts(computerId, tmpdir(), [], withoutSignIn(origin), account))?.facts,
      );
    const ask = { ...(account ? { account } : {}), fresh: true };
    return (await this.options.projectReading?.(origin, ask)) ?? { reads: "unknown" };
  }

  private facts(
    id: string | null,
    cwd: string,
    tools: string[],
    origin?: string,
    account?: string,
  ): Promise<Facts | null> {
    if (id && !speaksSince(this.options.work.version(id)?.contract ?? "", PLACEMENT_FACTS_SINCE))
      return Promise.resolve(null);
    // This computer's sign-ins are part of its read: a project's access read
    // before a sign-in came back says it lacks that sign-in, and a waiting
    // task that start resumes would be held again on it at once.
    const signIns =
      id === null
        ? this.options.forgeSignIns?.()?.map((each) => [each.key ?? each.host, each.state])
        : undefined;
    const key = `${id ?? "home"}\n${JSON.stringify({ origin, account, tools, cwd: id === null ? cwd : undefined, signIns })}`;
    const previous = this.reads.get(key);
    if (previous && this.now() - previous.started < 2_000) return previous.result;
    const started = this.now();
    const generation = id ? (this.generations.get(id) ?? 0) : 0;
    // A computer without the change refuses a field it does not know.
    const named =
      account && id && listsChange(this.options.work.version(id)?.changes, PROJECT_ACCOUNT_ASKED);
    const request = {
      tools,
      ...(origin ? { origin } : {}),
      ...(named ? { account } : {}),
    };
    const ending = new AbortController();
    const reading = id
      ? this.options.work.ask(id, PLACEMENT_FACTS_ORDER, [request]).then((raw) => {
          const answer = placementFactsAnswerSchema.parse(raw);
          const signIns = narrowServedThere(
            this.options.laid ? this.options.laid(answer.signIns) : answer.signIns,
            this.options.protectedIds,
          );
          const catalog = this.options.catalog();
          const now = Date.now();
          const poolFor = (taskId: string) => {
            const selector = this.options.selectors().over(id, () => signIns);
            const poolOf = (choice: PoolChoice) =>
              actualComputerPool(id, signIns, catalog, now, choice);
            const pool = poolOf(choiceThere(selector, signIns, taskId));
            return (
              pool && {
                ...withLeftOut(pool, poolOf(choiceWhateverUseOn(selector))),
                deviceId: id,
              }
            );
          };
          return {
            facts: answer,
            signIns: answer.signIns,
            poolFor,
            started,
            generation,
          };
        })
      : (this.options.localFacts ?? readPlacementFacts)(request, cwd, {
          signal: ending.signal,
          knownForgeHosts: this.options.knownForgeHosts?.() ?? [],
          projectBlock: async (asked) => {
            const reading = await this.options.projectReading?.(asked);
            return reading?.reads === "blocked" ? reading.block : undefined;
          },
        }).then((facts) => ({
          facts,
          started,
          generation,
        }));
    // Keep the ask single-flight even when it times out. A reconnect invalidates it.
    let done!: (value: Facts | null) => void;
    const result = new Promise<Facts | null>((resolve) => {
      done = resolve;
    });
    // At the limit this computer's read answers with what it has, a check
    // still waiting reading unknown on its own (`readPlacementFacts`); a
    // reader that does not answer then, and another computer's ask, read
    // nothing. The limit comes from `AbortSignal.timeout`, so a unit test
    // that reads a stand-in project host counts it on its load clock
    // (`requestDeadlinesOnLoadClock`). Node keeps a timeout signal only
    // while a listener holds it, so the listener stays until the read ends;
    // its timer never holds the process open.
    const limit = AbortSignal.timeout(RESOURCE_READ_TIMEOUT_MS);
    const atLimit = () => {
      ending.abort();
      setTimeout(() => done(null), 0).unref();
    };
    limit.addEventListener("abort", atLimit, { once: true });
    const held = { result, started: Infinity };
    this.reads.set(key, held);
    void reading
      .then(
        (value) => {
          const physical = value.facts.physicalComputerId;
          if (physical) this.physicalIds.set(id ?? "", physical);
          done(value);
        },
        () => done(null),
      )
      .finally(() => {
        limit.removeEventListener("abort", atLimit);
        if (this.reads.get(key) === held) held.started = started;
      });
    return result;
  }

  /**
   * Why a started task cannot run on `computerId` (null is this Mac), called
   * `name`, once moved there, read from the facts a start reads (docs/helper.md, "Moving
   * a started task"): the system and chip the project and task allow, the
   * programs they require, and, for a project that lives on a forge, that
   * computer's own sign-in there. A fact that cannot be read refuses too.
   * Undefined when nothing stops it.
   */
  async moveRefusal(
    record: Pick<TaskRecord, "shape" | "startedAt" | "runsIn">,
    repo: RepoView | undefined,
    computerId: string | null,
    name: string,
  ): Promise<MoveRefusal | undefined> {
    const requirements = resolvePlacementRequirements({
      ...(repo?.placementRequirements ? { project: repo.placementRequirements } : {}),
      ...(record.shape?.placement_requirements
        ? { task: record.shape.placement_requirements }
        : {}),
      home: this.options.home?.() ?? thisDeviceSystem(),
      workingCopy: true,
      runsIn: runsInOf(record, repo),
    });
    const there = computerId === null ? null : name;
    const origin = repo?.origin ? withoutSignIn(repo.origin) : undefined;
    const read = await this.facts(
      computerId,
      repo?.path ?? tmpdir(),
      requirements.tools,
      origin,
      repo?.forgeAccount,
    );
    if (!read) {
      // Only a computer connected on a version that never answers these
      // facts answered at all; one that dropped its connection has no version.
      const version = computerId === null ? undefined : this.options.work.version(computerId);
      const silent =
        computerId !== null && (!version || speaksSince(version.contract, PLACEMENT_FACTS_SINCE));
      return platformUnread(there, silent);
    }
    const { system, chip, tools } = read.facts;
    if (!system || !requirements.systems.includes(system))
      return otherSystem(there, system, requirements.systems);
    if (!chip || !requirements.chips.includes(chip))
      return otherChip(there, chip, system, requirements.chips);
    const missing = requirements.tools.filter((tool) => tools[tool] !== "available");
    if (missing.length) return missingPrograms(there, missing);
    // Only a forge's sign-in refuses (INF-1772 R8, the captain: "except for when the project
    // is on a forge that isn't signed in on the destination machine"), read from that
    // computer's own sign-ins, never from whether the project answered; a project in a
    // plain folder or kept here only crosses in a bundle.
    const where = origin ? forgeOf(origin, this.options.knownForgeHosts?.() ?? []) : undefined;
    if (!where?.host || where.kind === "git" || where.kind === "none") return undefined;
    const host = where.host;
    // One reading for both destinations: each computer's own list of sign-ins
    // and their health, where a lapsed one is no sign-in, and no list or a
    // sign-in in unknown health (its file unreadable, or not read yet) is unread.
    const signIns =
      computerId === null ? this.options.forgeSignIns?.() : read.signIns?.forges?.signIns;
    const signIn = signIns?.find((each) => each.host === host);
    if (!signIns || signIn?.state === "unknown") return signInUnread(there, host);
    if (repo && (!signIn || signIn.state === "needs_reauth"))
      return notSignedIn(there, host, repo.name);
    return undefined;
  }

  /**
   * Where Automatic sends a started task whose heavy run waits in the line on
   * the computer it runs on (docs/heavy-runs.md, "Waiting work that moves"):
   * the question a start asks, with that computer busy and each of `to` with
   * room, so the standing directions and the task's own words hold for a move
   * as they do for a start. With the use off the one with the most room takes
   * it. `stays` is an answer that keeps it where it is; `unsure` one that
   * settles nothing while some direction applies that might.
   */
  async moveTarget(
    record: TaskRecord,
    to: readonly { computerId: string | null; roomFor: number }[],
  ): Promise<{ computerId: string | null } | "stays" | "unsure"> {
    const most = to.reduce<(typeof to)[number] | undefined>(
      (best, each) => (best && best.roomFor >= each.roomFor ? best : each),
      undefined,
    );
    const repo = record.repoId ? this.options.repo(record.repoId) : undefined;
    const chooser = this.options.chooser;
    if (!most) return "stays";
    if (!repo || !chooser?.allowed()) return most;
    const on = record.deviceId ?? null;
    const asked = [on, ...to.map((each) => each.computerId)]
      .map((id) => id ?? "")
      .join("\n")
      .concat(`\n#${chooser.askKey?.(record, repo) ?? ""}`);
    const quarter = quarterHourOf(this.options.clock?.() ?? Date.now());
    const kept = this.moveAnswers.get(record.id);
    let answer = kept?.answer;
    if (!kept || kept.asked !== asked || (!kept.lasts && kept.quarter !== quarter)) {
      const live = this.options.resources.snapshot().computers;
      const continued = this.continuedOn(record);
      const devices = new Map(this.options.devices().map((device) => [device.id, device]));
      const row = (computerId: string | null) => {
        const using = usingOf(live, computerId);
        const device = computerId === null ? undefined : devices.get(computerId);
        return {
          computerId,
          name: device ? deviceLabel(device) : (this.options.homeName?.() ?? HERE.This),
          here: computerId === null,
          continued: continued !== undefined && continued.computerId === computerId,
          ...(using === undefined ? {} : { using }),
        };
      };
      answer = await chooser.pick(record, repo, record.shape ?? { kind: "unclear" }, [
        { ...row(on), status: "busy" },
        ...to.map((each) => ({
          ...row(each.computerId),
          status: "room" as const,
          roomFor: each.roomFor,
        })),
      ]);
      this.moveAnswers.set(record.id, {
        asked,
        quarter,
        // Only a sure answer that holds nothing for now and rests on nobody's use holds past its quarter hour.
        lasts: answer.sure === true && !answer.depends.notNow && !answer.depends.someone,
        answer,
      });
    }
    if (!answer?.sure && chooser.alone?.(repo) !== false) return "unsure";
    if (!answer?.pick) return most;
    const picked = answer.pick;
    const picks =
      picked.mode === "start"
        ? to.find((each) => each.computerId === picked.computerId)
        : undefined;
    return picks ?? "stays";
  }

  /** "GitHub" for github.com, else the host's own address (`forgePlace`). */
  private forgeWord(origin: string | undefined, host: string): string {
    const where = origin ? forgeOf(origin, this.options.knownForgeHosts?.() ?? []) : undefined;
    return (where?.host === host ? forgePlace(where) : undefined) ?? host;
  }

  private now(): number {
    return this.options.now?.() ?? performance.now();
  }
}

/** Whether someone uses a computer now, by its fresh reading; undefined where it cannot tell. */
/** Whether a computer's fresh heavy-run line reading holds a run waiting to start. */
function lineWaits(
  live: readonly { computerId: string | null; load?: ComputerLoadReading }[],
  computerId: string | null,
): boolean {
  const load = live.find((row) => row.computerId === computerId)?.load;
  return load?.status === "fresh" && load.runs.some((run) => run.state === "waiting");
}

function usingOf(
  live: readonly { computerId: string | null; reading: ComputerResourceReading }[],
  computerId: string | null,
): boolean | undefined {
  const reading = live.find((row) => row.computerId === computerId)?.reading;
  return reading?.status === "fresh" ? reading.observation.someoneUsing : undefined;
}
