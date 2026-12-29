import { setImmediate as nextTurn } from "node:timers/promises";
import {
  BATCH_BRANCH_PREFIX,
  type BatchChange,
  type BatchesView,
  type BatchHoldRow,
  type BatchSendBack,
  type OpenBatch,
  repairNow,
} from "@shared/batches";
import { currentCheckStatus } from "@shared/checkSnapshot";
import { type Said, saidPart } from "@shared/i18n/said";
import type { RepoView } from "@shared/repos";
import { Batches, type BatchesOptions } from "../batches/batches";
import { headHere } from "../batches/combine";
import { unread } from "../batches/stackReplay";
import { StalledBatches } from "../batches/stalled";
import type { WorkflowRun } from "../forge";
import { currentRequest } from "../session/requestLimit";
import { answerAsks } from "../storage/decisionStore";
import type { InboxStore } from "../storage/inboxStore";
import type { MergeAuthorization, TaskRecord } from "../storage/taskRecords";
import { TaskGraph } from "../tasks/taskGraph";
import { TaskService } from "../tasks/taskService";
import { unnamedBase } from "./baseFollow";
import { approvalReview, batchTakes } from "./batchMembership";
import type { ChangePresentations } from "./changePresentations";
import { BATCH_SENT_BACK_WORDS, type RunBatchFacts } from "./deliveryWakes";
import type { FirstmateAgent } from "./firstmateAgent";
import type { KeptApproval } from "./keptApproval";
import {
  candidateHead,
  coveredNextStep,
  outstandingGuidance,
  recordSentBack,
  standInFront,
  standingApprovals,
  standingAuthorization,
} from "./mergeAuthorization";
import { approvalOwner, askedHead, NEW_MERGE_OFFER, offerHead } from "./mergeIssuerWords";
import type { PullComments } from "./pullComments";
import { approvedWhere, stackReplayFor } from "./stackApproval";
import { TICK_PERIOD_MS, type Ticker } from "./ticker";

/** Keep one batch's closes from running back to back in the same event-loop turn. */
export async function settleBatchMembers(
  taskIds: readonly string[],
  settle: (taskId: string) => Promise<unknown>,
): Promise<void> {
  let first = true;
  for (const taskId of taskIds) {
    if (!first) await nextTurn();
    first = false;
    try {
      await settle(taskId);
    } catch (caught) {
      console.warn("[batches] settling a batch member:", caught);
    }
  }
}

/**
 * Batches of your own (docs/forge.md, "Batches of your own"), wired to the
 * owners its callbacks reach: only approved work is carried, each task's
 * kept merge reads its place, a change sent back keeps its approval as the
 * only change of a failed batch does and its crewmate is told why, with its
 * earlier send-backs, and a held batch of several reaches the first mate
 * once, with its changes' earlier send-backs. The first pass after a start reconciles every open batch from the host.
 */
