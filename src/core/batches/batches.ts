import { randomBytes } from "node:crypto";
import {
  BATCH_BRANCH_PREFIX,
  type BatchAnswer,
  type BatchChange,
  type BatchChecksReading,
  type BatchControl,
  type BatchMember,
  type BatchPushing,
  type BatchRecord,
  type BatchSendBack,
  type BatchStatus,
  type BatchTrial,
  EMPTY_BATCH_RECORD,
  keepsCommits,
  type MergeWays,
  type OpenBatch,
  repairFixesOf,
  repairTrialOf,
  SQUASH_ONLY_WORDS,
} from "@shared/batches";
import { checkSnapshotSummary, checksThatRan, isRedCheckState } from "@shared/checkSnapshot";
import { englishOf, type Said, wordSaid } from "@shared/i18n/said";
import type { RepoView } from "@shared/repos";
import { resolvedWorkBranch } from "@shared/workingBranch";
import {
  type Forge,
  type ForgeChange,
  type ForgeCheck,
  type ForgeChecks,
  ForgeError,
  type ForgePull,
  type ForgeReadiness,
  isSignInForgeFailure,
  isTransientForgeFailure,
  requestLinkAtRepo,
} from "../forge";
import { awaitingWorkflows } from "../forge/awaitedWorkflows";
import type { MergeWait } from "../storage/taskRecordTypes";
import { gitFailure } from "../workspace/git";
import type { RepoRegistry } from "../workspace/repoRegistry";
import { BatchBranch } from "./batchBranch";
import { withBatchVersions } from "./branchVersions";
import { changeStanding, changeStatus } from "./changePlaces";
import {
  type batchVersionIn,
  type Combined,
  type CombineInput,
  type clashesWithBatch,
  combine as combineChanges,
  type generatedOnTop,
  LEFT_OUT_WORDS,
  type landedCommits,
  type missingCredit,
  pushBatch,
} from "./combine";
import { batchCombineInput } from "./combineInput";
import { replacedWords } from "./commitWords";
import { BatchControls } from "./controls";
import {
  answerHeldBatch,
  type BatchPassedRefusal,
  declareFixAnswer,
  declarePassedAnswer,
  fileRepair,
  type HeldAnswersOwner,
  NO_DECLARED_FIX_REFUSAL,
  readingApprovals,
  reconcileCurrentApprovals,
  recordHeldRefusals,
  settleRepair,
  withdrawFixAnswer,
} from "./heldAnswers";
import { LeftoverBranches, type removeLeftovers } from "./leftovers";
import {
  awaitedJoins,
  carried,
  clashesEnded,
  combined,
  declarationsOf,
  type EndedClash,
  enqueue,
  fixLeft,
  fixWaits,
  forms,
  hasJoinedFixRefusal,
  hasMemberRefusal,
  heldVersions,
  hold,
  joinedSince,
  type LinePlace,
  namesChange,
  placeOf,
  pruned,
  release,
  remarked,
  reopened,
  reworded,
  type Standing,
  sentBackOf,
  unfixed,
  versionIn,
  withBases,
  withdraw,
} from "./line";
import { behindNoteWords } from "./lineBehind";
import { BatchMerges, memberName } from "./merge";
import { BATCH_NO_CHECKS_WAKE_MS, batchRunsNoChecks, noneStartedOn } from "./noChecks";
import { BatchPractice, type BatchPracticeSnapshot } from "./practice";
import { type PushOwner, pushingOf, resumePush, sendPush } from "./pushing";
import { BatchRebuilds, type RebuildFacts, untoldStack } from "./rebuild";
import { checksReading, heldChecks } from "./redChecks";
import { type AheadOwner, SentAhead } from "./sentAhead";
import { type StackDisposition, stackReady } from "./stackPractice";
import { BatchStories, batchTitle, trialMark } from "./stories";
import type { TaskReads } from "./taskReads";
import { membersOf, tipHead } from "./tip";
import {
  approvedFixInLine,
  type ConfirmedFix,
  type ConfirmedRun,
  confirmedRun,
  type DeclaredRun,
  declaredRun,
  followTrial,
  mergedAtTrial,
  startDeclaredTrial,
  startTrial,
  type TrialNotStarted,
  type TrialOwner,
} from "./trial";
import { turnOptions } from "./turnOptions";
import {
  BatchTurns,
  outsideTurn,
  passPhases,
  type TurnKind,
  type TurnRequest,
  turnOnce,
  turnRead,
} from "./turns";
import { type BatchUnmerged, unmergedWait } from "./unmerged";
import { UnnamedBases } from "./unnamedBases";
import { BATCH_WORDS } from "./words";
import { workflowsRan } from "./workflows";

export { BATCH_WORDS, type BatchPassedRefusal, batchTitle, NO_DECLARED_FIX_REFUSAL };

export type BatchHeld = {
  repo: RepoView;
  batch: OpenBatch;
  /** Every earlier send-back of the batch's changes, oldest first. */
  sentBack: BatchSendBack[];
};

