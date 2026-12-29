import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { speaksInfinitaryNames } from "@shared/contractFeatures";
import { preparedPublicationRemote } from "@shared/contributions";
import { HERE } from "@shared/deviceNames";
import { computerForgeName } from "@shared/deviceSetup";
import type { FmEvent } from "@shared/events";
import { forgeOf, withoutSignIn } from "@shared/forge";
import { said, saidLine, saidPart } from "@shared/i18n/said";
import { SaidError } from "@shared/i18n/saidError";
import type { AwayCopy } from "@shared/placement";
import { moveOutOfReachSaid } from "@shared/recordBar";
import {
  CHECKED_FILES_MAX_PER_ORDER,
  SOURCE_REF_FROM,
  type WorkingCopyBase,
  type WorkOrderChannel,
  type WorkOrderResponse,
  workOrders,
} from "@shared/work";
import type {
  BundledRef,
  CheckedOut,
  OwnEarlierAt,
  ReadableRef,
  Unpushed,
} from "@shared/workCopies";
import { commitSchema } from "@shared/workIdentity";
import {
  type CheckedFile,
  type ComputerCopiesSide,
  CopyKeptThere,
  copyShapeOf,
  type FileCheck,
  retireCopy,
} from "../computers/copies";
import { type ClosedCopy, retireClosedCopy } from "../computers/copyClose";
import { DeviceOutOfReachError } from "../connection/connection";
import { ComputerBehindError, contractChange, listsChange } from "../connection/contractChanges";
import { runtimeRefusal } from "../environments/runtimeFacts";
import { writePiece } from "../files/pieces";
import { KeyedTurns } from "../keyedTurns";
import { type AppPaths, crewmatePlacedDir } from "../paths";
import { TaskService } from "../tasks/taskService";
import { bundleRef, commitOf, takeBundle } from "../workspace/bundles";
import { ForgeAuthRequiredError, OrganizationBlocksError } from "../workspace/forgeAuth";
import { git } from "../workspace/git";
import { arrivingBranchTaken, type LandingCheck } from "../workspace/landingRehearsal";
import type { ApprovedVersion } from "../workspace/stackedBase";
import {
  defaultTaskBranch,
  markTaskBranch,
  taskOfBranch,
  unmarkTaskBranch,
} from "../workspace/taskBranches";
import {
  awayCopyRefFor,
  checkedOutRefFor,
  type DependencyInstall,
  KEPT_REF_PREFIX,
  keptRefFor,
  keptRefsFor,
  OLDER_KEPT_REF_PREFIX,
  sourceRefFor,
  type WorktreeAcquisition,
} from "../workspace/workspaceService";
import { PlacedArtifactWrites } from "./placedArtifactWrites";
import { PlacedMoves } from "./placedMoves";
import type { MoveCheckInput } from "./placedRehearsal";
import { seedProject } from "./placedSeed";
import { sendSourceFile } from "./sourceFiles";
import { FOLLOWS_PROJECT_ADDRESS, type WorkDevices } from "./workDevices";
import {
  needWorkingBranch,
  takesWorkingBranch,
  workingCopyAccount,
  workingCopyRunsIn,
} from "./workingCopyAccount";

/**
 * The home's side of a task's working copy on a computer that runs work
 * (docs/helper.md, "Its working copies"): it asks that computer to make
 * one, install it and say what it holds, brings the task's branch here
 * before this Mac's own git reads it, writes a downloaded artifact into it
 * there, and, once the task closes, takes its kept work here before that
 * computer deletes it; a working copy there whose task this Mac no longer
 * records goes by the rule this Mac's own leftover working copies follow
 * (`retireLeftover`). Everything that crosses goes over the connection
 * (`WorkDevices`), and the work itself as a git bundle, never through where
 * the project lives.
 */

/** A task's working copy on that computer, as the supervisor starts it. */
export type PlacedCopy = {
  /** Its folder there, which the crewmate runs in. */
  cwd: string;
  branch: string;
  /** How that computer got it, absent when it was already there. */
  acquired?: WorktreeAcquisition;
};

export type PlacedCopiesOptions = {
  tasks: TaskService;
  devices: WorkDevices;
  paths: AppPaths;
  /** The home's repository for a task: its project's, or this Mac's own local workspace. */
  homeRepo: (repoId: string | null) => Promise<string | undefined>;
  /**
   * Fetches the repository's default branch from where the project lives,
   * bounded and never prompting (`WorkspaceService.dispatchBase`); absent,
   * nothing is fetched.
   */
  refreshDefaultBranch?: (repoDir: string) => Promise<unknown>;
  /**
   * The project's folder here is missing as a task's branch would come into
   * it: the words refusing it, naming the folder and its repair (INF-572).
   */
  folderMissing?: (repoId: string, taskId: string) => string;
  /** A project's saved address where it lives, cloned from while its folder here is missing. */
  projectOrigin?: (repoId: string) => string | null | undefined;
  /**
   * The branch a task's work goes into, by name (`branchWorkGoesInto`): its own when the
   * task is named, else the project's working branch; a local copy there starts on it.
   */
  workingBranch?: (repoId: string, taskId?: string) => string | null | undefined;
  /** Every project's id, to find the one a leftover working copy there was cloned from. */
  projects: () => readonly string[];
  /** A paired computer's name, as Devices lists it. */
  deviceName: (deviceId: string) => string;
  projectName: (repoId: string) => string | undefined;
  /** A project's code-host account by its number (docs/forge.md, "Several accounts on one host"). */
  projectAccount?: (repoId: string) => string | undefined;
  broadcastEvent: (event: FmEvent) => void;
  now: () => number;
  log: (line: string) => void;
  /**
   * Closes the task's conversation there for good, with what the home knows
   * of it and its report noted on the task's timeline
   * (`PlacedSessions.closeThere`); a move names its own order.
   */
  closeThere: (deviceId: string, taskId: string, orderId?: string) => Promise<unknown>;
  /** A copy a task left on a computer it moved off while out of reach is kept now (`keepAwayCopy`). */
  awayCopyKept?: (taskId: string) => void;
  /** A closed task's work is saved home and its copy there removed (`retire`). */
  workHome?: (taskId: string) => void;
  /**
   * Brings home what the task's conversation record there holds past this
   * Mac's copy (`PlacedSessions.copyRecordThere`), before its folder there goes.
   */
  copyRecordThere: (deviceId: string, taskId: string) => Promise<void>;
  /** The tasks that computer holds a folder for, as it says now; absent, none are listed. */
  heldThere?: (deviceId: string) => Promise<string[]>;
  /**
   * The task's working copy folder there as that computer's roster names it,
   * for a computer older than `working-copy-shape.md`, whose status names none.
   */
  copyFolder?: (deviceId: string, taskId: string) => string | undefined;
};

/** The most commits the home names as ones it has when it asks for a bundle. */
const HAVE_MAX = 64;

/** A working copy there reads its unpushed commits (`working-copy-unpushed.md`). */
const WORKING_COPY_UNPUSHED = contractChange("working-copy-unpushed");
/** A working copy there moves the task's branch mark to a rebuilt branch (`working-copy-adopt-branch.md`). */
const WORKING_COPY_ADOPT_BRANCH = contractChange("working-copy-adopt-branch");
/** A review handoff reads the commits and paths since the reviewer's last read there (`review-since-read.md`). */
const REVIEW_SINCE_READ = contractChange("review-since-read");
const MERGE_FILE_STATS = contractChange("merge-file-stats");
/** Approved versions a rebase replayed under a change, left out of its line count (`replayed-line-count.md`). */
const REPLAYED_LINE_COUNT = contractChange("replayed-line-count");
/** A batch version's own earlier versions of a change, counted as its own (`own-earlier-line-count.md`). */
const OWN_EARLIER_LINE_COUNT = contractChange("own-earlier-line-count");
/** A keep there saves always, a retire there discards, and files are checked there (`working-copy-shape.md`). */
const WORKING_COPY_SHAPE = contractChange("working-copy-shape");
/** A computer takes a task of a project the home keeps on itself, from a seed (`local-project-seed.md`). */
const LOCAL_PROJECT_SEED = contractChange("local-project-seed");

export class PreparationUnknown extends Error {}
/** A project with no origin another computer could clone (`originOf`): its history crosses as a seed. */
class NoOriginError extends Error {}
export class PreparationFailed extends Error {}