export function createOwnBatches(owners: {
  repos: BatchesOptions["repos"];
  forgeFor: BatchesOptions["forgeFor"];
  ticker: Pick<Ticker, "now" | "register">;
  tasks: TaskService;
  presentations: Pick<ChangePresentations, "batchRegion" | "batchSubject" | "confirmedOnBranch">;
  inbox: Pick<InboxStore, "enqueue" | "enqueueWake">;
  /** Owners built after this one, read when a callback runs. */
  late: () => {
    /** Comments on the batch's pull request, handed to the changes they are about. */
    comments?: Pick<PullComments, "readBatch">;
    settling: {
      /** Runs a task's kept merge again, so it reads its change's place now. */
      kept: { runMergeAuthorization: (taskId: string) => Promise<unknown> };
      approvals: Pick<KeptApproval, "endAuthorization">;
    };
  };
  mergeDecision?: import("./mergeDirections").MergeDirections["current"];
  mergeOutdated?: import("./mergeDirections").MergeDirections["outdated"];
  approvalsRead?: import("./mergeDirections").MergeDirections["approvalsRead"];
  firstmate: () => Pick<FirstmateAgent, "notifyOp"> | undefined;
  /** A line for the Activity feed, as a fact so it follows the language. */
  note: (fact: Said) => void;
  /** The open batch's checks reading changed (`Batches.checksReading`). */
  checksRead?: (repoId: string) => void;
  /** The combine, the push and the read of merged commits; git's own where left out. */
  git?: Pick<
    BatchesOptions,
    "combine" | "push" | "landed" | "branchName" | "leftovers" | "unnamedBase"
  >;
  /**
   * What the stuck rule reads (`batchHoldState`): `batches.list`'s answer
   * and the board's rows, or null before the board is read. Absent, no
   * stuck batch is told.
   */
  stalled?: {
    view: (batches: Batches) => BatchesView;
    rows: () => readonly BatchHoldRow[] | null;
  };
}): Batches {
  const { tasks, forgeFor } = owners;
  const reviewOf = (record: TaskRecord, entry: MergeAuthorization) =>
    approvalReview(tasks, record, entry);
  // The standing approval, or one queued behind it, that covers this version of the task's own branch.
  const approval = (taskId: string, head: string) => {
    const record = tasks.get(taskId);
    const top = standingAuthorization(record?.delivery);
    if (!record || TaskService.isClosed(record) || !top) return undefined;
    return [top, ...(top.queued ?? [])].find(
      (entry) => batchTakes(tasks, record, entry) && candidateHead(entry) === head,
    );
  };
  const named = (repo: RepoView | undefined, entry: BatchSendBack) => {
    const change =
      repo && entry.number !== undefined
        ? forgeFor(repo).label({ number: entry.number, branch: "", headSha: "", url: null })
        : undefined;
    return {
      head: entry.head,
      reason: entry.reason,
      ...(change ? { change } : {}),
      failed: entry.failed,
      ...(entry.notRun ? { notRun: entry.notRun } : {}),
    };
  };
  // The approvals whose run was started to ask their question again, by approval and the answer row or version asked about.
  const rechecking = new Set<string>();
  // The kept merge's run asks again at this version and keeps or ends the approval. The change keeps
  // its place meanwhile: in line, or in an open batch, which waits for it.
  const recheck = (record: TaskRecord, asked: string) => {
    if (!rechecking.has(asked)) {
      rechecking.add(asked);
      void owners
        .late()
        .settling.kept.runMergeAuthorization(record.id)
        .catch((caught: unknown) => {
          console.warn("[batches] a kept merge approval could not run:", caught);
        });
    }
    return "checking" as const;
  };
  const covers = (record: TaskRecord | undefined, kept: MergeAuthorization, head: string) => {
    if (!askedHead(kept)) return true;
    const pinned = offerHead(kept);
    if (!record || (pinned && pinned !== head)) return false;
    const reading = owners.mergeDecision?.(record, kept.review?.id, head);
    if (reading === "checking") return reading;
    if (kept.issuer !== "direction") {
      if (!reading || !answerAsks(reading)) return true;
      // An update that changed the question holds it on what its answer never weighed.
      return owners.mergeOutdated?.(record, kept.review?.id, head)
        ? recheck(record, `${kept.id}:${head}`)
        : false;
    }
    if (!kept.direction || kept.direction.head !== head) return false;
    if (kept.direction.row === reading?.row) return true;
    // The answer no longer matches, as when the directions changed.
    return recheck(record, `${kept.id}:${kept.direction.row}`);
  };
  /**
   * Every version the task under a change pushed: the change may have been built on any of them.
   * That task is the one the change's record names or, where it names none, the one its branch
   * was found to sit on (`unnamedBase`).
   */
  const parentVersions = (change: BatchChange): string[] => {
    const builtOn = tasks.graph.startedOn(tasks.get(change.taskId));
    const under = builtOn?.task.id ?? change.after;
    const pushed = (under && tasks.changeFor(under)?.versions) || [];
    return [
      ...new Set([...(builtOn ? [builtOn.head] : []), ...pushed.map((version) => version.head)]),
    ];
  };
  // A pass tells of the batch it read as it began; a repair filed since waits beside the record.
  const repairIdOf = (repo: RepoView, open: OpenBatch): string | undefined =>
    repairNow(open, owners.repos.get(repo.id)?.batchAsks);
  const repairOf = (repo: RepoView, open: OpenBatch): TaskRecord | undefined => {
    const id = repairIdOf(repo, open);
    return id ? tasks.get(id) : undefined;
  };
  const batches = new Batches({
    repos: owners.repos,
    forgeFor,
    now: owners.ticker.now,
    request: currentRequest,
    // A pass asks the merge question for every approved change, and each answer reads the
    // project, whose row holds the whole batch, and its standing directions: one projection
    // reads each once for the pass.
    readApprovals: (read) => tasks.readProjection(read),
    ...(owners.approvalsRead ? { approvalsRead: owners.approvalsRead } : {}),
    approved: (taskId, head, repo) => {
      const kept = approval(taskId, head);
      const record = tasks.get(taskId);
      if (!kept) return false;
      const place = approvedWhere(kept, repo);
      return place === true ? covers(record, kept, head) : place;
    },
    repairedTo: (taskId, head) => {
      const record = tasks.get(taskId);
      const top = standingAuthorization(record?.delivery);
      if (!record || TaskService.isClosed(record) || !top) return undefined;
      const carried = [top, ...(top.queued ?? [])].find(
        (entry) =>
          batchTakes(tasks, record, entry) && entry.lineage.some((step) => step.fromHead === head),
      );
      return carried ? candidateHead(carried) : undefined;
    },
    // The captain's words hold the task's kept merge, which its standing approval keeps
    // whichever of its approvals covers this version (FI3-662).
    guidanceHolds: (taskId, head) => {
      const top = standingAuthorization(tasks.get(taskId)?.delivery);
      return (
        top !== undefined &&
        approval(taskId, head) !== undefined &&
        outstandingGuidance(top) !== undefined
      );
    },
    name: (taskId) => tasks.get(taskId)?.key || undefined,
    mergeWait: (taskId) => standingAuthorization(tasks.get(taskId)?.delivery)?.waiting?.on,
    stackReplay: (repo, child, parent) => {
      const current = owners.repos.get(repo.id);
      if (!current) return undefined;
      return stackReplayFor(tasks, current, child, parent);
    },
    rebuildApproval: (change, repo) => {
      const record = tasks.get(change.taskId);
      if (
        !record ||
        TaskService.isClosed(record) ||
        record.branch !== change.branch ||
        change.fork !== undefined
      )
        return undefined;
      const exact = standingApprovals(record.delivery).find(
        (entry) =>
          entry.target.branch === change.branch &&
          entry.target.prNumber === change.number &&
          approvedWhere(entry, repo) === true &&
          candidateHead(entry) === change.head &&
          reviewOf(record, entry)?.batch !== true &&
          (!change.approval || entry.id === change.approval),
      );
      if (
        !exact ||
        covers(record, exact, change.head) !== true ||
        exact.undecided ||
        (exact.guidance && exact.guidance.latest > exact.guidance.declared)
      )
        return undefined;
      return { id: exact.id, generation: exact.generation };
    },
    comments: async (input) => owners.late().comments?.readBatch(input),
    live: (taskId) => {
      const record = tasks.get(taskId);
      return record !== undefined && !TaskService.isClosed(record);
    },
    branchTask: (repo, branch) =>
      tasks.listLive().find((record) => record.repoId === repo.id && record.branch === branch)?.id,
    merged: (taskId) => {
      const record = tasks.get(taskId);
      return record ? TaskGraph.mergedAt(record) : undefined;
    },
    unnamedBase: async (change, repo) => {
      const record = tasks.get(change.taskId);
      if (!record) return undefined;
      const { path: repoDir, origin } = repo;
      const { branch, head } = change;
      if (!(await headHere({ repoDir, branch, head, ...(origin ? { remote: origin } : {}) })))
        return null;
      // The version is here by now, so git failing in this folder is no dropped connection: the
      // same failure would come back each pass and end every batch.
      return unnamedBase(tasks, record, repoDir, head, owners.repos).catch(unread);
    },
    unmergedBase: (change) => {
      const recorded = tasks.graph.unmergedBuiltOn(tasks.get(change.taskId));
      const base = recorded?.task ?? (change.after ? tasks.get(change.after) : undefined);
      if (!base || !TaskService.isClosed(base) || TaskGraph.mergedAt(base)) return undefined;
      // The change may have been brought onto a newer version its base's approval covered, and one
      // whose record names no base (`unnamedBase`) may hold any version that task pushed.
      const approval = base.delivery?.mergeAuthorization;
      const versions = recorded
        ? [recorded.head]
        : (tasks.changeFor(base.id)?.versions ?? []).map((version) => version.head);
      return [...new Set([...versions, ...(approval ? [TaskGraph.newestApproved(approval)] : [])])];
    },
    mergedBase: (change) => {
      const builtOn = tasks.graph.startedOn(tasks.get(change.taskId));
      const merged = builtOn ? TaskGraph.mergedAt(builtOn.task) : undefined;
      if (!builtOn || !merged) return undefined;
      const versions = parentVersions(change).filter((head) => head !== merged);
      const landed = builtOn.task.delivery?.mergeAuthorization?.receipt?.sha;
      const subject = owners.presentations.batchSubject(builtOn.task.id, builtOn.branch, merged);
      return { versions, landed, ...(subject ? { subject } : {}) };
    },
    parentVersions,
    story: async (member, forge) => {
      const { story, region } = await owners.presentations.batchRegion(
        member.taskId,
        member.branch,
        member.head,
        forge,
        // An outside pull request's story is kept by its number, its branch being its author's.
        member.fork !== undefined ? member.number : undefined,
      );
      return { region, projectText: story.projectText ?? "" };
    },
    settle: (taskIds) => {
      void settleBatchMembers(taskIds, (taskId) =>
        owners.late().settling.kept.runMergeAuthorization(taskId),
      );
    },
    sentBack: (change, sent, earlier) => {
      // The approval is kept, as a failed batch of one keeps it (INF-5097,
      // the captain's answer Keep): the repair is declared from this version.
      const kept = approval(change.taskId, change.head);
      if (kept) standInFront(tasks, change.taskId, (item) => item.id === kept.id);
      // Until its crewmate answers it, the kept merge does not rest (INF-12070).
      recordSentBack(tasks, change.taskId, change.head, sent.at);
      const front = kept ? standingAuthorization(tasks.get(change.taskId)?.delivery) : undefined;
      // The approval moved past the version sent back before the send-back came.
      const past = kept
        ? undefined
        : standingApprovals(tasks.get(change.taskId)?.delivery).find(
            (entry) => entry.sentBack?.head === change.head && entry.sentBack.at === sent.at,
          );
      const repoId = tasks.get(change.taskId)?.repoId;
      const repo = repoId ? owners.repos.get(repoId) : undefined;
      owners.inbox.enqueue(change.taskId, {
        facts: {
          kind: "batch-sent-back",
          ...named(repo, sent),
          ...(change.fork !== undefined ? { outside: true as const } : {}),
          ...(offerHead(front ?? past) ? { exactOffer: true as const } : {}),
          earlier: earlier.map((entry) => named(repo, entry)),
          ...(front && change.fork === undefined
            ? {
                approval: `${approvalOwner(front.issuer, true)} merge approval is kept and covers ${candidateHead(front)}. ${coveredNextStep(front, "batch")}`,
              }
            : past && change.fork === undefined
              ? {
                  approval: offerHead(past)
                    ? NEW_MERGE_OFFER
                    : BATCH_SENT_BACK_WORDS.past(candidateHead(past), past.issuer),
                  past: true as const,
                }
              : {}),
        },
      });
    },
    practice: true,
    checksRunning: (taskId, head) => {
      const delivery = tasks.get(taskId)?.delivery;
      return delivery?.headSha === head && currentCheckStatus(delivery) === "pending";
    },
    rebuild: ({ change, reason, told, open, carries, merged, cancelled, early }) => {
      // The approval stays kept when the instruction is issued, replaced or cancelled.
      const kept = approval(change.taskId, change.head);
      const front = kept ? standingAuthorization(tasks.get(change.taskId)?.delivery) : undefined;
      // No approval covers the version any more: its line and merge card say what follows,
      // except once the batch it waited on merged, when nothing else would tell it (INF-6854).
      if (!front && !merged) return;
      const repoId = tasks.get(change.taskId)?.repoId;
      const repo = repoId ? owners.repos.get(repoId) : undefined;
      // A practice version is no batch's: it names no pull request.
      const batch = told.practice ? undefined : open;
      const label =
        repo && batch?.number !== undefined
          ? forgeFor(repo).label({
              number: batch.number,
              branch: batch.branch,
              headSha: batch.head,
              url: null,
            })
          : undefined;
      owners.inbox.enqueue(change.taskId, {
        facts: {
          kind: "batch-rebuild",
          ...(cancelled ? { cancelled: true as const } : {}),
          head: change.head,
          reason,
          ...(label ? { change: label } : {}),
          ...(batch?.url ? { url: batch.url } : {}),
          ...(told.practice ? { waiting: told.members.length ? "line" : "main" } : {}),
          ...(early ? { early: true as const } : {}),
          branch: told.branch,
          on: told.on,
          members: told.members.map((member) => ({
            task: tasks.get(member.taskId)?.key || member.taskId,
            title: carries.find((entry) => entry.taskId === member.taskId)?.title ?? "",
          })),
          ...(offerHead(front) ? { exactOffer: true as const } : {}),
          ...(front ? {} : { unapproved: true as const }),
          approval: offerHead(front)
            ? NEW_MERGE_OFFER
            : front
              ? // i18n-exempt: served to a crewmate, never shown to a person (docs/i18n.md, "What stays English")
                `${approvalOwner(front.issuer, true)} merge approval is kept and covers ${candidateHead(front)}: impact none keeps it, with no new card.`
              : // i18n-exempt: served to a crewmate, never shown to a person (docs/i18n.md, "What stays English")
                "No merge approval of the captain's covers this version any more: once the new version's own checks pass, show a new merge card.",
        },
      });
    },
    addressMoved: (change, reason) => {
      // The approval belongs to the project's former address: it ends, and
      // the crewmate asks for fresh approval at the new one.
      const kept = approval(change.taskId, change.head);
      if (kept) {
        standInFront(tasks, change.taskId, (item) => item.id === kept.id);
        owners
          .late()
          .settling.approvals.endAuthorization(
            change.taskId,
            "invalidated",
            saidPart("recordNoteMergeWhySentBack", { reason }),
            { feed: true },
          );
      }
      owners.inbox.enqueue(change.taskId, {
        facts: { kind: "batch-sent-back", head: change.head, reason },
      });
    },
    leftLine: ({ taskId, head, place }) => {
      const record = tasks.get(taskId);
      // A newer approval, or one held for the captain's guidance, still stands: nothing ended.
      if (!record || TaskService.isClosed(record) || standingAuthorization(record.delivery)) return;
      // A new merge card or click supersedes an approval, and a merge spends one: neither ended it.
      const ended = record.delivery?.mergeAuthorization;
      if (ended?.status !== "revoked" && ended?.status !== "invalidated") return;
      const facts = {
        kind: "approval-left-line" as const,
        task: { id: taskId, key: record.key, title: record.title },
        head,
        place,
        // i18n-exempt: served to the crew inside a wake, never shown to a person
        why: ended.reason ?? "it no longer stands",
        ...(ended.issuer !== "captain" ? { app: true as const } : {}),
        ended: `${ended.id}:${ended.generation}`,
        ...(reviewOf(record, ended) ? { outside: true as const } : {}),
      };
      // Once per ended approval and lane: a later pass that withdraws it again tells no one.
      const once = `approval-left-line:${facts.ended}`;
      owners.inbox.enqueueWake(
        taskId,
        { facts: { ...facts, lane: "crewmate" }, once: `${once}:crewmate` },
        "agent",
        taskId,
      );
      owners
        .firstmate()
        ?.notifyOp(
          { facts: { ...facts, lane: "firstmate" }, once: `${once}:firstmate` },
          "agent",
          taskId,
        );
    },
    clashMerged: ({ taskId, head, ahead }) => {
      const record = tasks.get(taskId);
      // A standing approval runs the change's kept merge, which reads its place and says what follows.
      if (!record || TaskService.isClosed(record) || standingAuthorization(record.delivery)) return;
      const before = tasks.get(ahead);
      // The approval that put it in line, ended now, says whose branch the change is.
      const last = record.delivery?.mergeAuthorization;
      owners.inbox.enqueue(taskId, {
        facts: {
          kind: "batch-clash-merged",
          head,
          ahead: { task: before?.key || ahead, title: before?.title ?? "" },
          ...(last && reviewOf(record, last) ? { outside: true as const } : {}),
        },
      });
    },
    trialFailed: ({ repo, open, trial }) => {
      const label =
        open.number === undefined
          ? undefined
          : forgeFor(repo).label({
              number: open.number,
              branch: open.branch,
              headSha: trial.head,
              url: null,
            });
      const facts = {
        kind: "batch-trial-failed" as const,
        head: trial.version,
        held: open.head,
        trial: trial.head,
        ...(label ? { change: label } : {}),
        ...(open.url ? { url: open.url } : {}),
        checks: trial.failed ?? [],
      };
      owners.inbox.enqueue(trial.task, { facts });
      // The batch's repair, where another task, hears it too: it answers the hold.
      const repair = repairOf(repo, open);
      if (repair && repair.id !== trial.task && !TaskService.isClosed(repair))
        owners.inbox.enqueue(repair.id, {
          facts: { ...facts, fix: tasks.get(trial.task)?.key || trial.task },
        });
    },
    confirmedFix: (repo, taskId) => {
      const record = tasks.get(taskId);
      if (!record?.branch || record.repoId !== repo.id || TaskService.isClosed(record))
        return undefined;
      return owners.presentations.confirmedOnBranch(taskId, record.branch);
    },
    trialNotStarted: ({ repo, open, taskId, head, reason, retry }) => {
      const label =
        open.number === undefined
          ? undefined
          : forgeFor(repo).label({
              number: open.number,
              branch: open.branch,
              headSha: open.head,
              url: null,
            });
      const facts = {
        kind: "batch-trial-not-started" as const,
        head,
        held: open.head,
        reason,
        ...(retry ? { retry } : {}),
        ...(label ? { change: label } : {}),
        ...(open.url ? { url: open.url } : {}),
      };
      const target = tasks.get(taskId);
      if (target && !TaskService.isClosed(target)) owners.inbox.enqueue(taskId, { facts });
      // The batch's repair, where another task, hears it too: it answers the hold.
      const repair = repairOf(repo, open);
      if (repair && repair.id !== taskId && !TaskService.isClosed(repair))
        owners.inbox.enqueue(repair.id, {
          facts: { ...facts, fix: target?.key || taskId },
        });
    },
    repairRefused: ({ repo, open, kind, taskId, head, reason, cause, base, trial, repairOnly }) => {
      const label =
        open.number === undefined
          ? undefined
          : forgeFor(repo).label({
              number: open.number,
              branch: open.branch,
              headSha: open.head,
              url: null,
            });
      const facts = {
        kind: "batch-repair-refused" as const,
        role: kind,
        head,
        held: open.head,
        ...(base ? { base } : {}),
        reason,
        ...(cause ? { cause } : {}),
        ...(label ? { change: label } : {}),
        ...(open.url ? { url: open.url } : {}),
        ...(trial ? { trial } : {}),
      };
      const target = tasks.get(taskId);
      if (!repairOnly && target && !TaskService.isClosed(target))
        owners.inbox.enqueue(taskId, { facts });
      const repair = repairOf(repo, open);
      if (repair && repair.id !== taskId && !TaskService.isClosed(repair))
        owners.inbox.enqueue(repair.id, {
          facts: { ...facts, other: target?.key || taskId },
        });
    },
    // A batch version GitHub, or any host, never started a check for reaches the first
    // mate once (docs/forge.md, "A project with no checks"); each pass past the two hours
    // tells it again and the inbox's once rule drops a repeat.
    noneStarted: ({ repo, open, waitedMs }) =>
      owners.firstmate()?.notifyOp(
        {
          facts: {
            kind: "batch-no-checks",
            project: { id: repo.id, name: repo.name },
            change:
              open.number === undefined
                ? // i18n-exempt: a wake's words served to the first mate, never shown to a person
                  "its pull request"
                : forgeFor(repo).label({
                    number: open.number,
                    branch: open.branch,
                    headSha: open.head,
                    url: null,
                  }),
            ...(open.url ? { url: open.url } : {}),
            head: open.head,
            waitedMs,
            members: open.members.map((member) => tasks.get(member.taskId)?.key ?? member.taskId),
          },
          once: `batch-no-checks:${repo.id}:${open.head}`,
        },
        "agent",
      ),
    // The first mate's start-now was answered before the batch formed, so one that started none
    // reaches it here.
    startFailed: ({ repo, reason, at }) =>
      owners.firstmate()?.notifyOp(
        {
          facts: {
            kind: "batch-start-failed",
            project: { id: repo.id, name: repo.name },
            // i18n-exempt: ends a host's or git's own words as a sentence of the wake
            reason: /[.!?]$/.test(reason) ? reason : `${reason}.`,
          },
          once: `batch-start-failed:${repo.id}:${at}`,
        },
        "agent",
      ),
    // A batch whose checks passed and that has not merged half an hour later reaches the first
    // mate once for its version (#1941; docs/forge.md, "A batch whose checks passed"); each pass
    // past the half hour tells it again and the inbox's once rule drops a repeat.
    unmerged: ({ repo, open, waitedMs, tries, said, readiness }) =>
      owners.firstmate()?.notifyOp(
        {
          facts: {
            kind: "batch-unmerged",
            project: { id: repo.id, name: repo.name },
            change:
              open.number === undefined
                ? // i18n-exempt: a wake's words served to the first mate, never shown to a person
                  "its pull request"
                : forgeFor(repo).label({
                    number: open.number,
                    branch: open.branch,
                    headSha: open.head,
                    url: null,
                  }),
            ...(open.url ? { url: open.url } : {}),
            place: forgeFor(repo).place ?? null,
            head: open.head,
            waitedMs,
            tries,
            ...(said ? { said } : {}),
            readiness,
            members: open.members.map((member) => tasks.get(member.taskId)?.key ?? member.taskId),
          },
          once: `batch-unmerged:${repo.id}:${open.head}`,
        },
        "agent",
      ),
    held: ({ repo, batch, sentBack }) => {
      const repair = repairIdOf(repo, batch);
      owners.firstmate()?.notifyOp(
        {
          facts: {
            kind: "batch-held",
            project: { id: repo.id, name: repo.name },
            change:
              batch.number === undefined
                ? "its pull request"
                : forgeFor(repo).label({
                    number: batch.number,
                    branch: batch.branch,
                    headSha: batch.head,
                    url: null,
                  }),
            ...(batch.url ? { url: batch.url } : {}),
            head: batch.head,
            checks: batch.hold?.checks ?? [],
            members: batch.members.map((member) => {
              const earlier = sentBack.filter((entry) => entry.taskId === member.taskId);
              return {
                task: tasks.get(member.taskId)?.key ?? member.taskId,
                title: member.title,
                ...(earlier.length ? { sentBack: earlier.map((entry) => named(repo, entry)) } : {}),
              };
            }),
            ...(repair ? { repair: tasks.get(repair)?.key ?? repair } : {}),
          },
        },
        "agent",
      );
    },
    note: owners.note,
    ...(owners.checksRead ? { checksRead: owners.checksRead } : {}),
    taskNote: (taskId, line) => tasks.note(taskId, line, { news: true }),
    ...owners.git,
  });
  owners.ticker.register("batches", TICK_PERIOD_MS, () => batches.sweep());
  if (owners.stalled) tellStalled(owners, owners.stalled, batches);
  return batches;
}