export type BatchesOptions = TaskReads & {
  repos: Pick<RepoRegistry, "get" | "list" | "recordBatch" | "recordBatchAsks" | "endNoChecks">;
  forgeFor: (repo: RepoView) => Forge;
  now: () => number;
  /**
   * The crewmate request running now, if any (`currentRequest`): a write asked inside one names
   * what it waits behind as the request's step, and a crewmate's write leaves the queue unrun
   * once it has waited too long (`BatchTurns`). Absent, no write is asked inside one.
   */
  request?: () => TurnRequest | undefined;
  /** A cancellable timer for a crewmate write's wait, for deterministic checks; absent, `setTimeout`. */
  schedule?: (ms: number, run: () => void) => () => void;
  /** A task as the batch's words name it, its key; absent or unknown, its change's title. */
  name?: (taskId: string) => string | undefined;
  /**
   * What a task's standing kept merge waits on, where one stands: the words for a change
   * waiting behind that task out of the line name it (`LineBehind.wait`). Absent, none is.
   */
  mergeWait?: (taskId: string) => MergeWait | undefined;
  /**
   * These tasks' standing changed (merged, left out, sent back, the only
   * change of a failed batch): each one's kept merge runs again and reads it.
   */
  settle: (taskIds: string[]) => void;
  /**
   * A change was sent back with a reason (`sent`): its crewmate hears why,
   * with every earlier send-back of the same change, oldest first.
   */
  sentBack: (change: BatchMember, sent: BatchSendBack, earlier: BatchSendBack[]) => void;
  /**
   * A change leaves the line because its approval or its batch belongs to
   * the project's former address: unlike a send-back, its approval ends and
   * its crewmate hears why, to ask for fresh approval at the new address.
   */
  addressMoved: (change: BatchChange, reason: string) => void;
  /**
   * A task's change is leaving the line, its open batch or its left-out
   * place because no approval covers it any more (`place`, read before it
   * leaves): the owner tells its crewmate and the first mate once when the
   * approval ended, and nothing when a newer approval stands. Absent,
   * nobody hears it.
   */
  leftLine?: (left: LinePlace) => void;
  /**
   * A left-out change's clash with a change ahead ended because that change
   * merged with its batch, and no rebuild it was told stands: the owner
   * wakes its crewmate to bring it up to date when no approval runs its
   * kept merge. Absent, nobody hears it.
   */
  clashMerged?: (ended: EndedClash) => void;
  /**
   * A change that clashes (`reason`), and its crewmate rebuilds it now: on
   * the open batch's version when it clashes with that batch, left out of
   * it or waiting in line (docs/forge.md, "A change rebuilt on an open
   * batch"), or, in line or while its own checks still run, on a practice version of the next
   * batch or the default branch (`BatchRebuild.practice`, "A change rebuilt
   * while it waits"). It hears so once per version of the change and set of
   * changes the version to rebuild on carries, with where to fetch that
   * version and those changes. Absent, nobody hears it.
   */
  rebuild?: (facts: RebuildFacts) => void;
  /**
   * Whether passes practice the next batch's combine while changes wait in
   * line, and tell each clashing change's crewmate to rebuild it now
   * (docs/forge.md, "A change rebuilt while it waits"). It needs `rebuild`.
   */
  practice?: boolean;
  /**
   * Whether a change's own checks still run at this version, as the last reading of them says:
   * only then is it tried before it is in line (`tryEarly`). Absent, none is.
   */
  checksRunning?: (taskId: string, head: string) => boolean;
  /** A batch of several is held: the first mate hears it once. */
  held: (held: BatchHeld) => void;
  /**
   * The open batch's version has had no check started for `BATCH_NO_CHECKS_WAKE_MS`
   * since its push, and nothing counts its empty reading as no checks: the owner tells the
   * first mate once for that version. Called on each such pass. Absent, nobody hears it.
   */
  noneStarted?: (facts: { repo: RepoView; open: OpenBatch; waitedMs: number }) => void;
  /**
   * The open batch's checks passed at its version `BATCH_UNMERGED_WAKE_MS` ago or more with
   * nothing holding it, and it has not merged (#1941): the owner tells the first mate once for
   * that version. Called on each such pass. Absent, nobody hears it.
   */
  unmerged?: (facts: BatchUnmerged) => void;
  /**
   * A held batch's early run with its declared fix failed (`repairSet.fixes[].trial`): the fix's
   * crewmate and the batch's repair hear it once. Absent, nobody hears it.
   */
  trialFailed?: (failed: { repo: RepoView; open: OpenBatch; trial: BatchTrial }) => void;
  /**
   * A held batch's early run did not start though its declared fix's story is confirmed: the
   * combine left nothing out, yet could not carry every held member with the fix last as its
   * own difference from the version that held (`startTrial`), and nothing was pushed; or, with
   * `retry`, the start itself failed and each pass tries it again. The fix's crewmate and the
   * batch's repair hear why once for each version and reason, a failed start once for each
   * version and held version. Absent, nobody hears it.
   */
  trialNotStarted?: (notStarted: {
    repo: RepoView;
    open: OpenBatch;
    taskId: string;
    head: string;
    reason: string;
    retry?: true;
  }) => void;
  /**
   * The story `taskId` last confirmed on its own branch, at the version confirmed, for its
   * batch's early run: the app keeps it, so a pass reads it whenever the declaration comes.
   * Undefined while none is confirmed. Absent, only a confirmation itself starts a run.
   */
  confirmedFix?: (repo: RepoView, taskId: string) => ConfirmedFix | undefined;
  /**
   * A held batch's declared fix or member could not be carried by a combine or early run
   * (INF-5323): nothing was pushed, the batch stays held, and the change's crewmate and the
   * batch's repair hear it once. Absent, nobody hears it.
   */
  repairRefused?: (refused: {
    repo: RepoView;
    open: OpenBatch;
    kind: "fix" | "member";
    taskId: string;
    head: string;
    reason: string;
    cause?: "approval" | "combine";
    base?: string;
    trial?: true;
    /**
     * Only the batch's repair hears it: a repair recorded after the refusal, which the change's
     * crewmate already heard (`tellLaterRepair`).
     */
    repairOnly?: true;
  }) => void;
  /** A Start now the first mate asked for started no batch: it hears why. Absent, nobody hears it. */
  startFailed?: (facts: { repo: RepoView; reason: string; at: number }) => void;
  /** A line for the Activity feed, as a fact so it follows the language. */
  note: (fact: Said) => void;
  /** Open batch checks or waiting-line practice snapshot changed: the Batches panel reads again. */
  checksRead?: (repoId: string) => void;
  /** A line on a task's record: a fact, worded where it is read, or words as written. */
  taskNote: (taskId: string, line: string | Said) => void;
  combine?: (input: CombineInput) => Promise<Combined>;
  /** Whether a change in line clashes with the open batch's version; injectable for a test. */
  clashes?: typeof clashesWithBatch;
  /** Which open batch version a change's branch builds on; injectable for a test. */
  builtOnVersion?: typeof batchVersionIn;
  push?: typeof pushBatch;
  leftovers?: typeof removeLeftovers;
  landed?: typeof landedCommits;
  /** The credit each landed commit lost; injectable for a test. */
  creditLost?: typeof missingCredit;
  generated?: typeof generatedOnTop;
  /** A new batch branch's name; injectable for a test. */
  branchName?: () => string;
  /**
   * Read new comments on the open batch's pull request and hand each to the
   * changes it is about (docs/forge.md, "Comments on a pull request").
   * Absent, or with no runbook asking for the comment wake, nothing is read.
   */
  comments?: (input: {
    repo: RepoView;
    open: OpenBatch;
    pull: ForgePull;
    forge: Forge;
  }) => Promise<void>;
};

/**
 * Batches of your own (docs/forge.md, "Batches of your own"): the one
 * writer of a project's line of approved changes and its one open batch.
 * An approved change is a pushed branch with no pull request of its own.
 * When the line holds a change and no batch of this home's is open, the
 * changes that fit are combined at home, one commit per change, pushed to a
 * branch the app owns and opened as one pull request with the captain's
 * sign-in. The host's own reading decides what happens next: checks passed
 * and mergeable merges it; behind or conflicting combines it again; failed
 * checks hold it until a change is sent back, a declared fix is approved,
 * or its checks run again. The app reruns nothing and files nothing.
 */
export class Batches {
  /** Each project's one turn at a time at its record, writes ahead of waiting passes. */
  private readonly turns: BatchTurns;
  /**
   * Each project's open batch's checks as the last pass read them, by
   * project, kept in memory alone: after a restart the next pass reads them.
   */
  private readonly readings = new Map<string, BatchChecksReading>();
  /**
   * Each declared fix whose confirmed story started no early run, by project and task, with
   * the version, the held version and why it heard (`TrialOwner.notStarted`), kept in memory
   * alone: after a restart the next pass tries it again and tells it once more.
   */
  private readonly trialsNotStarted = new Map<string, TrialNotStarted>();

  private readonly rebuilds: BatchRebuilds;
  private readonly practice: BatchPractice;
  private readonly unnamedBases: UnnamedBases;
  private readonly batchBranch: BatchBranch;
  private readonly ahead: SentAhead;
  private readonly stories: BatchStories;
  private readonly merges: BatchMerges;
  private readonly controls: BatchControls;
  private readonly leftovers: LeftoverBranches;

  private readonly options: BatchesOptions;

  constructor(given: BatchesOptions) {
    const options = turnOptions(given);
    this.options = options;
    this.turns = new BatchTurns({
      now: () => options.now(),
      name: (repoId) => options.repos.get(repoId)?.name ?? repoId,
      begins: (repoId) => settleRepair(this.heldAnswers, repoId),
      ...(options.request ? { request: options.request } : {}),
      ...(options.schedule ? { schedule: options.schedule } : {}),
    });
    this.rebuilds = new BatchRebuilds({
      options,
      record: (repoId) => this.record(repoId),
      save: (repoId, record) => this.save(repoId, record),
      stillAt: (repo) => this.stillAt(repo) && this.options.repos.get(repo.id)?.path === repo.path,
    });
    this.unnamedBases = new UnnamedBases({
      options,
      save: (repoId, record) => this.save(repoId, record),
      stillAt: (repo) => this.stillAt(repo),
    });
    const besideThePass: AheadOwner = {
      record: (repoId) => this.record(repoId),
      save: (repoId, record) => this.save(repoId, record),
      stillAt: (repo) => this.stillAt(repo),
      turn: (repoId, work) => this.serial(repoId, "job", work),
      now: () => options.now(),
    };
    this.ahead = new SentAhead(besideThePass);
    this.practice = new BatchPractice({
      ...besideThePass,
      options,
      approved: options.approved,
      tellOpen: (...told) => this.rebuilds.tellRebuild(...told),
      onPracticed: (repoId) => this.options.checksRead?.(repoId),
      fitted: (repo, tip) => {
        this.ahead.send(repo, tipHead(tip));
        this.stories.sendAhead(repo, membersOf(tip), this.options.forgeFor(repo));
      },
      kept: (repo) => this.ahead.kept(repo),
    });
    this.stories = new BatchStories({
      ...besideThePass,
      options,
      label: (repo, open) => this.label(repo, open),
    });
    this.merges = new BatchMerges({
      options,
      record: (repoId) => this.record(repoId),
      save: (repoId, record) => this.save(repoId, record),
      label: (repo, open) => this.label(repo, open),
      atBatchAddress: (repo, open) => this.atBatchAddress(repo, open),
      recombine: (repo, record, join, options) => this.recombine(repo, record, join, options),
      withCurrentApprovals: (repo, record) => this.withCurrentApprovals(repo, record),
      title: (members) => this.stories.title(members),
      settleTold: (record, branch) => this.rebuilds.settleTold(record, branch),
      toldOn: (record, branch) => this.rebuilds.toldOn(record, branch),
    });
    this.controls = new BatchControls({
      options,
      record: (repoId) => this.record(repoId),
      save: (repoId, record) => this.save(repoId, record),
      busy: (repoId) => this.turns.busy(repoId),
      turns: this.turns,
      pass: (repoId) => this.pass(repoId),
      turnFailed: (repoId, caught) => this.turnFailed(repoId, caught),
      label: (repo, open) => this.label(repo, open),
      atBatchAddress: (repo, open) => this.atBatchAddress(repo, open),
      closeAndReadBack: (repo, record, ended) => this.merges.closeAndReadBack(repo, record, ended),
      resumePush: (repo, record) => resumePush(this.pushes, repo, record),
      recombine: (repo, record, join) => this.recombine(repo, record, join),
      clashesEnded: (repoId) => this.clashesEnded(repoId),
    });
    this.leftovers = new LeftoverBranches(options, (repoId, caught) =>
      this.turnFailed(repoId, caught),
    );
    this.batchBranch = new BatchBranch({
      options,
      save: (repoId, record) => this.save(repoId, record),
      stillAt: (repo) => this.stillAt(repo),
    });
  }