export class PlacedCopies {
  /** One bring-home or retirement per task at a time, in order. */
  private readonly chains = new KeyedTurns();
  /**
   * One landing or read of the task's refs here at a time (`landing`):
   * git writes a ref before this Mac records what came with it, so a read
   * between the two would name the new commit without when it came.
   */
  private readonly landings = new KeyedTurns();
  private stopping = false;
  /** Tasks whose working copy there is retired, so a second retirement says nothing twice. */
  private readonly retiredThere = new Set<string>();
  /** Leftover working copies the feed said stay there, by computer and task: said once. */
  private readonly saidLeftover = new Set<string>();
  /** Closed tasks whose copy the feed said stays there at its close: said once. */
  private readonly saidKept = new Set<string>();
  /** Closed tasks whose kept copy a contact listed: listed once while this Mac runs, as its own are at boot. */
  private readonly listedKept = new Set<string>();

  private readonly moves: PlacedMoves;
  private readonly artifacts: PlacedArtifactWrites;

  constructor(private readonly options: PlacedCopiesOptions) {
    this.moves = new PlacedMoves(options, {
      serial: (key, run) => this.serial(key, run),
      ask: (deviceId, channel, args) => this.ask(deviceId, channel, args),
      take: (deviceId, taskId, repoDir, ref, to) => this.take(deviceId, taskId, repoDir, ref, to),
      download: (deviceId, taskId, ref, size, dir, file) =>
        this.download(deviceId, taskId, ref, size, dir, file),
      seed: (deviceId, taskId) => this.seed(deviceId, taskId),
      movingOrigin: (deviceId, taskId, repoId) => this.movingOrigin(deviceId, taskId, repoId),
    });
    this.artifacts = new PlacedArtifactWrites(options, (deviceId, channel, args) =>
      this.ask(deviceId, channel, args),
    );
  }

  /**
   * Asks the computer for the task's working copy: the project cloned there
   * once from where it lives, then a working copy on the task's branch. The
   * feed says when it cloned the project.
   */
  async prepare(
    deviceId: string,
    taskId: string,
    repoId: string | null,
    base?: WorkingCopyBase,
    named?: string,
  ): Promise<PlacedCopy> {
    const name = this.options.deviceName(deviceId);
    const committed = this.options.tasks.get(taskId)?.placement?.snapshot;
    const delivery = this.options.tasks.get(taskId)?.delivery;
    const project: { origin: string; name: string; pushOrigin?: string } | undefined =
      delivery?.publicationOrigin && !base
        ? {
            origin: delivery.publicationOrigin,
            pushOrigin: delivery.publicationPushOrigin,
            name: this.options.projectName(repoId ?? "") ?? "the project",
          }
        : repoId && !base
          ? await this.originOf(repoId).catch((caught: unknown) => {
              if (caught instanceof NoOriginError) return undefined;
              throw caught;
            })
          : undefined;
    // A project kept on this Mac alone, with no origin there to clone: its
    // history crosses as a seed, as the default workspace's does, into a
    // repository there kept for the project (docs/helper.md, "Its working copies").
    const local = repoId && !base && !project ? repoId : undefined;
    if (local && !listsChange(this.options.devices.version(deviceId)?.changes, LOCAL_PROJECT_SEED))
      throw new ComputerBehindError(
        // i18n-exempt: served to the first mate, which words it for the captain.
        `${name} must be updated before it can run tasks of ${this.options.projectName(local) ?? "a project"}, which is kept on ${HERE.this} only.`,
        deviceId,
        LOCAL_PROJECT_SEED,
      );
    const moved = committed?.origin && project && committed.origin !== project.origin;
    const orderId = committed?.orderId ?? `prepare:${taskId}:${this.options.now()}`;
    // A preparation receipt for the former address must not answer this request.
    const routeOrder = moved
      ? `${orderId}:origin:${createHash("sha256").update(project.origin).digest("hex")}`
      : orderId;
    if (moved && !this.followsProjectAddress(deviceId))
      throw new ComputerBehindError(
        `${name} must be updated before this task can follow the project's new address.`,
        deviceId,
        FOLLOWS_PROJECT_ADDRESS,
      );
    // A separate push address goes only to a computer on this home's major.
    if (project?.pushOrigin && !this.options.devices.takesCurrentWork(deviceId))
      throw new PreparationFailed(
        `${name} must be updated before it can push contributions through your fork.`,
      );
    // A projectless builder starts from the home's workspace. Its reviewer
    // already has the builder's repository there, so sends no seed.
    const seed = local
      ? await this.seed(deviceId, taskId, local)
      : repoId || base
        ? undefined
        : await this.seed(deviceId, taskId);
    // The name the task's record holds, else the one this start chose; a
    // computer from before names were sent makes `fm/task-<id>`, and the
    // answer's branch is saved (docs/architecture.md, "A task's branch").
    const branch = this.options.tasks.get(taskId)?.branch || named || undefined;
    const from = repoId && !base ? this.options.workingBranch?.(repoId, taskId)?.trim() : undefined;
    // A working branch cleared meanwhile ends the wait: the start needs no update.
    needWorkingBranch(
      this.options,
      deviceId,
      from,
      name,
      () => !!(repoId && this.options.workingBranch?.(repoId, taskId)?.trim()),
    );
    const account = project ? workingCopyAccount(this.options, deviceId, repoId) : {};
    const runsIn = workingCopyRunsIn(this.options, deviceId, taskId);
    let answer: WorkOrderResponse<"inf:working-copy:prepare">;
    try {
      answer = await this.ask(deviceId, "inf:working-copy:prepare", [
        {
          orderId: routeOrder,
          task: taskId,
          ...(project
            ? {
                project: {
                  origin: project.origin,
                  ...(project.pushOrigin ? { pushOrigin: project.pushOrigin } : {}),
                  ...account,
                },
              }
            : {}),
          ...(base ? { base } : {}),
          ...(seed ? { seed } : {}),
          ...(local ? { local } : {}),
          ...(branch ? { branch } : {}),
          ...(from ? { workingBranch: from } : {}),
          ...runsIn,
        },
      ]);
    } catch (caught) {
      throw new PreparationUnknown(
        `${name} could not confirm this task's working copy: ${messageOf(caught)}`,
        { cause: caught },
      );
    }
    // The host where the project lives wants that computer's own sign-in:
    // the refusal stays typed, so the task waits for the sign-in there and
    // starts by itself once the computer reports it (docs/forge.md, "A
    // computer's own sign-in").
    if ("refused" in answer && answer.refused === "preparation-unknown")
      throw new PreparationUnknown();
    if ("refused" in answer && answer.refused === "preparation-failed") {
      if (committed)
        this.options.tasks.placement.releasePlacement(taskId, committed.orderId, "ended");
      const notReady = answer.runtime && runtimeRefusal(answer.runtime, name);
      if (notReady) throw new SaidError(notReady);
      if (answer.block) throw new OrganizationBlocksError(answer.block);
      throw new PreparationFailed(answer.message);
    }
    if ("refused" in answer) {
      if (committed)
        this.options.tasks.placement.releasePlacement(taskId, committed.orderId, "ended");
      // The host the computer named, so the task waits behind that host's
      // own gate and card, and its sign-in there releases it.
      throw new ForgeAuthRequiredError(
        `${answer.name} requires ${name}'s own sign-in to fetch this project.`,
        answer.host,
        computerForgeName(answer.host),
      );
    }
    if (base && answer.headSha !== base.headSha)
      throw new Error(
        `${name} did not prepare the assigned commit. Update Infinitary there before reviewing.`,
      );
    if (answer.cloned && project) {
      const signIn = answer.signedIn
        ? forgeOf(project.origin).kind === "github"
          ? " with its own GitHub sign-in"
          : " with its own sign-in"
        : "";
      this.options.broadcastEvent({
        type: "firstmate_note",
        text: `${name} cloned ${project.name}${signIn}.`,
      });
    }
    return {
      cwd: answer.dir,
      branch: answer.branch,
      ...(answer.acquired ? { acquired: answer.acquired } : {}),
    };
  }