/**
 * A held batch the stuck rule reads stalled reaches the first mate once for
 * that version (docs/forge.md, "A held batch"), as the `batch-stalled` wake.
 * Each look tells every such batch again and the inbox's once rule drops a
 * repeat, so a look that ran before the first mate was built tells it later.
 */
function tellStalled(
  owners: Pick<
    Parameters<typeof createOwnBatches>[0],
    "ticker" | "repos" | "forgeFor" | "firstmate"
  >,
  sources: NonNullable<Parameters<typeof createOwnBatches>[0]["stalled"]>,
  batches: Batches,
): void {
  const stalled = new StalledBatches();
  owners.ticker.register("batches-stalled", TICK_PERIOD_MS, () => {
    for (const found of stalled.look(sources.view(batches), sources.rows)) {
      const repo = owners.repos.get(found.repoId);
      const open = batches.record(found.repoId).open;
      if (!repo || open?.head !== found.head) continue;
      owners.firstmate()?.notifyOp(
        {
          facts: {
            kind: "batch-stalled",
            project: { id: repo.id, name: repo.name },
            change:
              open.number === undefined
                ? // i18n-exempt: a wake's words served to the first mate, never shown to a person
                  "its pull request"
                : owners.forgeFor(repo).label({
                    number: open.number,
                    branch: open.branch,
                    headSha: open.head,
                    url: null,
                  }),
            ...(open.url ? { url: open.url } : {}),
            head: open.head,
            checks: found.checks,
            repair: {
              task: found.repair.key ?? found.repair.taskId,
              status: found.repair.status,
              activity: found.repair.activity,
            },
          },
          once: `batch-stalled:${repo.id}:${open.head}`,
        },
        "agent",
      );
    }
  });
}