  stackDisposition(
    repoId: string,
    taskId: string,
    childHead: string,
    parentId: string,
    parentHead: string,
  ): StackDisposition {
    const repo = this.options.repos.get(repoId);
    if (!repo || !this.options.practice) return "recover";
    // It takes the project's turns itself, a short one at a time.
    const start = (job: () => Promise<void>) => job();
    return this.practice.stackDisposition(repo, taskId, childHead, parentId, parentHead, start);
  }

  /** The open batch's checks as last read at its version; undefined before the first reading. */
  checksReading(repoId: string): BatchChecksReading | undefined {
    const reading = this.readings.get(repoId);
    const record = this.record(repoId);
    const open = record.open;
    const trial = repairTrialOf(record);
    // An early run with a held batch's fix is read at its own commit (`repairSet.fixes[].trial`),
    // and a held batch waiting for its fix at whatever its pull request carries (`follow`).
    const awaitsFix = open?.hold !== undefined && record.repairSet?.awaits !== undefined;
    return reading && (reading.head === open?.head || reading.head === trial?.head || awaitsFix)
      ? reading
      : undefined;
  }
  /** The waiting line's latest practice snapshot for `repoId`, when it still matches the record. */
  practiceSnapshot = (repoId: string): BatchPracticeSnapshot | undefined =>
    this.practice.snapshot(repoId, this.record(repoId));

  /**
   * The end of the tries under way on a project's tip (`BatchPractice.run`) and of what they send
   * ahead of a start, or now with none.
   */
  fitted = async (repoId: string): Promise<void> => {
    await this.practice.settled(repoId);
    await Promise.all([this.ahead.settled(repoId), this.stories.settled(repoId)]);
  };

  /** Keeps a pass's reading of the open batch's checks, and says so only when it changed. */
  private read(
    repoId: string,
    head: string,
    items: readonly ForgeCheck[],
    checks: ForgeChecks,
  ): void {
    const reading = checksReading(head, this.options.now(), items, checks);
    const before = this.readings.get(repoId);
    this.readings.set(repoId, reading);
    const { at: _at, ...now } = reading;
    if (before) {
      const { at: _then, ...then } = before;
      if (JSON.stringify(then) === JSON.stringify(now)) return;
    }
    this.options.checksRead?.(repoId);
  }

  record(repoId: string): BatchRecord {
    return this.options.repos.get(repoId)?.batch ?? EMPTY_BATCH_RECORD;
  }

  /** What a change's own merge reads of its place (`changeStanding`). */
  standing(repoId: string, taskId: string, head: string): Standing | undefined {
    const record = (id: string) => this.record(id);
    return changeStanding({ options: this.options, record }, repoId, taskId, head);
  }

  /** Every send-back of a task's change, at any version, oldest first. */
  sentBack(repoId: string, taskId: string): BatchSendBack[] {
    return sentBackOf(this.record(repoId), taskId);
  }

  /** A change's place as its batch check says it (`changeStatus`). */
  status(repoId: string, taskId: string, head: string): BatchStatus | undefined {
    const record = (id: string) => this.record(id);
    const standing: Batches["standing"] = (...change) => this.standing(...change);
    return changeStatus({ options: this.options, record, standing }, repoId, taskId, head);
  }

  /**
   * Put an approved change in line and start a pass. A change that carries a
   * repair's declaration of the held batch's fix is marked so, whichever came first.
   */
  async enqueue(repoId: string, change: BatchChange): Promise<void> {
    await this.write(repoId, "write", change.taskId, (record) => {
      // Still a fix after its batch was closed and put back in line, until a batch merges or ends.
      const fix = declarationsOf(record, change).length > 0;
      const repo = this.options.repos.get(repoId);
      const approval = repo && this.options.rebuildApproval?.(change, repo);
      // A delayed enqueue must not replace a newer candidate while the batch pass held the writer.
      if (
        repo &&
        !fix &&
        record.rebuilds?.some((told) => told.taskId === change.taskId) &&
        this.options.rebuildApproval &&
        change.fork === undefined &&
        !approval
      )
        return record;
      // Timed inside the writer, so a batch that formed while this waited for it formed before
      // this version joined the line, and the standing list does not call it passed over.
      const candidate = {
        ...change,
        ...(approval ? { approval: approval.id } : {}),
        admitted: this.options.now(),
      };
      return enqueue(record, candidate);
    });
    this.practice.endEarly(repoId, change);
    void this.pass(repoId);
  }

  /**
   * Try an approved change on the waiting batch's tip while its own checks still run, so a clash
   * reaches its crewmate now (docs/forge.md, "A change rebuilt while it waits"). It is not in
   * line: only `enqueue`, once those checks passed, puts it there.
   */
  tryEarly(repoId: string, change: BatchChange): void {
    const repo = this.options.repos.get(repoId);
    if (!repo || !this.options.practice) return;
    void outsideTurn(() => this.practice.tryEarly(repo, change)).catch((caught: unknown) =>
      this.turnFailed(repoId, caught),
    );
  }

  /**
   * A task's approval ended, or the task closed: its change leaves the line
   * and the batch. `only` names the change the ended approval covered, read
   * in the same write that withdraws it, so another change of the task in
   * its place stays.
   */
  async withdraw(
    repoId: string,
    taskId: string,
    only?: (place: LinePlace) => boolean,
  ): Promise<void> {
    let left: LinePlace | undefined;
    const changed = await this.write(repoId, "write", taskId, (record) => {
      left = placeOf(record, taskId);
      if (only && (!left || !only(left))) {
        left = undefined;
        return record;
      }
      const next = withdraw(record, taskId);
      return JSON.stringify(next) === JSON.stringify(record) ? record : next;
    });
    if (left) this.options.leftLine?.(left);
    if (changed) void this.pass(repoId);
  }

  /**
   * A change's story was confirmed on its pushed branch at `head`, as a
   * story revised under a kept approval is. The version already waiting
   * keeps its place and takes the story's title and words, and the pull
   * request that carries it is described again from the story as it reads
   * now; any other version of the task leaves the line and the batch. A change
   * the record names nowhere has nothing there to revise, so it takes no turn
   * and answers while a pass runs, unless a write asked first may still add it.
   * Answers what the confirmed version does to a held batch's early run (`confirmedRun`).
   */
  async revise(
    repoId: string,
    change: Omit<ConfirmedFix, "branch"> & Partial<Pick<ConfirmedFix, "branch">>,
    sameFiles?: (first: string, second: string) => boolean,
  ): Promise<
    ConfirmedRun & {
      /** Its new commit words start the checks of the batch that carries it again. */
      restartsChecks?: true;
    }
  > {
    let member = false;
    let restarts = false;
    this.stories.revised(change);
    const nothingToRevise =
      !this.turns.writing(repoId, change.taskId) && !namesChange(this.record(repoId), change);
    const revised = (record: BatchRecord): BatchRecord => {
      const restored = [...record.line, ...(record.open?.members ?? [])].find(
        (entry) =>
          entry.taskId === change.taskId &&
          entry.branch === change.branch &&
          entry.head !== change.head &&
          declarationsOf(record, entry).length === 0 &&
          !entry.heldBase &&
          !!entry.approval &&
          record.rebuilds?.some(
            (told) =>
              told.taskId === entry.taskId &&
              told.head === entry.head &&
              told.restoredApproval === entry.approval,
          ),
      );
      const repo = this.options.repos.get(repoId);
      // A story confirmed by a rebuild already in flight does not supersede the restored approval.
      // The ordinary combine still checks what the branch publishes before carrying that approval.
      if (restored && repo && this.options.rebuildApproval?.(restored, repo)) return record;
      const next = reworded(record, change);
      restarts = replacedWords(record, change) !== undefined;
      const mine = (entry: { taskId: string }) => entry.taskId === change.taskId;
      member = Boolean(next.open?.members.some(mine) || repairTrialOf(next)?.members.some(mine));
      // A story can read differently under the same title and words, and a pass may be reading it.
      if (member) {
        this.stories.described.delete(repoId);
        this.turns.changed(repoId);
      }
      return JSON.stringify(next) === JSON.stringify(record) ? record : next;
    };
    const changed = !nothingToRevise && (await this.write(repoId, "crew", change.taskId, revised));
    const { branch } = change;
    const fix = branch ? { ...change, branch } : undefined;
    // Read before `startTrial` goes in line, which replaces what this answers from.
    const told = fix ? confirmedRun(this.trials, repoId, fix, sameFiles) : {};
    // A held batch's declared fix starts the batch's own checks with it (`startTrial`).
    if (fix) this.startRun(repoId, () => startTrial(this.trials, repoId, fix));
    if (changed || member) void this.pass(repoId);
    return { ...told, ...(restarts ? { restartsChecks: true as const } : {}) };
  }