  /** Refresh an existing ordinary copy before a new turn, not a turn already running. */
  async followProject(
    deviceId: string,
    taskId: string,
    lastOrigin?: string,
  ): Promise<string | undefined> {
    const record = this.options.tasks.get(taskId);
    if (
      !record?.repoId ||
      record.deviceId !== deviceId ||
      !record.branch ||
      record.shape?.kind === "review" ||
      record.delivery?.publicationOrigin
    )
      return undefined;
    const origin = this.options.projectOrigin?.(record.repoId);
    if (!origin || origin === lastOrigin) return origin ?? undefined;
    // Not connected says nothing of its version: the order waits for it to
    // be back, as any order does (`DeviceOutOfReachError`). Connected without
    // the change, it must be updated first.
    if (!this.options.devices.version(deviceId)) throw new DeviceOutOfReachError();
    if (!this.followsProjectAddress(deviceId))
      throw new ComputerBehindError(
        `${this.options.deviceName(deviceId)} must be updated before it can verify this working copy's project address.`,
        deviceId,
        FOLLOWS_PROJECT_ADDRESS,
      );
    const from = takesWorkingBranch(this.options, deviceId)
      ? this.options.workingBranch?.(record.repoId, taskId)?.trim()
      : undefined;
    const answer = await this.ask(deviceId, "inf:working-copy:prepare", [
      {
        task: taskId,
        orderId: `follow-project:${randomUUID()}`,
        project: { origin: withoutSignIn(origin) },
        branch: record.branch,
        ...(from ? { workingBranch: from } : {}),
      },
    ]);
    if ("refused" in answer)
      throw new Error("The working copy could not follow the project's approved address.");
    return origin;
  }

  private followsProjectAddress(deviceId: string): boolean {
    return listsChange(this.options.devices.version(deviceId)?.changes, FOLLOWS_PROJECT_ADDRESS);
  }

  findsReplays(deviceId: string): boolean {
    return listsChange(this.options.devices.version(deviceId)?.changes, REPLAYED_LINE_COUNT);
  }

  /** Reads on the selected computer; never falls back to a stale branch at home. */
  async revision(
    deviceId: string,
    taskId: string,
    headSha?: string,
    builtOn?: string,
    batchBases?: readonly string[],
    freshReading?: boolean,
    /** The version a reviewer conversation last read; a computer without the change is not asked. */
    since?: string,
    fileStats?: true | { base: string },
    /**
     * Approved versions among this computer's last `commitsUnder`, and others
     * of the project where it `findsReplays`; one that answered no
     * `commitsUnder` is never sent any. Only one that `findsReplays` hears
     * which of them merged; an older one counts from no version that lacks
     * the default branch as the change took it.
     */
    countFrom?: readonly ApprovedVersion[],
    /** Sent only to a computer that lists `own-earlier-line-count.md`. */
    ownEarlier?: readonly OwnEarlierAt[],
  ): Promise<WorkOrderResponse<"inf:working-copy:revision">> {
    const repoId = this.options.tasks.get(taskId)?.repoId;
    const working =
      typeof fileStats === "object"
        ? fileStats.base
        : repoId
          ? this.options.workingBranch?.(repoId, taskId)?.trim()
          : undefined;
    if (
      fileStats &&
      !listsChange(this.options.devices.version(deviceId)?.changes, MERGE_FILE_STATS)
    )
      throw new ComputerBehindError(
        "The computer cannot supply a metadata-only change reading.",
        deviceId,
        MERGE_FILE_STATS,
      );
    needWorkingBranch(this.options, deviceId, working, this.options.deviceName(deviceId));
    const landed = this.findsReplays(deviceId)
      ? (countFrom ?? []).flatMap(({ head, landed: merge }) =>
          merge ? [{ version: head, merge }] : [],
        )
      : [];
    return this.ask(deviceId, "inf:working-copy:revision", [
      {
        task: taskId,
        ...(headSha ? { headSha } : {}),
        ...(builtOn ? { builtOn } : {}),
        ...(batchBases?.length ? { batchBases: [...batchBases] } : {}),
        ...(countFrom?.length ? { countFrom: countFrom.map(({ head }) => head) } : {}),
        ...(landed.length ? { landed } : {}),
        ...(ownEarlier?.length &&
        listsChange(this.options.devices.version(deviceId)?.changes, OWN_EARLIER_LINE_COUNT)
          ? { ownEarlier: [...ownEarlier] }
          : {}),
        ...(freshReading ? { freshReading } : {}),
        ...(working ? { workingBranch: working } : {}),
        ...(fileStats ? { fileStats: true as const } : {}),
        ...(since && listsChange(this.options.devices.version(deviceId)?.changes, REVIEW_SINCE_READ)
          ? { since }
          : {}),
      },
    ]);
  }

  /** `seedProject` through this Mac's options and connection to that computer. */
  private seed(deviceId: string, taskId: string, repoId?: string): Promise<string> {
    return seedProject(this.options, deviceId, taskId, repoId, (order) =>
      this.ask(deviceId, "inf:working-copy:seed", [order]),
    );
  }

  /**
   * The commit the task's working copy there has checked out, which the
   * bundle of its starting work leaves out with everything before it, so
   * only the commits that computer lacks cross (INF-5142: a closed task's
   * two commits went with the project's whole history, 91 MB where under
   * 1 MB would do). That computer's new working copy starts from the
   * default branch it just fetched, so when this home lacks the commit, its
   * own default branch is fetched first. Nothing when that computer cannot
   * say, as one on an older contract cannot, or this home still lacks the
   * commit, as when the fetch failed: the whole history crosses as before.
   */
  private async heldThere(deviceId: string, taskId: string, repoDir: string): Promise<string[]> {
    const head = (await this.checkoutAt(deviceId, taskId).catch(() => null))?.head;
    if (!head) return [];
    if (!(await commitOf(repoDir, head)))
      await this.options.refreshDefaultBranch?.(repoDir).catch(() => undefined);
    return (await commitOf(repoDir, head)) ? [head] : [];
  }

  private async checkoutAt(deviceId: string, taskId: string): Promise<CheckedOut | null> {
    const status = await this.ask(deviceId, "inf:working-copy:status", [{ task: taskId }]);
    return status.present ? (status.checkedOut ?? null) : null;
  }

  /**
   * Transfer starting work over the paired connection, not through the
   * project's host. `ref` is a ref here, or the commit its caller found the
   * work at: a retire here can delete a branch while that computer is asked.
   */
  async sourceRef(
    deviceId: string,
    taskId: string,
    repoId: string | null,
    sourceId: string,
    ref: string,
  ): Promise<string> {
    const repoDir = await this.options.homeRepo(repoId);
    if (!repoDir) throw new Error("The source work has no repository here.");
    const named =
      ref.startsWith("refs/") || commitSchema.safeParse(ref).success ? ref : `refs/heads/${ref}`;
    const there = this.options.deviceName(deviceId);
    const whose = this.options.tasks.resolve(sourceId)?.key || sourceId;
    const missing = () =>
      new Error(
        `${there} cannot get ${whose}'s work: its starting ref ${named} is missing on ${HERE.this}.`,
      );
    // Read before a stand-in is made from it, whose git error would name neither.
    if (!(await commitOf(repoDir, named))) throw missing();
    const infinitary = speaksInfinitaryNames(
      this.options.devices.version(deviceId)?.contract ?? "",
    );
    // A computer from before the rename takes kept work only under Firstmate
    // 3000's name, and any computer takes only a ref named in the order's
    // letters, so the bundle carries other work under a stand-in kept ref,
    // made here only for the bundle; any kept ref already there is left alone.
    const kept = infinitary ? KEPT_REF_PREFIX : OLDER_KEPT_REF_PREFIX;
    const standIn =
      !infinitary && named.startsWith(KEPT_REF_PREFIX)
        ? `${OLDER_KEPT_REF_PREFIX}for-older/${taskId}-${sourceId}`
        : SOURCE_REF_FROM.test(named)
          ? null
          : `${kept}for-transfer/${taskId}-${sourceId}`;
    const from = standIn ?? named;
    const name = `${sourceId}.bundle`;
    const file = join(crewmatePlacedDir(this.options.paths, taskId), name);
    try {
      if (standIn) await git(repoDir, ["update-ref", standIn, `${named}^{commit}`]);
      let made = await bundleRef(
        repoDir,
        from,
        await this.heldThere(deviceId, taskId, repoDir),
        file,
      );
      // That computer holds the commit already, but not the ref: the bundle
      // carries the one commit, leaving out its parents, so the ref is named.
      if (made.sha && !made.bundle) {
        const parents = await git(repoDir, ["rev-parse", `${made.sha}^@`]);
        made = await bundleRef(repoDir, from, parents.split("\n").filter(Boolean), file);
      }
      // A ref given by name can go between the read above and the bundle.
      if (!made.sha) throw missing();
      if (!made.bundle)
        throw new Error(
          `${there} cannot get ${whose}'s work: its starting ref ${named} is at ${made.sha} on ${HERE.this}, but its bundle came out empty.`,
        );
      await sendSourceFile(this.options.devices, deviceId, taskId, name, file);
      const to = sourceRefFor(taskId, sourceId, infinitary);
      const answer = await this.ask(deviceId, "inf:working-copy:source-ref", [
        {
          task: taskId,
          name,
          from,
          to,
          sha: made.sha,
          ...made.bundle,
        },
      ]);
      if (answer.ref !== to) throw new Error("The starting ref was not acknowledged.");
      return to;
    } finally {
      await rm(file, { force: true });
      if (standIn) await git(repoDir, ["update-ref", "-d", standIn]).catch(() => {});
    }
  }