/**
 * What the app knows when a task's watched run checks a batch of the
 * captain's approved changes (INF-4574 change 3): the project's open batch,
 * matched by the run's branch, and whether the run is at its version or an
 * earlier one the app replaced by combining it again. Nothing for a run on
 * any other branch, for a task that is one of the batch's changes - its own
 * wakes say what happened to it - or once no batch is open.
 */
export function runBatchFacts(
  owners: {
    tasks: Pick<TaskService, "get" | "byKey">;
    repos: Pick<BatchesOptions["repos"], "get">;
    batches: Pick<Batches, "record">;
    forgeFor: BatchesOptions["forgeFor"];
  },
  taskId: string,
  run: Pick<WorkflowRun, "branch" | "headSha">,
): RunBatchFacts | undefined {
  if (!run.branch?.startsWith(BATCH_BRANCH_PREFIX)) return undefined;
  const repoId = owners.tasks.get(taskId)?.repoId;
  const repo = repoId ? owners.repos.get(repoId) : undefined;
  const open = repo ? owners.batches.record(repo.id).open : undefined;
  if (!repo || !open || open.members.length === 0) return undefined;
  if (open.members.some((member) => member.taskId === taskId)) return undefined;
  return {
    change:
      open.number === undefined
        ? "its pull request"
        : owners.forgeFor(repo).label({
            number: open.number,
            branch: open.branch,
            headSha: open.head,
            url: null,
          }),
    ...(open.url ? { url: open.url } : {}),
    head: open.head,
    members: open.members.map((member) => ({
      task: owners.tasks.get(member.taskId)?.key || member.taskId,
      title: member.title,
    })),
    current: open.branch === run.branch && open.head === run.headSha,
  };
}