  private startRun(repoId: string, start: () => Promise<void>): void {
    void this.turns
      .job(repoId, start)
      .catch((caught: unknown) => console.warn(`[batches] ${repoId}: ${gitFailure(caught)}`));
  }

  /** What the held batch does with `taskId`'s declared fix as it stands (`declaredRun`). */
  earlyRun(repoId: string, taskId: string): DeclaredRun | undefined {
    return declaredRun(this.trials, repoId, taskId);
  }

  /** What an early run with a held batch's fix reaches of this owner (`TrialOwner`). */
  private get trials(): TrialOwner {
    return {
      options: this.options,
      record: (repoId) => this.record(repoId),
      save: (repoId, record) => this.save(repoId, record),
      recombine: (repo, record, join) => this.recombine(repo, record, join),
      follow: (repo, record) => this.follow(repo, record),
      pushedHead: (forge, branch) => this.batchBranch.pushedHead(forge, branch),
      read: (repoId, head, items, checks) => this.read(repoId, head, items, checks),
      label: (repo, open) => this.label(repo, open),
      atBatchAddress: (repo, open) => this.atBatchAddress(repo, open),
      stillAt: (repo) => this.stillAt(repo),
      generated: (repo, branch, head, pushed) =>
        this.batchBranch.writeGenerated(repo, branch, head, pushed),
      describe: async (repo, open, forge) => {
        if (this.stories.described.get(repo.id) !== trialMark(open.head))
          await this.stories.describe(repo, open, forge, true);
      },
      notStarted: this.trialsNotStarted,
    };
  }

  private get pushes(): PushOwner {
    return {
      options: this.options,
      ahead: this.ahead,
      record: (repoId) => this.record(repoId),
      save: (repoId, record) => this.save(repoId, record),
      withCurrentApprovals: (repo, record) => this.withCurrentApprovals(repo, record),
      pushedHead: (forge, branch) => this.batchBranch.pushedHead(forge, branch),
      stillAt: (repo) => this.stillAt(repo),
      pushedBatch: (repo, record, result, push, forge) =>
        this.pushedBatch(repo, record, result, push, forge),
    };
  }

  private get heldAnswers(): HeldAnswersOwner {
    return {
      repo: (repoId) => this.options.repos.get(repoId),
      record: (repoId) => this.record(repoId),
      save: (repoId, record) => this.save(repoId, record),
      recordAsks: (repoId, asks) => this.options.repos.recordBatchAsks(repoId, asks),
      write: (repoId, taskId, change) => this.write(repoId, "crew", taskId, change),
      serial: (repoId, taskId, run) => this.serial(repoId, "crew", run, taskId),
      pass: (repoId) => this.pass(repoId),
      forgeFor: (repo) => this.options.forgeFor(repo),
      now: () => this.options.now(),
      stillAt: (repo) => this.stillAt(repo),
      atBatchAddress: (repo, open) => this.atBatchAddress(repo, open),
      pushedHead: (forge, branch) => this.batchBranch.pushedHead(forge, branch),
      push: this.options.push ?? pushBatch,
      label: (repo, open) => this.label(repo, open),
      approvedFixInLine: (repo, record) => approvedFixInLine(this.options, repo, record),
      follow: (repo, record) => this.follow(repo, record),
      replaceWaited: (repo, record) => this.merges.replaceWaited(repo, record),
      recombine: (repo, record, join) => this.recombine(repo, record, join),
      clashesEnded: (repoId) => this.clashesEnded(repoId),
      note: (fact) => this.options.note(fact),
      taskNote: (taskId, line) => this.options.taskNote(taskId, line),
      sentBack: (change, sent, earlier) => this.options.sentBack(change, sent, earlier),
      settle: (taskIds) => this.options.settle(taskIds),
      name: (record, taskId) => memberName(this.options, record, taskId),
      ...(this.options.repairRefused ? { repairRefused: this.options.repairRefused } : {}),
    };
  }

  /**
   * A repair declares its own change the held batch's fix: approved, it joins that batch's held
   * changes alone and ends the hold; the changes waiting in line form the next batch. One already
   * waiting in line is marked now and joins on this pass; one approved later, as it goes in line
   * (`at`: its commit as declared). While the held version keeps (`keepsHeldVersion`), the fix
   * waits for the next batch instead. Refused in words when no batch is held, or not at the
   * version its task read.
   */
  async declareFix(
    repoId: string,
    taskId: string,
    at?: string,
    held?: string,
  ): Promise<string | undefined> {
    const refused = await declareFixAnswer(this.heldAnswers, repoId, taskId, at, held);
    // A pass starts a run only while none stands; one declared last takes another fix's place.
    if (!refused) this.startRun(repoId, () => startDeclaredTrial(this.trials, repoId, taskId));
    return refused;
  }

  /**
   * Withdraw a repair's own fix declaration (`batch.fix` false). If its early run
   * still sits on the batch's branch, puts the held version back there. Refused in
   * words when this task has no declared fix on the held batch.
   */
  async withdrawFix(repoId: string, taskId: string): Promise<string | undefined> {
    return withdrawFixAnswer(this.heldAnswers, repoId, taskId);
  }

  /**
   * The task repairing the project's held batch (`OpenBatch.repair`): the
   * one the first mate started with the `repairs_batch` mark, or one whose
   * batch declaration answered the hold. It stays recorded while that task
   * is open and the batch is, and the Batches panel and Settings name it.
   * Saved before this answers, so a caller can file it in one transaction
   * with the task; its turn, started here, only moves it into the record.
   * Refused in words when no batch of this project is held.
   */
  markRepair(repoId: string, taskId: string): string | undefined {
    const refused = fileRepair(this.heldAnswers, repoId, taskId);
    if (refused === undefined)
      void this.serial(repoId, "write", async () => {}).catch((caught: unknown) =>
        this.turnFailed(repoId, caught),
      );
    return refused;
  }

  /**
   * A repair judged that the held batch's version `head` passed on a rerun
   * of its failed checks: those checks are answered at that version, and the
   * batch merges once every other check passed, before any declared fix,
   * which goes to the next batch; `fix` declares the repair's own change
   * that fix in the same write, or withdraws its declared fix in the same
   * turn (`{ withdraw }`). Refused, by why, when the batch is not
   * held for its checks at that version, when it waits for a fix after a
   * send-back, since its version still carries the changes sent back, or
   * when the fix it withdraws is not declared there.
   */
  async declarePassed(
    repoId: string,
    head: string,
    /**
     * The repair's own task, when it declares its change the fix in the same answer, or
     * `{ withdraw }` naming it when it withdraws its declared fix there.
     */
    fix?: string | { withdraw: string },
    /** The task that declared it, recorded as the hold's repair (`OpenBatch.repair`). */
    by?: string,
    /** The commit `fix` had committed as it declared it (`repairSet.fixes[].boundCommit`). */
    at?: string,
  ): Promise<BatchPassedRefusal | undefined> {
    return declarePassedAnswer(this.heldAnswers, repoId, head, fix, by, at);
  }