  /** The working copy's dependencies, installed there; a failure is an outcome, never thrown. */
  async install(deviceId: string, taskId: string): Promise<DependencyInstall> {
    try {
      return await this.ask(deviceId, "inf:working-copy:install", [
        { orderId: `install:${taskId}:${this.options.now()}`, task: taskId },
      ]);
    } catch (caught) {
      return { outcome: "failed", ms: 0, error: messageOf(caught) };
    }
  }

  /**
   * Whether the task's working copy there holds edits or commits that never
   * merged; null when its computer is out of reach, so nobody can tell.
   */
  async status(taskId: string): Promise<{ dirty: boolean; unlandedCommits: number } | null> {
    const deviceId = this.options.tasks.get(taskId)?.deviceId;
    if (!deviceId || !this.options.devices.inReach(deviceId)) return null;
    try {
      const status = await this.ask(deviceId, "inf:working-copy:status", [{ task: taskId }]);
      if (!status.present) return null;
      return { dirty: status.dirty, unlandedCommits: status.unlandedCommits };
    } catch {
      return null;
    }
  }

  /**
   * Brings the task's branch here from the computer it runs on, before this
   * Mac's own git reads it - to open, check or merge its change: only the
   * commits this Mac lacks cross, as a bundle, into `refs/heads/<branch>`
   * of the task's repository here. Answers that repository, where this
   * Mac's git reads the branch: the project's folder now, or this Mac's
   * default workspace for a task with no project. The record names that
   * folder too, including after this Mac's folder moved; the read uses the
   * project's folder as it stands, which can have moved again since the
   * task started. Out of reach, this Mac reads what it brought last.
   * Ordinary reads log failures; a source handoff passes `strict` to refuse
   * a stale or missing branch before briefing its successor.
   */
  bringBranchHome(taskId: string, strict = false, branch?: string): Promise<string | undefined> {
    return this.serial(taskId, async () => {
      const record = this.options.tasks.get(taskId);
      const deviceId = record?.deviceId;
      if (!record || !deviceId || !record.branch) {
        if (strict) throw new Error("The source task has no live branch.");
        return undefined;
      }
      if (!this.options.devices.inReach(deviceId)) {
        if (strict)
          throw new DeviceOutOfReachError("The source computer is out of reach.", { deviceId });
        return this.options.homeRepo(record.repoId ?? null).catch(() => undefined);
      }
      let repoDir: string | undefined;
      try {
        repoDir = await this.options.homeRepo(record.repoId ?? null);
        if (!repoDir) throw new Error("The source task has no repository here.");
        if (record.repoId && !existsSync(repoDir)) {
          throw new Error(
            this.options.folderMissing?.(record.repoId, taskId) ??
              `The project's folder ${repoDir} is missing.`,
          );
        }
        // Another branch the crewmate checked out there comes to the task's
        // own ref for it (INF-2490); the task's branch to its own name.
        const other = branch !== undefined && branch !== record.branch;
        if (other && !this.sendsCheckedOut(deviceId))
          throw new Error("That computer needs an update to send another branch.");
        const ref = other ? checkedOutRefFor(taskId) : `refs/heads/${record.branch}`;
        const notArrived = () =>
          new Error("The source branch did not arrive at its current commit.");
        const into = repoDir;
        const sha = await this.take(
          deviceId,
          taskId,
          into,
          "branch",
          ref,
          other ? branch : undefined,
          async (sha) => {
            if (strict && (await commitOf(into, ref)) !== sha) throw notArrived();
            // What a move continues from if that computer is out of reach later
            // (docs/helper.md, "Moving a task off a computer that is out of reach").
            if (!other && this.options.tasks.get(taskId)?.deviceId === deviceId)
              this.options.tasks.placement.recordHomeCopy(taskId, { sha, at: this.options.now() });
          },
        );
        if (strict && !sha) throw notArrived();
      } catch (caught) {
        if (strict) throw caught;
        this.options.log(`could not bring ${taskId}'s branch home: ${messageOf(caught)}`);
      }
      return repoDir;
    });
  }

  /**
   * What this Mac holds of a task's branch, read without its computer
   * (docs/helper.md, "Moving a task off a computer that is out of reach"):
   * the commit `refs/heads/<branch>` of the task's repository here points
   * at, and when it was brought here when the record says so. Undefined
   * when this Mac holds none of the task's commits. A bring landing the
   * branch now is read once it has landed, its time with it.
   */
  homeCopy(
    taskId: string,
  ): Promise<{ head: string; at?: number; branch: string; repoDir: string } | undefined> {
    return this.landing(taskId, async () => {
      const record = this.options.tasks.get(taskId);
      if (!record?.branch) return undefined;
      const repoDir = await this.options.homeRepo(record.repoId ?? null).catch(() => undefined);
      if (!repoDir || !existsSync(repoDir)) return undefined;
      const head = await commitOf(repoDir, `refs/heads/${record.branch}`);
      if (!head) return undefined;
      const known = record.shape?.home_copy;
      const owner = await taskOfBranch(repoDir, record.branch);
      if (owner ? owner !== taskId : known?.sha !== head) return undefined;
      return {
        head,
        ...(known?.sha === head ? { at: known.at } : {}),
        branch: record.branch,
        repoDir,
      };
    });
  }

  /**
   * The branch the task's working copy there has checked out, null when
   * detached, the commit it points at (INF-2490), and whether it holds work
   * left to commit, absent from a computer that does not read it with the
   * checkout: what a story is prepared for, as this Mac's own working copy
   * reads its checkout. Null when that computer is out of reach or cannot say.
   */
  async checkoutThere(taskId: string): Promise<CheckedOut | null> {
    const deviceId = this.options.tasks.get(taskId)?.deviceId;
    if (!deviceId || !this.options.devices.inReach(deviceId) || !this.sendsCheckedOut(deviceId))
      return null;
    return this.checkoutAt(deviceId, taskId);
  }

  /**
   * The task's work was rebuilt on `to`, which its working copy there has
   * checked out: that computer moves the task's branch mark and own remote
   * from `from` (`adoptTaskBranch`). Throws in words when that computer is
   * out of reach or lacks the order.
   */
  async adoptBranchThere(taskId: string, from: string, to: string, restore = false): Promise<void> {
    const deviceId = this.options.tasks.get(taskId)?.deviceId;
    if (!deviceId) throw new Error("The task has no working copy on another computer.");
    if (!this.options.devices.inReach(deviceId))
      throw new Error("The computer holding the task's working copy is out of reach.");
    if (!listsChange(this.options.devices.version(deviceId)?.changes, WORKING_COPY_ADOPT_BRANCH))
      throw new Error(
        "The computer holding the task's working copy needs an Infinitary update before it can move the task to another branch.",
      );
    await this.ask(deviceId, "inf:working-copy:adopt-branch", [
      // Stamped per attempt: a computer answers an order id it already applied
      // from memory, and the same move can be asked again after an undo.
      {
        orderId: `adopt-branch:${from}:${to}:${this.options.now()}`,
        task: taskId,
        from,
        to,
        ...(restore ? { restore } : {}),
      },
    ]);
    // The home mirror's mark follows only a verified arrival on the new branch.
    // Leaving it on the former branch would let a later move resume the wrong checkout.
    const record = this.options.tasks.get(taskId);
    const repoDir = record && (await this.options.homeRepo(record.repoId ?? null));
    if (repoDir && existsSync(repoDir) && (await taskOfBranch(repoDir, from)) === taskId)
      await unmarkTaskBranch(repoDir, from);
  }