  /**
   * A by-hand answer to a held batch, or Try again on a batch waiting on a
   * merge its host still reads as running (`mergeWait`), from Settings, the
   * Batches panel, the first mate or a repair.
   */
  async answer(
    repoId: string,
    answer: BatchAnswer,
    fix?: string | { withdraw: string },
    /** A repair's own task, when its declaration sent changes back: recorded as the hold's repair. */
    by?: string,
    at?: string,
  ): Promise<string | undefined> {
    const refused = await answerHeldBatch(this.heldAnswers, repoId, answer, fix, by, at);
    return refused === undefined || typeof refused === "string" ? refused : englishOf(refused);
  }

  /** The same answer for Settings, where a refusal fails the request with its words, in the captain's language where it has them. */
  async answerOrThrow(repoId: string, answer: BatchAnswer): Promise<{ ok: true }> {
    const refused = await answerHeldBatch(this.heldAnswers, repoId, answer);
    if (refused)
      throw new Error(
        typeof refused === "string" ? refused : (wordSaid(refused) ?? englishOf(refused)),
      );
    return { ok: true };
  }

  /** The captain's control of a project's batches, answered as `BatchControls.control` says. */
  control(repoId: string, control: BatchControl, wake = false): Promise<Said | undefined> {
    return this.controls.control(repoId, control, wake);
  }

  /** The same control for a request, where a refusal fails it with its words in the captain's language. */
  async controlOrThrow(repoId: string, control: BatchControl, wake = false): Promise<{ ok: true }> {
    const refused = await this.control(repoId, control, wake);
    if (refused) throw new Error(wordSaid(refused) ?? englishOf(refused));
    return { ok: true };
  }

  /** Every project with a line, a batch, receipts or a saved control takes one pass. */
  async sweep(): Promise<void> {
    await Promise.all(
      this.options.repos
        .list()
        .filter((repo) => repo.batch !== undefined || repo.batchAsks?.waiting.length)
        .map((repo) => this.pass(repo.id)),
    );
  }

  /**
   * One step of a project's line and batch, from what the host reads now, starting after this
   * ask: one asked while another waits joins it (`BatchTurns.pass`).
   */
  pass(repoId: string): Promise<void> {
    const phases = passPhases(repoId, () => this.options.now());
    return this.turns.pass(repoId, () =>
      this.step(repoId, phases).catch((caught: unknown) => this.turnFailed(repoId, caught)),
    );
  }

  private asked(repoId: string): boolean {
    return Boolean(this.options.repos.get(repoId)?.batchAsks?.waiting.length);
  }

  private turnFailed(repoId: string, caught: unknown): void {
    // A sign-in, the network or a busy host: the next pass reads again.
    if (!isSignInForgeFailure(caught) && !isTransientForgeFailure(caught))
      console.warn(
        `[batches] ${repoId}: ${caught instanceof ForgeError ? caught.message : gitFailure(caught)}`,
      );
  }

  /**
   * One change to a project's record, in turn with its passes (`BatchTurns`), and ahead of
   * those waiting. `crew` marks a write a crewmate's request asked for, which may leave the
   * queue unrun and reject with why. `taskId` is the task it may put in the record
   * (`BatchTurns.take`). Answers whether the record changed.
   */
  private write(
    repoId: string,
    kind: "write" | "crew",
    taskId: string | undefined,
    change: (record: BatchRecord) => BatchRecord,
  ): Promise<boolean> {
    return this.serial(
      repoId,
      kind,
      async () => {
        const record = this.record(repoId);
        const next = change(record);
        if (next === record) return false;
        this.save(repoId, next);
        return true;
      },
      taskId,
    );
  }

  private serial<T>(
    repoId: string,
    kind: Exclude<TurnKind, "pass">,
    run: () => Promise<T>,
    taskId?: string,
  ): Promise<T> {
    return this.turns.take(repoId, kind, run, taskId);
  }

  private async step(repoId: string, phases: ReturnType<typeof passPhases>): Promise<void> {
    // Before the record is read: the pass carries what it read to its last save.
    const reading = this.options.approvalsRead?.();
    if (reading) await turnRead(() => reading);
    settleRepair(this.heldAnswers, repoId);
    const repo = this.options.repos.get(repoId);
    if (!repo) return;
    phases.start();
    try {
      await this.stepPhases(repoId, repo, (phase) => {
        phases.lap(phase);
        this.turns.settled(repoId);
      });
    } finally {
      phases.end();
    }
  }

  private async stepPhases(
    repoId: string,
    repo: RepoView,
    lap: (phase: string) => void,
  ): Promise<void> {
    let record = this.record(repoId);
    const former = record.open;
    if (former && !this.atBatchAddress(repo, former)) {
      const { open: _former, formed: _formed, ...withoutOpen } = record;
      const next = unfixed(withoutOpen, repairFixesOf(record));
      record = this.save(repoId, next);
      const reason =
        "the batch belongs to a former or unverified project address; confirm the change at the approved address and request fresh approval";
      for (const member of former.members) {
        this.options.taskNote(member.taskId, BATCH_WORDS.sentBackTask(reason));
        this.options.addressMoved(member, reason);
      }
    }
    const before = record;
    record = pruned(record, this.options.live);
    if (record.open?.hold && record.repairSet?.awaits === "" && before.repairSet?.awaits)
      this.options.note(BATCH_WORDS.fixClosed(repo.name, this.label(repo, record.open)));
    record = this.save(repoId, remarked(this.withCurrentApprovals(repo, record)));
    lap("read");
    if (this.asked(repoId)) {
      await this.controls.carry(repoId);
      record = this.record(repoId);
    }
    if (record.pushing) record = await resumePush(this.pushes, repo, record);
    lap("asks");
    // Only a line with an ordinary change and a batch version to build on waits on git here.
    if (
      ((record.open?.members.length && !record.open.hold) || record.rebuilds?.length) &&
      record.line.some(
        (entry) =>
          !entry.onBatch &&
          declarationsOf(record, entry).length === 0 &&
          !untoldStack(record, entry),
      )
    )
      record = await this.rebuilds.markRebuilt(repo, record);
    if (this.unnamedBases.asks(repo, record, "pass"))
      record = await this.unnamedBases.mark(repo, record, "pass");
    lap("rebuilt");
    if (record.open) record = await this.follow(repo, record);
    // Before the line's own work below, which a long line keeps busy for minutes.
    await startDeclaredTrial(this.trials, repoId);
    record = this.record(repoId);
    lap("follow");
    if (record.rebuilds?.some((told) => told.merged))
      record = await this.rebuilds.wakeStanding(repo, this.options.forgeFor(repo));
    lap("standing");
    // One asked while this pass read the host counts now: a pause before a batch forms.
    if (this.asked(repoId)) {
      await this.controls.carry(repoId);
      record = this.record(repoId);
    }
    if (forms(record, repo.batchGap, this.options.now()))
      record = await this.recombine(repo, record, "none");
    lap("combine");
    await this.rebuilds.reconcileExcluded(repo);
    lap("excluded");
    // The tip tries each waiting change, on the open batch's version too, outside this turn.
    if (this.options.practice)
      void outsideTurn(() => this.practice.run(repo)).catch((caught: unknown) =>
        this.turnFailed(repoId, caught),
      );
    else await this.rebuilds.tryLine(repo);
    this.clashesEnded(repoId);
    lap("line");
    await this.leftovers.look(repo);
    lap("leftovers");
  }

  /** A kept approval covers a version only at its approved repository. */
  private withCurrentApprovals(repo: RepoView, record: BatchRecord): BatchRecord {
    return readingApprovals(this.options, () =>
      reconcileCurrentApprovals(
        {
          ...this.heldAnswers,
          approved: this.options.approved,
          ...(this.options.leftLine ? { leftLine: this.options.leftLine } : {}),
          addressMoved: this.options.addressMoved,
        },
        repo,
        record,
      ),
    );
  }