  /**
   * The commits the task's working copy there holds past `pushed`
   * (`working-copy-unpushed.md`): undefined when none are, and null when
   * that computer is out of reach or cannot say.
   */
  async unpushedThere(taskId: string, pushed: string): Promise<Unpushed | undefined | null> {
    const deviceId = this.options.tasks.get(taskId)?.deviceId;
    if (
      !deviceId ||
      !this.options.devices.inReach(deviceId) ||
      !listsChange(this.options.devices.version(deviceId)?.changes, WORKING_COPY_UNPUSHED)
    )
      return null;
    const status = await this.ask(deviceId, "inf:working-copy:status", [{ task: taskId, pushed }]);
    return status.present ? status.unpushed : null;
  }

  /**
   * The working copies on that computer through the computer port
   * (`../computers/copies.ts`): each step an order there, and its kept work
   * brought here as a bundle. That computer checks the copy holds nothing
   * beyond the kept commit before it deletes it (`WorkingCopies.retire`).
   * A computer older than `working-copy-shape.md` saves only what is
   * unmerged, whatever `keepAlways` asks, names no folder, which the
   * roster's then does, and cannot discard.
   */
  copiesOn(deviceId: string): ComputerCopiesSide {
    const shaped = () =>
      listsChange(this.options.devices.version(deviceId)?.changes, WORKING_COPY_SHAPE);
    const status: ComputerCopiesSide["status"] = async (taskId) => {
      const answer = await this.ask(deviceId, "inf:working-copy:status", [{ task: taskId }]);
      if (!answer.present) return { present: false };
      const folder =
        answer.folder !== undefined
          ? answer.folder
          : (this.options.copyFolder?.(deviceId, taskId) ?? null);
      return {
        present: true,
        dirty: answer.dirty,
        unlandedCommits: answer.unlandedCommits,
        folder,
        ...(answer.leftoverBranch ? { leftoverBranch: answer.leftoverBranch } : {}),
        ...(answer.origin !== undefined ? { origin: answer.origin } : {}),
        ...(answer.checkedOut ? { branch: answer.checkedOut.branch } : {}),
      };
    };
    return {
      fileStats: async (taskId, head, base, batchBases) => {
        const reading = await this.revision(
          deviceId,
          taskId,
          head,
          undefined,
          batchBases,
          false,
          undefined,
          base ? { base } : true,
        );
        return reading.headSha === head ? reading.fileStats : undefined;
      },
      list: async () => (await this.options.heldThere?.(deviceId)) ?? [],
      status,
      shape: (taskId) =>
        copyShapeOf(taskId, {
          status,
          closed: (id) => {
            const record = this.options.tasks.get(id);
            return record?.deviceId === deviceId && TaskService.isClosed(record);
          },
        }),
      keep: async (taskId, options) =>
        (
          await this.ask(deviceId, "inf:working-copy:keep", [
            {
              orderId: `keep:${taskId}`,
              task: taskId,
              ...(options?.keepAlways && shaped() ? { always: true as const } : {}),
            },
          ])
        ).kept,
      take: async (taskId, kept, repoDir) => {
        const sha = await this.take(deviceId, taskId, repoDir, "kept", keptRefFor(taskId));
        if (sha !== kept.sha) throw new Error("The kept work that arrived is not what was kept.");
      },
      retire: async (taskId, kept) => {
        try {
          await this.ask(deviceId, "inf:working-copy:retire", [
            { orderId: `retire:${taskId}`, task: taskId, kept },
          ]);
        } catch (caught) {
          // A link that went proves nothing about the copy: the next contact tries again.
          if (caught instanceof DeviceOutOfReachError) throw caught;
          throw new CopyKeptThere(messageOf(caught));
        }
      },
      checkFiles: (taskId, files) => this.checkFiles(deviceId, taskId, files),
      discard: async (taskId) => {
        this.refuseDiscard(deviceId);
        await this.ask(deviceId, "inf:working-copy:retire", [
          { orderId: `discard:${taskId}`, task: taskId, kept: null, discard: true },
        ]);
      },
    };
  }

  /**
   * File sources checked in the task's working copy there, in order: what a
   * crewmate there reads of a kept source is its own copy's file, never this
   * Mac's checkout. Undefined while that computer is out of reach or older
   * than `working-copy-shape.md`.
   */
  async checkFiles(
    deviceId: string,
    taskId: string,
    files: readonly CheckedFile[],
  ): Promise<readonly FileCheck[] | undefined> {
    if (
      !this.options.devices.inReach(deviceId) ||
      !listsChange(this.options.devices.version(deviceId)?.changes, WORKING_COPY_SHAPE)
    )
      return undefined;
    const checks: FileCheck[] = [];
    for (let at = 0; at < files.length; at += CHECKED_FILES_MAX_PER_ORDER) {
      const sent = files.slice(at, at + CHECKED_FILES_MAX_PER_ORDER);
      const answer = await this.ask(deviceId, "inf:working-copy:check-files", [
        {
          task: taskId,
          files: sent.map(({ path, fileDigest, commit, dirty }) => ({
            path,
            fileDigest,
            commit,
            dirty,
          })),
        },
      ]);
      if (answer.checks.length !== sent.length) return undefined;
      checks.push(...answer.checks);
    }
    return checks;
  }

  private sendsCheckedOut(deviceId: string): boolean {
    return this.options.devices.takesCurrentWork(deviceId);
  }

  /**
   * A closed task's working copy there goes, once its work is here: that
   * computer saves what never merged as one commit on the task's kept ref,
   * the commit crosses as a bundle and is fetched here, and only then is
   * the working copy deleted there. A superseded attempt's work is saved
   * even when all of it merged, so the retry's brief names a kept ref that
   * exists (`supersedeAttempt`). A copy whose save fails, or that the
   * computer refuses to remove, stays there and, with `noteKept`, the feed
   * says so once, as a copy here does. Answers `waiting` while that computer
   * is out of reach or a step failed: it is tried again the next time that
   * computer is back.
   */
  retire(
    taskId: string,
    options: { noteKept?: boolean } = {},
  ): Promise<ClosedCopy["outcome"] | "waiting"> {
    return this.serial(taskId, async () => {
      const record = this.options.tasks.get(taskId);
      const deviceId = record?.deviceId;
      // A closed record, whatever it says of the working copy: a start that
      // failed after that computer made one leaves it there all the same.
      if (!record || !deviceId || !TaskService.isClosed(record)) return "none";
      if (this.retiredThere.has(taskId)) return "removed";
      if (!this.options.devices.inReach(deviceId)) return "waiting";
      try {
        const repoDir = await this.options.homeRepo(record.repoId ?? null);
        const noteKept = options.noteKept === true && !this.saidKept.has(taskId);
        const closed = await retireClosedCopy(
          this.options.tasks,
          taskId,
          () =>
            retireCopy(this.copiesOn(deviceId), taskId, {
              keepAlways: record.closedReason === "superseded",
              home: async () => repoDir,
            }),
          { noteKept, there: { deviceId, name: this.options.deviceName(deviceId) } },
        );
        if (closed.outcome === "kept") {
          if (noteKept) this.saidKept.add(taskId);
          // i18n-exempt: the developer log
          this.options.log(`kept ${taskId}'s working copy there: ${closed.reason}`);
          return "kept";
        }
        if (closed.outcome === "removed") await this.retiredHere(taskId, repoDir, record.branch);
        return closed.outcome;
      } catch (caught) {
        this.options.log(
          // i18n-exempt: the developer log
          `could not retire ${taskId}'s working copy there yet: ${messageOf(caught)}`,
        );
        return "waiting";
      }
    });
  }

  /**
   * The person's own discard of a closed task's working copy there, one the
   * rule kept: its conversation there closes, the rule runs once more, and
   * a copy it keeps again is removed with what it holds. Throws while that
   * computer is out of reach or older than `working-copy-shape.md`, and the
   * record keeps naming the copy.
   */
  discard(taskId: string): Promise<"removed" | "none"> {
    return this.serial(taskId, async () => {
      const record = this.options.tasks.get(taskId);
      const deviceId = record?.deviceId;
      if (!record || !deviceId || !TaskService.isClosed(record)) return "none";
      if (record.workspaceState !== "present") return "none";
      if (this.retiredThere.has(taskId)) return "removed";
      this.refuseDiscard(deviceId);
      const side = this.copiesOn(deviceId);
      await this.options.closeThere(deviceId, taskId);
      const repoDir = await this.options.homeRepo(record.repoId ?? null);
      const closed = await retireClosedCopy(
        this.options.tasks,
        taskId,
        () =>
          retireCopy(side, taskId, {
            keepAlways: record.closedReason === "superseded",
            home: async () => repoDir,
          }).catch((caught: unknown) => ({
            outcome: "kept" as const,
            reason: messageOf(caught),
          })),
        {
          discard: () => side.discard(taskId),
          there: { deviceId, name: this.options.deviceName(deviceId) },
        },
      );
      if (closed.outcome !== "removed") return "none";
      await this.retiredHere(taskId, repoDir, record.branch);
      return "removed";
    });
  }