  /**
   * A change left out only for a clash with a change ahead of it hears once
   * when that clash ends: the change ahead merged, so the left-out one can
   * be brought up to date now, or it left, so the same version goes back
   * in line. Its kept merge runs again and reads which.
   */
  private clashesEnded(repoId: string): void {
    const before = this.record(repoId);
    const repo = this.options.repos.get(repoId);
    const { record, ended } = clashesEnded(
      before,
      LEFT_OUT_WORDS.conflict,
      (entry) => !!repo && this.rebuilds.awaitingReconciliation(repo, before, entry),
    );
    if (ended.length === 0) return;
    this.save(repoId, record);
    for (const entry of ended) {
      // Its crewmate was told to rebuild on the batch that merged, and that rebuild stands.
      if (entry.how === "merged" && entry.rebuilt) continue;
      this.options.taskNote(
        entry.taskId,
        entry.how === "merged" ? BATCH_WORDS.clashMerged : BATCH_WORDS.clashLeft,
      );
      // A version already told to bring it up to date with the default branch hears that once.
      if (entry.how === "merged" && !entry.mainTold) this.options.clashMerged?.(entry);
    }
    // One whose rebuild stands since that batch merged keeps waiting for its rebuilt version.
    const read = ended.filter((entry) => !(entry.how === "merged" && entry.rebuilt));
    if (read.length) this.options.settle(read.map((entry) => entry.taskId));
  }

  private stillAt(repo: RepoView): boolean {
    return this.options.repos.get(repo.id)?.origin === repo.origin;
  }

  /** Never reuse a batch number or branch in another repository. */
  private atBatchAddress(repo: RepoView, open: OpenBatch): boolean {
    const current = this.options.repos.get(repo.id);
    return (
      !!current &&
      current.origin === repo.origin &&
      (open.origin !== undefined
        ? open.origin === current.origin
        : !!open.url && requestLinkAtRepo(current, open.url))
    );
  }

  /** The open batch, from the host's reading of its pull request and checks. */
  private async follow(repo: RepoView, record: BatchRecord): Promise<BatchRecord> {
    const forge = this.options.forgeFor(repo);
    let open = record.open as OpenBatch;
    if (!this.atBatchAddress(repo, open)) return record;
    // A merge that may still finish takes whatever the branch holds then (`settleUnconfirmed`).
    const sent = open.unconfirmed?.head === open.head;
    // Every member left: the line takes the batch's branch and pull request, or it ends,
    // unless the batch waits for its repair's fix, which it takes the same way once approved.
    // While the captain paused new batches the line keeps waiting and the batch ends.
    if (
      open.members.length === 0 &&
      !sent &&
      !(open.hold && record.repairSet?.awaits !== undefined)
    )
      return record.line.length && !record.paused
        ? this.recombine(repo, record, "line")
        : this.merges.abandon(repo, record, forge);
    if (open.number === undefined) {
      // A crash between the push and the pull request's confirmation: read before writing.
      // A wait between finding that pull request and recording it lets a second pass adopt it again.
      const found = await forge.changeFor(open.branch);
      const opened = found
        ? undefined
        : await this.stories.openRequest(
            open,
            forge,
            await resolvedWorkBranch(repo.workingBranch, () => forge.defaultBranch()),
          );
      const change = found ?? (opened as { change: ForgeChange }).change;
      if (change.number === undefined) return record;
      open = {
        ...open,
        number: change.number,
        url: forge.url(change),
        pushed: this.options.now(),
      };
      record = this.save(repo.id, { ...record, open });
      this.options.note(BATCH_WORDS.formed(repo.name, this.label(repo, open), open.members.length));
      // A pull request this pass opened carries the batch's words as sent, and the stories
      // past its description follow in comments.
      if (opened && (await this.stories.continueIn(forge, change.number, opened.comments, true)))
        this.stories.wrote(repo, open, opened.uncarried);
    }
    if (!forge.pull) return record;
    const pull = await forge.pull(open.number as number);
    if (
      !this.atBatchAddress(repo, open) ||
      pull.number !== open.number ||
      (pull.branch && pull.branch !== open.branch)
    )
      return record;
    if (pull.merged) {
      // Merged by hand where the project lives at the early run's commit: it carried the fix.
      const ran = mergedAtTrial(record, pull.headSha);
      if (ran)
        return this.merges.finish(
          repo,
          this.save(repo.id, ran),
          forge,
          pull.mergedSha,
          pull.headSha,
        );
      return this.merges.finish(repo, record, forge, pull.mergedSha, pull.headSha);
    }
    // A sent write under delivery verification cannot be undone by a lagging readback.
    if (sent && open.unconfirmed?.result) return record;
    if (pull.state === "closed") {
      // Closed where the project lives without a merge: the changes go back in line.
      await forge.deleteBranch?.(open.branch).catch(() => {});
      const saved = this.save(repo.id, reopened(record, this.options.now()));
      this.rebuilds.settleTold(saved, open.branch);
      return saved;
    }
    // A comment reading that fails is read again on a later pass; the batch goes on.
    await this.options.comments?.({ repo, open, pull, forge }).catch((caught: unknown) => {
      console.warn("[batches] could not read the batch's comments:", caught);
    });
    // An early run with the held batch's fix decides first, while it still answers the batch.
    if (repairTrialOf(record)) {
      const tried = await followTrial(this.trials, repo, record, forge, pull);
      if (tried) return tried;
      record = this.record(repo.id);
      open = record.open as OpenBatch;
    }
    // A held batch whose repair sent changes back beside its own fix waits for that fix,
    // so it is combined once, with the fix, and never merges what was sent back meanwhile.
    if (open.hold && record.repairSet?.awaits !== undefined) {
      if (awaitedJoins(record)) return this.recombine(repo, record, "fixes");
      // Its checks are still read while it waits, so the panel's "a check still runs" stays
      // true only while one does, and a restart's unread checks end at this pass. They are
      // read at whatever its pull request carries: its held version, or the commit of an
      // early run dropped by the send-back, which nothing pushes over until the fix joins.
      const checks = await forge.checks({
        number: pull.number,
        url: open.url ?? null,
        branch: open.branch,
        headSha: pull.headSha,
        title: pull.title ?? this.stories.title(open.members),
      });
      this.read(repo.id, pull.headSha, checks.items, checks);
      return record;
    }
    if (sent) return this.merges.settleUnconfirmed(repo, record, forge, open);
    if (open.stale) return this.recombine(repo, record, "none");
    if (pull.headSha !== open.head) {
      // A pull request can trail its branch for a moment after a push: the
      // next pass reads on. A branch that itself is elsewhere carries a
      // version this record never kept (a push whose record was lost, or a
      // commit that is no approved change), so the batch is combined again
      // over what the host holds now.
      const pushed = await this.batchBranch.pushedHead(forge, open.branch);
      if (pushed === open.head) return record;
      // The project's own checks may add one commit of generated files on top: it stands
      // as the batch's version, and the checks run on it (docs/forge.md, "A generated commit").
      const taken = pushed ? await this.batchBranch.takeGenerated(repo, record, pushed) : undefined;
      if (taken) return taken;
      return this.recombine(repo, record, "none", { pushed });
    }
    if (open.queued === open.head && forge.inHostQueue) {
      // The host's own merge queue took this version: it is read there, never sent again.
      if (await forge.inHostQueue(open.number as number)) return record;
      // The host may have merged or closed it between the two reads.
      const after = await forge.pull(open.number as number);
      if (after.merged)
        return after.number === open.number &&
          after.headSha === open.head &&
          (!after.branch || after.branch === open.branch)
          ? this.merges.finish(repo, record, forge, after.mergedSha, after.headSha)
          : record;
      if (after.state !== "open") return record;
      // Removed without a merge: held with the host's verdict until a person answers.
      const { queued: _queued, ...left } = open;
      const detail = BATCH_WORDS.removed(forge.place ?? BATCH_WORDS.host);
      const held = hold(
        { ...record, open: left },
        { at: this.options.now(), head: open.head, reason: "merge-way", checks: [], detail },
      );
      this.save(repo.id, held.record);
      if (held.fresh)
        this.options.note(BATCH_WORDS.removedHeld(repo.name, this.label(repo, open), forge.place));
      return held.record;
    }
    // A held batch's approved fix joins it alone; the changes waiting in line form the next
    // batch. A batch held for its checks reads them first: a version that passes on a rerun
    // merges as it is, and the fix goes to the next batch. So does the fix of a passed version
    // that a branch rule or the project's allowed merges hold (`keepsHeldVersion`).
    if (fixWaits(record) && open.hold?.reason !== "checks")
      return this.recombine(repo, record, "fixes");
    if (this.stories.described.get(repo.id) !== open.head) {
      await this.stories.describe(repo, open, forge);
      this.turns.settled(repo.id);
    }
    const change: ForgeChange = {
      number: pull.number,
      url: open.url ?? null,
      branch: open.branch,
      headSha: open.head,
      title: pull.title ?? this.stories.title(open.members),
    };
    const checks = await forge.checks(change);
    // A check that ran on the batch pull request ends the project's record
    // that it runs none, as on a change's own pull request.
    const [ran] = repo.noChecks ? checksThatRan(checks.items) : [];
    if (ran)
      this.options.repos.endNoChecks(repo.id, { check: ran.name, change: forge.label(change) });
    // Every check passed or skipped is green. A reading where no check ran - none at
    // all, or only skipped ones - is green only on a host with no checks, or in a
    // project recorded as running none a minute after this version's push; a member's
    // declaration covers its own branch, never the batch pull request's checks
    // (`batchRunsNoChecks`). The failed checks the repair judged passed on a rerun are
    // answered at this version; any other check, one that fails later included, still
    // counts.
    const answered =
      record.repairSet?.passed?.head === open.head ? record.repairSet.passed.checks : [];
    // A workflow the project's last finished batch ran, missing from this version's reading,
    // holds it pending for a while after its push (docs/forge.md, "A batch's own workflows").
    const items = awaitingWorkflows(
      checks.items.map((item) =>
        isRedCheckState(item.state) && answered.includes(item.name)
          ? { ...item, state: "success" as const }
          : item,
      ),
      record.workflows,
      open.pushed ?? open.since,
      this.options.now(),
    );
    const workflows = workflowsRan(checks, items);
    if (workflows && JSON.stringify(workflows) !== JSON.stringify(record.workflows))
      record = this.save(repo.id, { ...record, workflows });
    const summary = checkSnapshotSummary({
      headSha: open.head,
      items,
      ...(checks.complete !== undefined ? { complete: checks.complete } : {}),
      ...(checks.problem ? { problem: checks.problem } : {}),
      absenceDeclared: batchRunsNoChecks({
        hostHasChecks: forge.hasChecks,
        projectRecord: this.options.repos.get(repo.id)?.noChecks !== undefined,
        pushed: open.pushed ?? this.options.now(),
        now: this.options.now(),
      }),
    });
    this.read(repo.id, open.head, items, checks);
    if (summary.overall === "pending" && noneStartedOn(checks))
      record = this.noneStarted(repo, record);
    if (summary.overall === "red") {
      const held = hold(record, {
        at: this.options.now(),
        head: open.head,
        reason: "checks",
        ...heldChecks(items, checks),
      });
      // Failed again with its approved fix waiting: the fix joins now, and no repair is woken.
      if (fixWaits(held.record))
        return this.recombine(repo, this.save(repo.id, held.record), "fixes");
      if (held.fresh) this.heldNow(repo, this.save(repo.id, held.record));
      else if (held.record !== record) this.save(repo.id, held.record);
      return held.record;
    }
    // Never release a checks hold on a declared pass or green rerun while a held
    // member's approval ended or a joined fix holds an active combine refusal.
    if (open.hold) {
      if (open.hold.reason === "checks") {
        const checked = this.withCurrentApprovals(repo, record);
        if (checked !== record) record = this.save(repo.id, checked);
      }
      if (hasMemberRefusal(record, "approval") || hasJoinedFixRefusal(record)) return record;
    }
    // Checks that run again end a hold of failed checks: the repair judged a flake.
    if (open.hold?.reason === "checks") record = this.save(repo.id, release(record));
    if (summary.overall === "pending") return this.notMerging(repo, record);
    // The host's own reading of a moved default branch, with no rule of the app's.
    if (pull.readiness === "behind" || pull.readiness === "conflict")
      return this.recombine(repo, record, "none");
    // A merge the host refused at this version is never sent again: Try again makes a new one.
    if (open.hold?.reason === "merge-way" && open.hold.head === open.head && open.hold.detail)
      return record;
    // A rule of the default branch holds it, such as a required review or
    // signed commits: nothing is sent, and the batch says so once.
    if (pull.readiness === "blocked") {
      const held = hold(record, {
        at: this.options.now(),
        head: open.head,
        reason: "rules",
        checks: [],
      });
      if (held.fresh) {
        this.save(repo.id, held.record);
        this.options.note(BATCH_WORDS.blocked(repo.name, this.label(repo, open), forge.place));
      }
      return held.record;
    }
    // The host lets it through again: a hold of its rules ends by itself.
    if (open.hold?.reason === "rules") record = this.save(repo.id, release(record));
    record = this.merging(repo, record);
    const after =
      pull.readiness === "clean" ? await this.merges.merge(repo, record, forge, change) : record;
    return this.unmerged(repo, after, pull.readiness);
  }

  /** Its checks passed at its version with nothing holding it: from now it is merging. */
  private merging(repo: RepoView, record: BatchRecord): BatchRecord {
    const open = record.open;
    if (!open || open.hold || open.merging?.head === open.head) return record;
    return this.save(repo.id, {
      ...record,
      open: { ...open, merging: { head: open.head, since: this.options.now() } },
    });
  }

  /** Its checks run again at its version: it is no longer merging. */
  private notMerging(repo: RepoView, record: BatchRecord): BatchRecord {
    if (!record.open?.merging) return record;
    const { merging: _merging, ...open } = record.open;
    return this.save(repo.id, { ...record, open });
  }

  /**
   * A batch whose checks passed a while ago and that has not merged at this version, whatever
   * kept it (#1941): its owner hears it once (`BatchesOptions.unmerged`). Called on each pass.
   */
  private unmerged(repo: RepoView, record: BatchRecord, readiness: ForgeReadiness): BatchRecord {
    const open = record.open;
    const wait = unmergedWait(open, this.options.now());
    if (open && wait) this.options.unmerged?.({ repo, open, readiness, ...wait });
    return record;
  }

  /**
   * The open batch's version read with no check started and nothing counting that as no
   * checks. A batch saved before its push time was kept takes this reading's time, so it
   * waits its minute too; two hours after the push, the owner hears it (`noneStarted`).
   */
  private noneStarted(repo: RepoView, record: BatchRecord): BatchRecord {
    const open = record.open as OpenBatch;
    const now = this.options.now();
    if (open.pushed === undefined)
      return this.save(repo.id, { ...record, open: { ...open, pushed: now } });
    const waitedMs = now - open.pushed;
    if (waitedMs >= BATCH_NO_CHECKS_WAKE_MS) this.options.noneStarted?.({ repo, open, waitedMs });
    return record;
  }