  /**
   * The closed tasks' copies a contact with that computer found kept there,
   * named in one feed line the first time this Mac meets each, as a boot
   * names this Mac's own (`CrewWatch.reconcileFleetHygiene`).
   */
  listKept(deviceId: string, taskIds: readonly string[]): void {
    const fresh = taskIds.filter((taskId) => !this.listedKept.has(taskId));
    if (fresh.length === 0) return;
    for (const taskId of fresh) this.listedKept.add(taskId);
    const titles = fresh.map((taskId) => `"${this.options.tasks.get(taskId)?.title ?? taskId}"`);
    this.options.broadcastEvent({
      type: "firstmate_note",
      ...saidLine(
        said("feedComputerCopiesKept", {
          name: this.options.deviceName(deviceId),
          count: fresh.length,
          titles: titles.join(", "),
        }),
      ),
    });
  }

  /** A discard there needs that computer in reach and on `working-copy-shape.md`. */
  private refuseDiscard(deviceId: string): void {
    const name = this.options.deviceName(deviceId);
    if (!this.options.devices.inReach(deviceId))
      throw new DeviceOutOfReachError(
        `${name} is out of reach, so its working copy stays until it is back.`,
        { deviceId },
      );
    if (!listsChange(this.options.devices.version(deviceId)?.changes, WORKING_COPY_SHAPE))
      throw new ComputerBehindError(
        `${name} must be updated before its working copy can be discarded.`,
        deviceId,
        WORKING_COPY_SHAPE,
      );
  }

  /** What this Mac keeps of a copy retired there goes with it. */
  private async retiredHere(
    taskId: string,
    repoDir: string | undefined,
    branch: string | null | undefined,
  ): Promise<void> {
    this.retiredThere.add(taskId);
    // A task that waits to branch from this one starts now, not at the next tick.
    this.options.workHome?.(taskId);
    // This Mac's copy of the branch goes with it, as a local task's does.
    if (repoDir && branch) await this.forgetBranch(taskId, repoDir, branch);
    if (repoDir) await git(repoDir, ["update-ref", "-d", checkedOutRefFor(taskId)]).catch(() => {});
  }

  /**
   * What a computer holds for a task this Mac no longer records there - a
   * start that failed after that computer made its working copy, a purge,
   * a task placed elsewhere before it ran there - goes by the rule this
   * Mac's own leftover working copies follow (docs/helper.md, "Leftovers"):
   * its conversation there is closed for good, what its working copy holds
   * that never merged comes here first, onto the task's kept ref in the
   * project it was cloned from, and only then are the working copy and the
   * task's folder removed there. One with nothing unmerged goes at once.
   * One whose work has nowhere to go here - no project here cloned from
   * where it came from, a task this Mac records elsewhere, a kept ref here
   * that holds other work - stays there, and the feed says so once. Out of
   * reach, it waits for the next time that computer is back; a step that
   * fails is tried again then.
   */
  retireLeftover(deviceId: string, taskId: string, folder?: string): Promise<void> {
    return this.serial(taskId, async () => {
      if (!this.options.devices.inReach(deviceId)) return;
      const record = this.options.tasks.get(taskId);
      // Placed there again since: the record's own rule applies.
      if (record?.deviceId === deviceId) return;
      // A move to or from that computer removes what it left there itself
      // (`retireMoved`): its work is the work that moved, never a leftover.
      // A move made while it was out of reach left its copy there instead.
      const move = record?.shape?.computer_move;
      if (move && (move.to === deviceId || (move.from === deviceId && !move.away))) return;
      const left = record?.shape?.away_copies?.findLast((entry) => entry.from === deviceId);
      if (left) {
        if (left.kept?.removed !== undefined) return;
        await this.keepAwayCopy(deviceId, taskId, left, folder).catch((caught: unknown) =>
          this.options.log(`could not save what ${taskId} left there yet: ${messageOf(caught)}`),
        );
        if (record && TaskService.isClosed(record))
          await this.dropAwayCopy(deviceId, taskId, folder).catch((caught: unknown) =>
            this.options.log(
              `could not remove what ${taskId} left there yet: ${messageOf(caught)}`,
            ),
          );
        return;
      }
      try {
        await this.options.closeThere(deviceId, taskId);
        const status = await this.ask(deviceId, "inf:working-copy:status", [{ task: taskId }]);
        if (
          status.present &&
          !(await this.retireLeftoverCopy(
            deviceId,
            taskId,
            status.origin,
            status.checkedOut?.branch,
            status.local,
          ))
        )
          return;
        await this.ask(deviceId, "inf:session:remove", [
          { orderId: `remove:${taskId}`, task: taskId },
        ]);
      } catch (caught) {
        this.options.log(`could not remove what ${taskId} left there yet: ${messageOf(caught)}`);
      }
    });
  }

  /**
   * The copy a task left on a computer it moved off while that computer was
   * out of reach, now that it is back (docs/helper.md, "Moving a task off a
   * computer that is out of reach"): its conversation there is closed for
   * good, so that computer stops running the task; what its working copy
   * holds that never merged is saved there as one commit and brought here,
   * onto a ref of its own in the task's project (`awayCopyRefFor`); and
   * the record notes the commit, the ref and the folder there, once. The
   * working copy and the task's folder there stay as they are.
   */
  private async keepAwayCopy(
    deviceId: string,
    taskId: string,
    left: AwayCopy,
    folder: string | undefined,
  ): Promise<void> {
    if (left.kept) return;
    const record = this.options.tasks.get(taskId);
    if (!record) return;
    await this.options.closeThere(deviceId, taskId, `left-close:${taskId}:${left.at}`);
    const status = await this.ask(deviceId, "inf:working-copy:status", [{ task: taskId }]);
    const kept: NonNullable<AwayCopy["kept"]> = { at: this.options.now() };
    if (status.present) {
      if (folder) kept.folder = folder;
      const saved = (
        await this.ask(deviceId, "inf:working-copy:keep", [
          { orderId: `left-keep:${taskId}:${left.at}`, task: taskId },
        ])
      ).kept;
      const repoDir = saved ? await this.options.homeRepo(record.repoId ?? null) : undefined;
      // Work it saved that has nowhere to land here is not kept yet: the next contact tries again.
      if (saved && !repoDir)
        throw new Error(`${HERE.this} has no repository for its project to save it in`);
      if (saved && repoDir) {
        const ref = awayCopyRefFor(taskId, left.at);
        const sha = await this.take(deviceId, taskId, repoDir, "kept", ref);
        if (sha !== saved.sha) throw new Error("The kept work that arrived is not what was kept.");
        kept.sha = sha;
        kept.ref = ref;
      }
    }
    const now = this.options.tasks.get(taskId);
    const entries = now?.shape?.away_copies ?? [];
    if (!now || !entries.some((entry) => entry.from === deviceId && entry.at === left.at)) return;
    const name = this.options.deviceName(deviceId);
    this.options.tasks.placement.setAwayCopies(
      taskId,
      entries.map((entry) =>
        entry.from === deviceId && entry.at === left.at ? { ...entry, kept } : entry,
      ),
      {
        text: kept.sha
          ? `${name} is back: it stopped running this task, and the working copy it left there stays there; what it held that never merged is saved here at ${kept.ref}`
          : status.present
            ? `${name} is back: it stopped running this task, and the working copy it left there stays there; it held nothing that never merged`
            : `${name} is back and stopped running this task; it holds no working copy of it`,
      },
    );
    this.options.awayCopyKept?.(taskId);
  }

  /**
   * Removes the copy a task left on a computer it moved off while that
   * computer was out of reach (docs/helper.md, "Moving a task off a computer
   * that is out of reach"), before the task moves back there: its closed
   * conversation there takes no moved work. Throws while that computer is
   * out of reach or a step fails.
   */
  removeAwayCopy(deviceId: string, taskId: string, folder?: string): Promise<void> {
    return this.serial(taskId, async () => {
      if (!this.options.devices.inReach(deviceId))
        throw new SaidError(moveOutOfReachSaid(this.options.deviceName(deviceId)));
      await this.dropAwayCopy(deviceId, taskId, folder);
    });
  }