  /**
   * Combine onto the freshly fetched default branch and push the batch
   * branch: a new batch from the line, or the open batch again, alone,
   * with its approved fixes (`carried`'s `fixes`), or with the line behind it.
   * A declared fix that did not join stays declared, so it joins once approved
   * or once the batch holds again.
   */
  private async recombine(
    repo: RepoView,
    record: BatchRecord,
    join: "none" | "fixes" | "line" | "retry",
    {
      pushed,
      holdBack = [],
    }: {
      /** The batch branch's version as the host holds it now, where that is not the recorded one. */
      pushed?: string | undefined;
      /** Changes this combine leaves waiting in line, where the saved record names them throughout. */
      holdBack?: readonly BatchChange[];
    } = {},
  ): Promise<BatchRecord> {
    const forge = this.options.forgeFor(repo);
    if (record.open && !this.atBatchAddress(repo, record.open)) return record;
    const current = this.withCurrentApprovals(repo, record);
    if (current !== record) record = this.save(repo.id, current);
    // Only a combine that takes changes from the line waits on what they sit on.
    if ((!record.open || join === "line") && this.unnamedBases.asks(repo, record, "combine"))
      record = await this.unnamedBases.mark(repo, record, "combine");
    const wasHeld = Boolean(record.open?.hold);
    const everHeld = Boolean(
      record.open && (record.open.hold !== undefined || record.open.holds !== undefined),
    );
    // Stop rule (INF-5323): a held batch with an unapproved member pushes nothing even on retry;
    // an automatic pass also stops on a combine refusal (member or joined fix) so it does not spin.
    if (
      wasHeld &&
      (hasMemberRefusal(record, "approval") ||
        (join !== "retry" && (hasMemberRefusal(record, "combine") || hasJoinedFixRefusal(record))))
    )
      return record;
    // A batch that held never combines again without the fix that joined it while that fix's
    // next version is not yet in line, as while it is still in its own branch check: its held
    // changes would only fail again. Try again is the repair's own call.
    if (join !== "retry" && fixLeft(record) !== undefined) return record;
    const at = turnOnce("combine-began", () => this.options.now());
    const late = !record.open || join === "line" ? joinedSince(record, at) : [];
    const heldBack = versionIn([...holdBack, ...late]);
    // Held back before the line is ordered: a change built on one of them waits with it.
    // A change waits for its base while that task is live; once it closed, merged or not, the combine decides.
    const changes = carried(
      { ...record, line: record.line.filter((change) => !heldBack(change)) },
      join === "retry" ? "fixes" : join,
      (taskId) => !this.options.live(taskId),
    );
    if (changes.length === 0)
      return record.open ? this.merges.abandon(repo, record, forge) : record;
    const held = heldVersions(record);
    const fixTasks = new Set(
      changes
        .filter((change) => declarationsOf(record, change).length > 0)
        .map((change) => change.taskId),
    );
    const retry = join === "retry" ? record.open : undefined;
    const retryHead = retry
      ? ((await this.batchBranch.moved(forge, retry)) ?? retry.head)
      : undefined;
    const input = await batchCombineInput(this.options, repo, record);
    // A new batch takes the waiting line as the tip already combined it.
    const fromTip =
      this.options.practice &&
      join === "none" &&
      !record.open &&
      !fixTasks.size &&
      !holdBack.length;
    const result = fromTip
      ? await this.practice.form(repo, input, changes, at)
      : await (this.options.combine ?? combineChanges)({
          ...input,
          changes,
          ...(fixTasks.size ? { fixTasks } : {}),
          at,
          ...(retry && retryHead ? { excludeHeads: [retry.head, retryHead, ...held] } : {}),
        });
    if (!result) return record;
    // Stop rule (INF-5323): a combine of a held batch that cannot carry a held member,
    // or a combine of a batch that is or was held that cannot carry a declared fix, pushes nothing,
    // holds the batch at its version, records the refusal and wakes once.
    if ((wasHeld || (everHeld && fixTasks.size > 0)) && record.open) {
      const stopped = recordHeldRefusals(
        this.heldAnswers,
        repo,
        record.open,
        result,
        fixTasks,
        at,
        wasHeld,
      );
      if (stopped) return stopped;
    }
    const branch =
      record.open?.branch ??
      (
        this.options.branchName ?? (() => `${BATCH_BRANCH_PREFIX}${randomBytes(4).toString("hex")}`)
      )();
    // A push whose record was lost moved the branch: every combine, the automatic ones
    // and Try again or a send-back alike, goes over what the host holds.
    const expected = !result.members.length
      ? null
      : (pushed ??
        retryHead ??
        (record.open
          ? ((await this.batchBranch.moved(forge, record.open)) ?? record.open.head)
          : null));
    // The project may have moved during any read above: nothing goes to a former address.
    if (!(await stackReady(this.options, repo, result.members)) || !this.stillAt(repo))
      return this.record(repo.id);
    // The base this combine verified for a declared fix is kept before the push, which may
    // never come back: it joins the saved record alone, whose hold and version stay as they were.
    const { pushing: _earlier, ...based } = withBases(this.record(repo.id), result);
    const pushing = result.members.length
      ? pushingOf(result, {
          branch,
          origin: repo.origin ?? null,
          expected,
          at,
          ...(record.open ? { again: true } : {}),
        })
      : undefined;
    const basedRecord = this.save(repo.id, { ...based, ...(pushing ? { pushing } : {}) });
    if (pushing) await sendPush(this.pushes, repo, forge, pushing, 2);
    // Moved while the push ran: its result belongs to the former address, not the project now.
    if (!this.stillAt(repo)) return record;
    // A declared fix stays declared once it joins, until a batch merges with it or its task
    // closes. Its base is the one kept above, where the batch still said which fix it awaited.
    const withVerified = basedRecord.repairSet
      ? { ...record, repairSet: basedRecord.repairSet }
      : record;
    return this.pushedBatch(repo, withVerified, result, { branch, at }, forge, heldBack);
  }

  /** The record and its owners once a combine is on its branch: the batch opens or goes on, and each change left out hears why. */
  private async pushedBatch(
    repo: RepoView,
    record: BatchRecord,
    result: Combined,
    { branch, at }: Pick<BatchPushing, "branch" | "at">,
    forge: Forge,
    /** Whether the combine left a change waiting on purpose (`recombine`'s `holdBack`). */
    heldBack: (change: BatchChange) => boolean = () => false,
  ): Promise<BatchRecord> {
    let next = this.save(
      repo.id,
      combined(release(record), result, {
        branch,
        at,
        pushed: this.options.now(),
        origin: repo.origin,
      }),
    );
    for (const left of result.leftOut) {
      if (left.stackMain) {
        this.practice.tellStackMain(repo, left.change, left.reason, left.stackMain);
        continue;
      }
      // A clash while a batch stays open is answered now: its crewmate rebuilds on that batch.
      if (left.clash && next.open && this.options.rebuild) {
        this.rebuilds.tellRebuild(repo.id, left.change, left.reason);
        continue;
      }
      this.options.taskNote(
        left.change.taskId,
        (left.ahead ? BATCH_WORDS.leftOutAhead : BATCH_WORDS.leftOut)(left.reason),
      );
    }
    next = this.record(repo.id);
    // A new batch formed without a change held behind a task out of the line: its task's
    // record says so once for each such batch, naming that task. A change held back would have
    // stayed out whatever it is built on, so it hears nothing here.
    if (!record.open && next.open)
      for (const change of next.line.filter((entry) => !heldBack(entry))) {
        const place = this.standing(repo.id, change.taskId, change.head);
        if (place?.state === "waiting" && place.behind)
          this.options.taskNote(
            change.taskId,
            BATCH_WORDS.formedWithout(behindNoteWords(place.behind)),
          );
      }
    if (result.leftOut.length)
      this.options.settle(result.leftOut.map((left) => left.change.taskId));
    if (!next.open) {
      // Nothing combined: an open batch has nothing left to carry.
      if (record.open)
        next = await this.merges.abandon(
          repo,
          { ...next, open: { ...record.open, members: [] } },
          forge,
        );
      return next;
    }
    return this.follow(repo, next);
  }

  /** Read a project's allowed merges where it lives and keep them, for the choice in Settings. */
  async readWays(repoId: string): Promise<MergeWays | undefined> {
    const repo = this.options.repos.get(repoId);
    const forge = repo ? this.options.forgeFor(repo) : undefined;
    if (!forge?.mergeWays) return undefined;
    const ways = await forge.mergeWays();
    await this.write(repoId, "write", undefined, (record) =>
      JSON.stringify(record.ways) === JSON.stringify(ways) ? record : { ...record, ways },
    );
    return ways;
  }

  /**
   * Refuses the choice of batched pull requests for a project that allows
   * only squash merges, with its reason: a batch keeps one commit for each
   * change. A project whose merges cannot be read is not refused here.
   */
  async refuseSquashOnly(repoId: string): Promise<void> {
    const ways = await this.readWays(repoId).catch(() => undefined);
    if (ways && !keepsCommits(ways)) throw new Error(SQUASH_ONLY_WORDS);
  }

  /** A fresh hold of failed checks: its one change's own crewmate, or the first mate once. */
  private heldNow(repo: RepoView, record: BatchRecord): void {
    const open = record.open as OpenBatch;
    this.options.note(BATCH_WORDS.held(repo.name, this.label(repo, open), open.hold));
    if (open.members.length === 1) this.options.settle([(open.members[0] as BatchMember).taskId]);
    else
      this.options.held({
        repo,
        batch: open,
        sentBack: (record.sentBack ?? []).filter((entry) =>
          open.members.some((member) => member.taskId === entry.taskId),
        ),
      });
  }

  private label(repo: RepoView, open: OpenBatch): string {
    const forge = this.options.forgeFor(repo);
    return open.number === undefined
      ? "a batch"
      : forge.label({ number: open.number, branch: open.branch, headSha: open.head, url: null });
  }

  private save(repoId: string, record: BatchRecord): BatchRecord {
    // Every write passes here, so whichever step moves the open batch's branch or ends the
    // batch, the version it moved from stays named.
    const kept = withBatchVersions(this.record(repoId), record, this.options.now());
    // A batch that ended takes its checks reading with it.
    if (!kept.open && this.readings.delete(repoId)) this.options.checksRead?.(repoId);
    this.options.repos.recordBatch(repoId, kept);
    this.turns.changed(repoId);
    if (kept.open) this.controls.opened(repoId, kept);
    return kept;
  }
}