  /**
   * The copy goes once its work is saved here (`keepAwayCopy`, first if it
   * was not yet) and its conversation's record is brought home, since this
   * Mac copied it last at a turn's end there and sessions are never pruned:
   * the working copy is retired there against what was kept, then the
   * task's folder there is removed, and the record notes when.
   */
  private async dropAwayCopy(deviceId: string, taskId: string, folder?: string): Promise<void> {
    const leftNow = () =>
      this.options.tasks
        .get(taskId)
        ?.shape?.away_copies?.findLast((entry) => entry.from === deviceId);
    const left = leftNow();
    if (!left || left.kept?.removed !== undefined) return;
    if (!left.kept) await this.keepAwayCopy(deviceId, taskId, left, folder);
    const kept = leftNow()?.kept;
    if (!kept) throw new Error("what it left there is not saved here yet");
    await this.options.copyRecordThere(deviceId, taskId);
    const status = await this.ask(deviceId, "inf:working-copy:status", [{ task: taskId }]);
    if (status.present)
      await this.ask(deviceId, "inf:working-copy:retire", [
        { orderId: `left-retire:${taskId}:${left.at}`, task: taskId, kept: kept.sha ?? null },
      ]);
    await this.ask(deviceId, "inf:session:remove", [
      { orderId: `left-remove:${taskId}:${left.at}`, task: taskId },
    ]);
    const entries = this.options.tasks.get(taskId)?.shape?.away_copies ?? [];
    const name = this.options.deviceName(deviceId);
    this.options.tasks.placement.setAwayCopies(
      taskId,
      entries.map((entry) =>
        entry.from === deviceId && entry.at === left.at && entry.kept
          ? { ...entry, kept: { ...entry.kept, removed: this.options.now() } }
          : entry,
      ),
      {
        text: kept.sha
          ? `The working copy this task left on ${name} is removed there; what it held that never merged stays saved here at ${kept.ref}`
          : `The working copy this task left on ${name} is removed there; it held nothing that never merged`,
      },
    );
  }

  /**
   * Where a moving task's project comes from on `deviceId`: its prepared
   * publication remote, else the origin it was cloned from where a forge
   * holds it; none for a project kept here only, whose commits cross in a
   * bundle. Throws when that computer is too old to push through a fork.
   */
  private async movingOrigin(deviceId: string, taskId: string, repoId: string | null) {
    const prepared = preparedPublicationRemote(this.options.tasks.get(taskId));
    const origin =
      prepared?.origin ??
      (repoId
        ? await this.originOf(repoId).then(
            (found) => (forgeOf(found.origin).host ? found.origin : undefined),
            () => undefined,
          )
        : undefined);
    if (prepared?.pushOrigin && !this.options.devices.takesCurrentWork(deviceId))
      throw new SaidError(
        saidPart("crewmateMoveForkNeedsUpdate", { computer: this.options.deviceName(deviceId) }),
      );
    return { prepared, origin };
  }

  /** Packs a task's work for a move to another computer (`PlacedMoves.moveOut`). */
  moveOut(
    deviceId: string,
    taskId: string,
    attempt: string,
    pack: string,
    keep: readonly string[] = [],
  ): Promise<{ head: string; branch: string; repoDir: string }> {
    return this.moves.moveOut(deviceId, taskId, attempt, pack, keep);
  }

  /** A move's rehearsal on `deviceId` (`PlacedMoves.rehearseMoveIn`). */
  rehearseMoveIn(deviceId: string, taskId: string, input: MoveCheckInput): Promise<LandingCheck> {
    return this.moves.rehearseMoveIn(deviceId, taskId, input);
  }

  /** Makes the working copy of a task that moves to that computer (`PlacedMoves.moveIn`). */
  moveIn(
    deviceId: string,
    taskId: string,
    attempt: string,
    input: { repoId: string | null; head: string; branch: string; pack: string },
  ): Promise<PlacedCopy> {
    return this.moves.moveIn(deviceId, taskId, attempt, input);
  }

  /** Removes what a move left on the computer it left (`PlacedMoves.retireMoved`). */
  retireMoved(deviceId: string, taskId: string, stay: number): Promise<void> {
    return this.moves.retireMoved(deviceId, taskId, stay);
  }

  /**
   * The computer holds nothing for a closed task whose working copy this
   * Mac still counts as there: nothing is left to bring home.
   */
  forget(taskId: string): void {
    const record = this.options.tasks.get(taskId);
    if (record?.workspaceState === "present" && TaskService.isClosed(record))
      this.options.tasks.placement.markWorkspaceRemoved(taskId);
  }

  writesEvidenceFiles(deviceId: string): boolean {
    return this.artifacts.writesEvidenceFiles(deviceId);
  }

  writeEvidenceFile(taskId: string, deviceId: string, name: string, file: string): Promise<string> {
    return this.artifacts.writeEvidenceFile(taskId, deviceId, name, file);
  }

  /** Whether that computer writes a selection of an artifact's files beside the whole one. */
  writesArtifactParts(deviceId: string): boolean {
    return this.artifacts.writesArtifactParts(deviceId);
  }

  /** Writes a downloaded artifact into the task's working copy there (`PlacedArtifactWrites.writeArtifact`). */
  writeArtifact(
    taskId: string,
    deviceId: string,
    artifact: { runId: number; artifactId: number; bytes: Uint8Array; part?: string },
  ): Promise<string> {
    return this.artifacts.writeArtifact(taskId, deviceId, artifact);
  }

  /**
   * Fetches one of the task's refs there into `to` here, as a bundle of
   * only what this Mac lacks; answers the commit it points at. Writing
   * `to` and then `landed` are one landing (`landing`).
   */
  private async take(
    deviceId: string,
    taskId: string,
    repoDir: string,
    ref: BundledRef,
    to: string,
    branch?: string,
    landed?: (sha: string) => Promise<void>,
  ): Promise<string | null> {
    const have = await this.haves(repoDir, taskId);
    const made = await this.ask(deviceId, "inf:working-copy:bundle", [
      { task: taskId, ref, have, ...(branch === undefined ? {} : { branch }) },
    ]);
    const { sha, bundle } = made;
    if (!sha) return null;
    const own =
      ref === "branch" && to.startsWith("refs/heads/") ? to.slice("refs/heads/".length) : undefined;
    const finish = async () => {
      if (own) {
        const record = this.options.tasks.get(taskId);
        if (record?.branch !== own)
          throw new Error("The arriving branch is not the task’s assigned branch.");
        const old = await commitOf(repoDir, to);
        if (await arrivingBranchTaken(repoDir, record, own))
          throw new Error(`The branch ${own} is taken in this project; nothing was replaced.`);
        if (old !== sha) {
          const copies = await git(repoDir, ["worktree", "list", "--porcelain"]);
          // i18n-exempt: Git’s porcelain output uses the literal field name branch in every locale.
          if (copies.split("\n").includes(`branch ${to}`))
            throw new Error(`The branch ${own} is checked out; nothing was replaced.`);
        }
        // Marked before it is written: a move back reading this branch meanwhile, or the
        // next arrival after a quit or a failed mark, would take an unmarked one at the
        // new commit for someone else's (`arrivingBranchTaken`).
        const marked = (await taskOfBranch(repoDir, own)) === taskId;
        await markTaskBranch(repoDir, own, taskId);
        if (old !== sha)
          try {
            await git(repoDir, ["update-ref", to, sha, old ?? ""]);
          } catch (refused) {
            // Git refuses when someone else wrote the branch since it was read, and a mark left on theirs would let the next arrival replace it.
            if (!marked)
              await unmarkTaskBranch(repoDir, own).catch((caught) =>
                this.options.log(
                  // i18n-exempt: the developer log
                  `could not take ${taskId}'s mark off ${own}: ${messageOf(caught)}`,
                ),
              );
            throw refused;
          }
      } else if (
        !bundle &&
        (await commitOf(repoDir, to)) !== sha &&
        !(await this.checkedOut(repoDir, to))
      ) {
        await git(repoDir, ["update-ref", to, sha]);
      }
      await landed?.(sha);
    };
    if (!bundle) {
      await this.landing(taskId, finish);
      return sha;
    }
    const dir = crewmatePlacedDir(this.options.paths, taskId);
    const file = join(dir, `${ref}.bundle`);
    const receive = own ? `refs/infinitary/received/${randomUUID()}` : to;
    try {
      await this.download(deviceId, taskId, ref, bundle.size, dir, file);
      const from =
        branch === undefined
          ? await bundledName(repoDir, file, taskId, ref, to)
          : `refs/heads/${branch}`;
      await this.landing(taskId, async () => {
        await takeBundle(repoDir, file, bundle, from, receive, sha);
        await finish();
      });
    } finally {
      if (own) await git(repoDir, ["update-ref", "-d", receive]).catch(() => {});
      await rm(file, { force: true });
    }
    return sha;
  }

  private async download(
    deviceId: string,
    taskId: string,
    ref: ReadableRef,
    size: number,
    dir: string,
    file: string,
  ): Promise<void> {
    mkdirSync(dir, { recursive: true });
    rmSync(file, { force: true });
    let held = 0;
    while (held < size) {
      const piece = await this.ask(deviceId, "inf:working-copy:read", [
        { task: taskId, ref, offset: held },
      ]);
      if (piece.size !== size || piece.offset !== held || piece.data.length === 0)
        throw new Error("The bundle changed there while it was being read.");
      ({ held } = await writePiece(file, piece, "bundle"));
    }
  }

  /**
   * The commits this Mac has that the task's work builds on: its copy of
   * the branch, the kept ref, the default branch it last fetched, and the
   * commit the working copy started from there.
   */
  private async haves(repoDir: string, taskId: string): Promise<string[]> {
    const record = this.options.tasks.get(taskId);
    const refs = [
      ...(record?.branch ? [`refs/heads/${record.branch}`] : []),
      ...keptRefsFor(taskId),
      "refs/remotes/origin/HEAD",
      "HEAD",
      ...this.startedFrom(taskId),
    ];
    const have = new Set<string>();
    for (const ref of refs) {
      const sha = await commitOf(repoDir, ref);
      if (sha) have.add(sha);
    }
    return [...have].slice(0, HAVE_MAX);
  }

  private startedFrom(taskId: string): string[] {
    for (const event of [...this.options.tasks.timeline(taskId)].reverse()) {
      const base = (event.data as { base?: { sha?: unknown } } | null)?.base;
      const sha = commitSchema.safeParse(base?.sha);
      if (sha.success) return [sha.data];
    }
    return [];
  }

  private async checkedOut(repoDir: string, ref: string): Promise<boolean> {
    const head = await git(repoDir, ["symbolic-ref", "--quiet", "HEAD"]).catch(() => "");
    return head === ref;
  }

  /** This Mac's copy of a retired task's branch; the kept ref holds what never merged. */
  private async forgetBranch(taskId: string, repoDir: string, branch: string): Promise<void> {
    const ref = `refs/heads/${branch}`;
    const head = await commitOf(repoDir, ref);
    if (!head || (await this.checkedOut(repoDir, ref))) return;
    const owner = await taskOfBranch(repoDir, branch);
    const record = this.options.tasks.get(taskId);
    if (
      owner ? owner !== taskId : record?.branch !== branch || record.shape?.home_copy?.sha !== head
    )
      return;
    await git(repoDir, ["branch", "-D", "--", branch]).catch(() => {});
  }

  /**
   * A leftover working copy there: its unmerged work kept there, brought
   * here and verified, then the copy deleted there. Answers whether it is
   * gone; false when its work has nowhere to go here, which the feed says.
   */
  private async retireLeftoverCopy(
    deviceId: string,
    taskId: string,
    origin: string | null | undefined,
    branch: string | null | undefined,
    local?: string,
  ): Promise<boolean> {
    const retired = await retireCopy(this.copiesOn(deviceId), taskId, {
      home: async (kept) => {
        const repoDir = await this.leftoverHome(taskId, origin, local);
        // A kept ref here that holds other work is never written over.
        const here = repoDir ? await commitOf(repoDir, keptRefFor(taskId)) : null;
        return here === null || here === kept.sha ? repoDir : undefined;
      },
    });
    if (retired.outcome === "nowhere") {
      this.sayLeftover(deviceId, taskId, branch);
      return false;
    }
    if (retired.outcome === "kept") throw new Error(retired.reason);
    if (retired.outcome === "removed" && retired.kept)
      this.options.log(`${taskId}'s leftover work there is saved here at ${keptRefFor(taskId)}`);
    const placement = this.options.tasks.get(taskId)?.placement;
    if (placement)
      this.options.tasks.placement.releasePlacement(taskId, placement.snapshot.orderId, "ended");
    return true;
  }

  /**
   * Where a leftover working copy's work is kept here: the project cloned
   * from where it came from, the project kept on this Mac alone whose
   * repository there it is in (`local`), or this Mac's own local workspace
   * for one of that computer's. None for a task this Mac records elsewhere,
   * whose own work owns its kept ref here, for a project this Mac no longer
   * has, or from a computer that does not say.
   */
  private async leftoverHome(
    taskId: string,
    origin: string | null | undefined,
    local?: string,
  ): Promise<string | undefined> {
    if (this.options.tasks.get(taskId) || origin === undefined) return undefined;
    if (origin === null && local)
      return this.options.projects().includes(local) ? this.options.homeRepo(local) : undefined;
    if (origin === null) return this.options.homeRepo(null);
    for (const repoId of this.options.projects()) {
      const repoDir = await this.options.homeRepo(repoId);
      if (!repoDir) continue;
      // Saved addresses on both sides: that computer's git and this one's
      // may rewrite the same address (`url.<base>.insteadOf`) differently.
      const here = await git(repoDir, ["config", "--get", "remote.origin.url"]).catch(() => "");
      if (here && withoutSignIn(here) === origin) return repoDir;
    }
    return undefined;
  }

  /**
   * Names the copy by its task's saved branch, else the branch it has
   * checked out there, as one with no record here has (`branch`).
   */
  private sayLeftover(deviceId: string, taskId: string, branch: string | null | undefined): void {
    const key = `${deviceId}:${taskId}`;
    if (this.saidLeftover.has(key)) return;
    this.saidLeftover.add(key);
    this.options.broadcastEvent({
      type: "firstmate_note",
      text: `${this.options.deviceName(deviceId)} keeps a leftover working copy, because its work could not be saved on ${HERE.this} first: ${this.options.tasks.get(taskId)?.branch || branch || defaultTaskBranch(taskId)}.`,
      taskId,
    });
  }

  /** The project's origin, as that computer clones it: never a sign-in written into the address. */
  private async originOf(repoId: string): Promise<{ origin: string; name: string }> {
    const name = this.options.projectName(repoId) ?? "the project";
    const repoDir = await this.options.homeRepo(repoId);
    // An approved address wins over the checkout's unapproved configuration.
    const approved = this.options.projectOrigin?.(repoId);
    const origin =
      approved !== undefined
        ? approved
        : repoDir && existsSync(repoDir)
          ? await git(repoDir, ["remote", "get-url", "origin"]).catch(() => "")
          : undefined;
    if (!origin) throw new NoOriginError(`${name} has no origin to clone it from.`);
    return { origin: withoutSignIn(origin), name };
  }

  private async ask<C extends WorkOrderChannel>(
    deviceId: string,
    channel: C,
    args: unknown,
  ): Promise<WorkOrderResponse<C>> {
    const raw = await this.options.devices.ask(deviceId, channel, args);
    return workOrders[channel].response.parse(raw) as WorkOrderResponse<C>;
  }

  /** Seal the queues and wait for every admitted operation before SQLite closes. */
  async stop(): Promise<void> {
    this.stopping = true;
    await this.chains.idle();
  }

  private serial<T>(key: string, run: () => Promise<T>): Promise<T> {
    if (this.stopping) return Promise.reject(new Error("This computer is stopping."));
    return this.chains.run(key, run);
  }

  /**
   * Holds only steps on this Mac, never an ask of another computer, so a
   * read waits at most for one ref write and its record.
   */
  private landing<T>(taskId: string, run: () => Promise<T>): Promise<T> {
    return this.landings.run(taskId, run);
  }
}

/**
 * The ref a bundle of that kind carries, as the computer names it: a kept
 * one under Infinitary's name or, from a computer not yet updated, under
 * Firstmate 3000's, read off the bundle's own heads.
 */
async function bundledName(
  repoDir: string,
  file: string,
  taskId: string,
  ref: BundledRef,
  branchRef: string,
): Promise<string> {
  if (ref !== "kept") return branchRef;
  const heads = (await git(repoDir, ["bundle", "list-heads", file]))
    .split("\n")
    .map((line) => line.trim().split(/\s+/)[1] ?? "");
  return keptRefsFor(taskId).find((name) => heads.includes(name)) ?? keptRefFor(taskId);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
