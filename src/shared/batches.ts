import { z } from "zod";
import type { NamedCheck } from "./checkNames.ts";
import { formatTime, servedDateTime } from "./i18n/format.ts";
import * as m from "./i18n/messages.generated.ts";
import { type Said, said, saidSchema } from "./i18n/said.ts";

export {
  type BatchHoldFacts,
  type BatchHoldOpen,
  type BatchHoldRow,
  type BatchHoldState,
  batchHoldFactsOf,
  batchHoldState,
  batchRepairOf,
  crewHolds,
  type LeftOutFacts,
  type LeftOutNext,
  leftOutNext,
  waitsByItself,
} from "./batchNextStep.ts";

/**
 * Batches of your own (docs/forge.md, "Batches of your own"): one person's
 * approved changes of one project, combined at home into one pull request.
 * These are the shapes of the local record `Batches` keeps on the project's
 * row; nothing here is written where the project lives.
 */

/** Every batch branch the app pushes starts with this, so a person and a rule can name them. */
export const BATCH_BRANCH_PREFIX = "infinitary-batch/";

/** An approved change, as the line holds it: a pushed branch at the approved version. */
export const batchChangeSchema = z.object({
  taskId: z.string(),
  branch: z.string(),
  /** The approved version of the branch. */
  head: z.string(),
  /** The kept approval that put this version in line, not a later approval at the same head. */
  approval: z.string().optional(),
  /** The change's presentation title. */
  title: z.string(),
  /** Absent for a change whose commit carries its presentation title. */
  squashSubject: z.string().optional(),
  /** The commit body, distinct from the pull request description. */
  body: z.string(),
  /** When it was approved (epoch ms): the line's order. */
  at: z.number(),
  /**
   * When this version last joined the line (epoch ms), which can be long after `at`: a version
   * repaired under a kept approval joins only once its checks pass. Absent on entries saved
   * before it was kept, whose time is unknown.
   */
  admitted: z.number().optional(),
  /**
   * This version came back after the task's crewmate was told to rebuild an earlier one, so it
   * goes behind the changes already waiting (docs/forge.md, "A change rebuilt while it waits").
   * An older app ignores it and orders it by `at`.
   */
  rebuilt: z.literal(true).optional(),
  /** Its own pull request, where it has one; closed with a link once the batch merges. */
  number: z.number().int().positive().optional(),
  /**
   * The repository an outside pull request comes from (`owner/name`), whose
   * approved head the batch carries unchanged as a merge commit's second
   * parent, so the host reads that pull request merged once the batch merges
   * and its author keeps their own commits (docs/forge.md, "An outside pull
   * request in a batch"). `number` names it, and is never closed with a note.
   */
  fork: z.string().optional(),
  /**
   * The branch its own pull request targets, when that is not the default
   * branch: a change stacked on another. It joins a batch only once that
   * branch's work is already in, so a batch never carries unapproved work.
   */
  base: z.string().optional(),
  /**
   * The task whose approved version this change was built on, while that
   * task had not merged (docs/task-graph.md, "A part that starts at
   * approval"); `base` names its pushed branch. The change waits in line,
   * never left out, until that task's work is merged or ahead of it.
   */
  after: z.string().optional(),
  /** The exact candidate and its host-read boundary at admission; older entries cannot substitute a parent. */
  admission: z
    .object({
      approval: z.string(),
      base: z.string(),
      parent: z
        .object({
          child: z.string(),
          task: z.string(),
          branch: z.string(),
          permission: z.string(),
          head: z.string(),
          base: z.string(),
        })
        .optional(),
    })
    .optional(),
  /** Legacy read-only field mapped into `BatchRecord.repairSet.fixes` on load. */
  fix: z.literal(true).optional(),
  /**
   * The held batch version a fix was built on, once its approval or a combine
   * verified it: the fix is carried as its own difference from it from then
   * on, and is left out, never carried whole, when its branch no longer builds
   * on it.
   */
  heldBase: z.string().optional(),
  /**
   * The batch or practice version this change was built on (docs/forge.md,
   * "A change rebuilt on an open batch"): the one a pass offered it, or the
   * nearest its branch holds of those the record names, an older or ended
   * batch's included, as a combine read it (`readFrom`,
   * `src/core/batches/versionsUnder.ts`); and the changes, by task and
   * approved version, that version carries in commit order. It goes behind
   * the other changes among them, carried as its own difference from `head`,
   * never whole; once any of those is neither ahead of it at that version nor
   * merged at it, that difference still goes while it combines, and the
   * change is left out for its crewmate to rebuild when it clashes. This
   * change's own earlier version may be among them: it never waits for that
   * one, whose files in `head` go with it (`ownWork`,
   * `src/core/batches/ownEarlier.ts`).
   */
  onBatch: z
    .object({
      head: z.string(),
      members: z.array(z.object({ taskId: z.string(), head: z.string() })),
    })
    .optional(),
});
export type BatchChange = z.infer<typeof batchChangeSchema>;

/** One person a batch's commit credits, as git names them. */
export const creditPersonSchema = z.object({ name: z.string(), email: z.string() });
export type CreditPerson = z.infer<typeof creditPersonSchema>;

/**
 * Who wrote a change's own commits (docs/forge.md, "Credit on a batch's
 * commit"): the author of the oldest one, and everyone else who authored one
 * or was named in one's `Co-authored-by` lines, each once, in the order met.
 */
export const batchCreditSchema = z.object({
  author: creditPersonSchema,
  coAuthors: z.array(creditPersonSchema),
});
export type BatchCredit = z.infer<typeof batchCreditSchema>;

/**
 * A change in the open batch: its own commit on the batch branch, and the
 * credit that commit carries, absent on records saved before credit was kept
 * and for an outside pull request, whose own commits keep their names.
 */
export const batchMemberSchema = batchChangeSchema.extend({
  /** Current approved parent whose verified replay let this member keep its earlier boundary. */
  appliedParent: z.string().optional(),
  commit: z.string(),
  credit: batchCreditSchema.optional(),
  /**
   * The files its merge with the batch clashed in, all marked generated on both sides, that
   * kept the batch's copy for the batch's generated commit to write again (docs/forge.md, "A
   * clash only in generated files"). Absent when there were none.
   */
  generatedKept: z.array(z.string()).optional(),
});
export type BatchMember = z.infer<typeof batchMemberSchema>;

/**
 * Why a batch holds: its checks failed, the project allows no merge that
 * keeps its commits or refused the merge, or the host reads its pull request
 * as blocked by a rule of the default branch, such as a required review or
 * signed commits (`rules`), which ends by itself once the host lets it through.
 */
export const batchHoldSchema = z.object({
  at: z.number(),
  /** The batch's version the hold is about. */
  head: z.string(),
  reason: z.enum(["checks", "merge-way", "rules"]),
  /**
   * The names of every check that did not pass, as the host reads them: the failed ones first,
   * in the order they ended, then the cancelled ones, which `notRun` names.
   */
  checks: z.array(z.string()),
  /** The host's own words for a merge it refused. */
  detail: z.string().optional(),
  /**
   * The host never said how the merge sent at `head` ended, and its pull request is still
   * open there (`BATCH_WORDS.unconfirmed`): neither merged nor refused, so the Batches panel
   * and Settings say the merge was not confirmed. Absent on every other hold, and on one
   * kept before it was recorded, which reads as refused.
   */
  unconfirmed: z.literal(true).optional(),
  /**
   * The checks of the held version that were cancelled, skipped or still
   * unfinished when last read: none of them ran to an end on its changes.
   * Absent where it is not known: the reading was incomplete, the batch is
   * held for something other than its checks, or the hold was kept before
   * it was recorded.
   */
  notRun: z.array(z.string()).optional(),
  /** Of `notRun`, the checks the project skipped: nothing cut them short. Absent with none. */
  skipped: z.array(z.string()).optional(),
  /**
   * The check that failed before every other, by the host's own times. Absent where `notRun` is
   * not known, none failed, or the host does not say which was first.
   */
  firstFailed: z.string().optional(),
});
export type BatchHold = z.infer<typeof batchHoldSchema>;

/**
 * A held batch's early run with its declared fix (docs/forge.md, "A held batch"):
 * once the fix's story is confirmed on its own branch at `version`, built on the
 * newest held version, the held members plus the fix's own difference are combined
 * at `head` and pushed to the batch's branch and pull request, while `open.head`
 * and `open.members` stay the held version. The fix is no member until approved;
 * approved at `version` with the checks at `head` passed, the batch merges `head`
 * as it is. `failed` names the checks that failed there.
 */
export const batchTrialSchema = z.object({
  /** The fix's task, whose story was confirmed. */
  task: z.string(),
  /** The fix's confirmed version on its own branch. */
  version: z.string(),
  head: z.string(),
  base: z.string(),
  /** The held members, then the fix, each with its commit at `head`. */
  members: z.array(batchMemberSchema),
  at: z.number(),
  /**
   * When the app last pushed `head` to the batch's branch, so a reading where no check
   * ran counts as no checks only a minute later (`batchRunsNoChecks`). Absent on a run
   * saved before it was kept: `at` stands in.
   */
  pushed: z.number().optional(),
  /** The checks that failed at `head` as last read; gone once they read otherwise. */
  failed: z.array(z.string()).optional(),
  /** Beside `failed`, what a hold's own say (`BatchHold.notRun`, `firstFailed`). */
  notRun: z.array(z.string()).optional(),
  firstFailed: z.string().optional(),
  /** Whether checks at `head` last read green (including a declared pass); gone when red, pending or replaced. */
  passed: z.literal(true).optional(),
  /**
   * The commit of generated files the project's checks added on the run, written again
   * on it and pushed: `head` then names it (docs/forge.md, "A generated commit").
   */
  generated: z.string().optional(),
});
export type BatchTrial = z.infer<typeof batchTrialSchema>;

/** Why a held batch's repair set could not carry a fix or member at `head` (INF-5323). */
export const batchRepairRefusalSchema = z.object({
  head: z.string(),
  reason: z.string(),
  at: z.number(),
  /** Whether the refusal came from an ended approval or from a combine failure. */
  cause: z.enum(["approval", "combine"]).optional(),
});
export type BatchRepairRefusal = z.infer<typeof batchRepairRefusalSchema>;

/** One declared fix inside a held batch's repair set (docs/forge.md, "A held batch"). */
export const batchRepairFixSchema = z.object({
  taskId: z.string(),
  /** The exact commit its task had committed as it declared it. */
  boundCommit: z.string().optional(),
  /** The held version it builds on, once verified by an approval or combine. */
  base: z.string().optional(),
  /** The approved version of the fix, when approved in line or promoted. */
  approved: z.string().optional(),
  /** The batch's early run with this fix before approval. */
  trial: batchTrialSchema.optional(),
  /** Why this fix could not be carried by a combine or early run; clears on a new version. */
  refusal: batchRepairRefusalSchema.optional(),
});
export type BatchRepairFix = z.infer<typeof batchRepairFixSchema>;

/** One member of a held batch's repair set, at its version when the batch held. */
export const batchRepairMemberSchema = z.object({
  taskId: z.string(),
  head: z.string(),
  /** Why this member could not be carried (for example, its approval ended while held). */
  refusal: batchRepairRefusalSchema.optional(),
});
export type BatchRepairMember = z.infer<typeof batchRepairMemberSchema>;

/**
 * The one repair set of a held batch (docs/forge.md, "A held batch"): held versions,
 * members at their versions, changes sent back, each declared fix (with bound commit,
 * verified base, approved version, early run and refusal), the awaited fix and any
 * declared pass. Outlives the batch while a declared fix is outstanding, and replaces
 * the earlier scattered fields, which `normalizeBatchRecord` maps in on read.
 */
export const batchRepairSetSchema = z.object({
  held: z.array(z.string()),
  members: z.array(batchRepairMemberSchema),
  sentBack: z.array(z.string()),
  fixes: z.array(batchRepairFixSchema),
  awaits: z.string().optional(),
  passed: z.object({ head: z.string(), checks: z.array(z.string()) }).optional(),
});
export type BatchRepairSet = z.infer<typeof batchRepairSetSchema>;

/** The one open batch of a project at this home. */
export const openBatchSchema = z.object({
  /** Approved repository address when this batch branch was first pushed. */
  origin: z.string().nullable().optional(),
  /** The batch branch the app owns. */
  branch: z.string(),
  /** Its version: the last member's commit, or the generated commit on top of it (`generated`). */
  head: z.string(),
  /** The default branch's commit it was combined onto. */
  base: z.string(),
  /** Absent until the host confirmed the pull request. */
  number: z.number().int().positive().optional(),
  url: z.string().nullable().optional(),
  /** Empty once every member was withdrawn: the pull request is then closed. */
  members: z.array(batchMemberSchema),
  since: z.number(),
  /**
   * When the app last pushed `head` or the host confirmed the batch's pull request, whichever
   * is later, so a reading where no check ran counts as no checks only a minute later
   * (`batchRunsNoChecks`). Absent on a batch saved before it was kept: the first pass that
   * reads no check started there keeps its own time, so that batch too waits its minute.
   */
  pushed: z.number().optional(),
  hold: batchHoldSchema.optional(),
  /**
   * The version the host's own merge queue took (docs/forge.md, "The host's
   * merge queue"): its place there is read, and nothing is sent again.
   */
  queued: z.string().optional(),
  /**
   * A sent merge awaiting its outcome, delivered-source verification or receipt
   * preparation (docs/forge.md, "Batches of your own"): failed reads keep its
   * delivery facts available without another send.
   * `mergeTask` is the host's own reference to that merge, when it gave one.
   * `pending` is when a pass first read the host's merge as still running:
   * from then Settings → Projects shows the wait with Try again, and the
   * Activity feed said so once. No time decides that the merge ended.
   */
  unconfirmed: z
    .object({
      head: z.string(),
      mergeTask: z.string().optional(),
      pending: z.number().optional(),
      /** Sent facts survive confirmation and receipt-read failures without a second request. */
      result: z
        .object({
          sha: z.string().optional(),
          head: z.string().optional(),
          squash: z.literal(true).optional(),
          /** The sent order and words remain evidence even after approvals change. */
          members: z.array(batchMemberSchema).optional(),
          /** Raw endpoint/source pairs never inherit a source from another reading. */
          reports: z.array(z.object({ sha: z.string(), head: z.string() })).optional(),
        })
        .optional(),
    })
    .optional(),
  /** Its members, or the words of one, changed since it was pushed: the next pass combines it again. */
  stale: z.literal(true).optional(),
  /** Legacy read-only field mapped into `BatchRecord.repairSet.awaits` on load. */
  awaits: z.string().optional(),
  /** Legacy read-only field mapped into `BatchRecord.repairSet.passed` on load. */
  passed: z.object({ head: z.string(), checks: z.array(z.string()) }).optional(),
  /** How many times it was held, counted at each fresh hold; absent before its first. */
  holds: z.number().int().positive().optional(),
  /**
   * The task repairing its hold, by id (docs/forge.md, "A held batch"): the
   * one task the first mate started with the `repairs_batch` mark, or the
   * last task whose `check_change` batch declaration answered the hold. Kept
   * while that task is open and the batch is, through a combine on the same
   * pull request, so a later hold names it; the app judges nothing from it.
   * One just started waits in `BatchAsks.repair`, and a project's row reads it
   * here already (`withFiledRepair`).
   */
  repair: z.string().optional(),
  /**
   * The version the project's own checks added on top of the members'
   * commits, changing only files the project marks generated, as the app
   * wrote it again under its own push (docs/forge.md, "A generated commit"):
   * then `head`. Taken once per combine; the next combine starts without it.
   */
  generated: z.string().optional(),
  /** Legacy read-only field mapped into `BatchRecord.repairSet.fixes[].trial` on read. */
  trial: batchTrialSchema.optional(),
  /**
   * Its members whose crewmates had not yet answered the captain's newer words when the batch
   * was ready to merge at this version, each since the first pass that found it so (docs/forge.md,
   * "Words to a change's crewmate"): nothing is sent while one stands, and one still standing
   * `WORDS_WAIT_MS` later leaves the batch. A combine starts without it.
   */
  waits: z.array(z.object({ taskId: z.string(), since: z.number() })).optional(),
  /**
   * Its checks passed at `head` with nothing holding it, since `since` (docs/forge.md, "A batch
   * whose checks passed"): the panel says merging, not checking. `tries` counts the merges the
   * host failed with a passing error since then, each tried again at the next pass, and `said`
   * is the host's words for the last. A reading that is pending or failed again, or a fresh
   * hold, ends it; a mark at another version is stale (`mergingAt`).
   */
  merging: z
    .object({
      head: z.string(),
      since: z.number(),
      tries: z.number().int().positive().optional(),
      said: z.string().optional(),
    })
    .optional(),
  /**
   * Each version its branch carried while it stayed open - its own and its early runs'
   * (`repairSet.fixes[].trial`) - that the record no longer names with the changes it was first
   * saved with, and those changes: one the branch has left, and `head` itself once a change left
   * `members` (`keptBatchVersions`, `src/core/batches/branchVersions.ts`). A change approved on
   * one that did not carry it is read from it when its repair is declared after the batch is
   * combined again (docs/delivery-rigor.md, "Repairs"). A new batch, on a branch of its own,
   * starts without it, and the record keeps these versions as ended ones (`endedVersions`); an
   * older app drops it on its next save.
   */
  earlier: z
    .array(
      z.object({
        head: z.string(),
        members: z.array(z.object({ taskId: z.string(), head: z.string() })),
      }),
    )
    .optional(),
});
export type OpenBatch = z.infer<typeof openBatchSchema>;

/**
 * How long a batch ready to merge waits for a member's crewmate to answer the captain's newer
 * words before that member leaves it: the captain's answer on the plan that kept such a change
 * in its batch, "Wait up to 30 minutes for the answer, then leave that change out".
 */
export const WORDS_WAIT_MS = 30 * 60 * 1000;

/**
 * The merge an open batch waits on while its host still reads it as running
 * (`unconfirmed.pending`), at the version the batch holds now: Settings →
 * Projects shows it with Try again, which closes that pull request and
 * combines its changes on a new one, until a delivery result is saved.
 * A held batch shows its hold instead.
 */
export function mergeWait(
  open: OpenBatch | undefined,
): { head: string; pending: number } | undefined {
  const sent = open?.unconfirmed;
  if (!open || open.hold || sent?.result || sent?.pending === undefined || sent.head !== open.head)
    return undefined;
  return { head: sent.head, pending: sent.pending };
}

/**
 * Since when the open batch's checks have passed at the version it holds now, with nothing
 * holding it, and how its merges went since (`OpenBatch.merging`); undefined otherwise.
 */
export function mergingAt(open: OpenBatch | undefined): OpenBatch["merging"] {
  const merging = open?.merging;
  if (!open || open.hold || !merging || merging.head !== open.head) return undefined;
  return merging;
}

/** A member of a merged batch: its own commit on the default branch, where it could be read. */
export const batchReceiptSchema = z.object({
  taskId: z.string(),
  head: z.string(),
  sha: z.string().optional(),
  /** The batch's pull request. */
  number: z.number().int().positive(),
  url: z.string().nullable().optional(),
  at: z.number(),
  /**
   * The credited people the commit that landed no longer names, as its
   * author or in a `Co-authored-by` line, such as after a host's squash wrote
   * its own words; absent when every one is there or it could not be read.
   */
  creditMissing: z.array(creditPersonSchema).optional(),
});
export type BatchReceipt = z.infer<typeof batchReceiptSchema>;

/**
 * One send-back of a change from its batch (INF-5097 piece 1): the version
 * sent back, the reason its crewmate read, the batch's pull request, and
 * the batch's checks that failed and that never ran to an end there. The
 * app keeps every one while the change's task is open, so the change's
 * repair, its crewmate and its merge card read how often it went back and
 * why; it judges nothing from them.
 */
export const batchSendBackSchema = z.object({
  taskId: z.string(),
  head: z.string(),
  /**
   * The change's title as its batch held it, so a batch that closes once its changes were sent
   * back still names them among the batches that ended. Absent from an older home.
   */
  title: z.string().optional(),
  reason: z.string(),
  at: z.number(),
  number: z.number().int().positive().optional(),
  url: z.string().nullable().optional(),
  failed: z.array(z.string()),
  /**
   * The batch's checks that were cancelled, skipped or unfinished there;
   * absent where its hold kept no such list, so they are not known.
   */
  notRun: z.array(z.string()).optional(),
  /** Of `notRun`, the checks the project skipped there (`BatchHold.skipped`). */
  skipped: z.array(z.string()).optional(),
});
export type BatchSendBack = z.infer<typeof batchSendBackSchema>;

/** A change the last combine left out, until its branch moves: it no longer combines. */
export const batchLeftOutSchema = z.object({
  taskId: z.string(),
  head: z.string(),
  reason: z.string(),
  at: z.number(),
  /**
   * The task of the approved change ahead of it in the batch that it clashes
   * with, where it still combines with the default branch alone: nothing can
   * be done until that change merges or leaves the batch. Absent when it
   * clashes with the default branch itself.
   */
  ahead: z.string().optional(),
  /**
   * The open batch's version its crewmate was told to rebuild it on, and
   * that batch's branch: while that batch is open nothing else is asked,
   * since the rebuilt version goes in line behind it.
   */
  rebuild: z.object({ head: z.string(), branch: z.string() }).optional(),
  /** The exact queued candidate, including any carrier, for an ordinary clash. */
  candidate: batchChangeSchema.optional(),
  /** The old instruction cannot be used; the kept merge must report recovery instead of waiting. */
  recovery: z.literal(true).optional(),
  /**
   * An outside pull request left out because the project stopped allowing
   * merge commits: no batch carries it, so it has no batch check, and its
   * kept approval merges it alone (docs/forge.md, "An outside pull request in a batch").
   */
  alone: z.literal(true).optional(),
  /**
   * The left-out change's own pull request and, for an outside one, its
   * source repository (`BatchChange.number`, `BatchChange.fork`): an ended
   * approval takes the record away only when it names the same pull request.
   */
  number: z.number().int().positive().optional(),
  fork: z.string().optional(),
});
export type BatchLeftOut = z.infer<typeof batchLeftOutSchema>;

/**
 * The merges a project allows, as its host answers: `rebase` and `merge`
 * keep one commit per change, `squash` does not.
 */
export const mergeWaysSchema = z.object({
  squash: z.boolean(),
  rebase: z.boolean(),
  merge: z.boolean(),
});
export type MergeWays = z.infer<typeof mergeWaysSchema>;
export type MergeWay = keyof MergeWays;

/**
 * How long a batch that ended stays on the record (`BatchRecord.finished`):
 * one day, the window the Batches panel's Last day shows. It rests on that
 * panel's ask alone, and it bounds a list the app rewrites on every pass.
 */
export const FINISHED_BATCH_KEPT_MS = 24 * 60 * 60 * 1000;

/**
 * A batch that ended, as the Batches panel's Last day lists it: merged, or
 * closed without a merge where the project lives, with its members by task.
 */
export const finishedBatchSchema = z.object({
  number: z.number().int().positive(),
  url: z.string().nullable().optional(),
  /** When it was first opened (epoch ms). */
  formed: z.number(),
  ended: z.number(),
  outcome: z.enum(["merged", "closed"]),
  /**
   * Closed by the captain's Stop (docs/forge.md, "Batch controls"). Optional, so an
   * older app reads the batch as closed.
   */
  stopped: z.literal(true).optional(),
  members: z.array(z.object({ taskId: z.string(), title: z.string() })),
  /** How many times it was held while it was open. */
  holds: z.number().int().nonnegative(),
});
export type FinishedBatch = z.infer<typeof finishedBatchSchema>;

/**
 * One crewmate told to rebuild its change (`BatchRecord.rebuilds`): on an
 * open batch's version, or, while it waited in line or its own checks still
 * ran, on a practice version of the next batch or the default branch
 * (`practice`).
 */
export const batchRebuildSchema = z.object({
  taskId: z.string(),
  /** The change's version that clashed. */
  head: z.string(),
  /**
   * The version it was told to rebuild on, and where to fetch it: the open
   * batch's version and branch, or as `practice` says.
   */
  on: z.string(),
  branch: z.string(),
  members: z.array(z.object({ taskId: z.string(), head: z.string() })),
  at: z.number(),
  /**
   * Told while the change waited in line, or its own checks still ran before
   * it was in line, on a practice version of the next batch (docs/forge.md, "A change rebuilt while it waits"): `on` is the
   * practice version carrying every waiting change that fits, published at
   * the ref `branch`, which is no branch of the project
   * (`BatchRecord.practiced`), and `members` the changes it carries, the
   * open batch's first. With no members, it was told to bring the change up
   * to date with the default branch at `on`.
   */
  practice: z.literal(true).optional(),
  /**
   * The tasks among a practice tell's `members` whose own edits clash with the change's: the
   * instruction ends only when one of these leaves or changes, since the rebuilt version goes as
   * its own difference whatever becomes of the rest. Absent when no
   * such clash was read, or on a tell saved before it was kept: every member holds it then. An older app ignores it and may tell the change once more.
   */
  settles: z.array(z.string()).optional(),
  /** Only a historical base for a repair already in flight; no outstanding instruction. */
  retired: z.literal(true).optional(),
  /** Only this kept approval, not a later click at the same version, declined its old rebuild. */
  restoredApproval: z.string().optional(),
  /**
   * Each version the crewmate was told before `on` for this task, with the
   * changes it carried, oldest first: a version the crewmate rebuilt on one
   * of them before the newer tell reached it still goes behind those changes.
   * Kept until the task closes.
   */
  earlier: z
    .array(
      z.object({
        on: z.string(),
        restoredApproval: z.string().optional(),
        members: z.array(z.object({ taskId: z.string(), head: z.string() })),
      }),
    )
    .optional(),
  /**
   * That batch merged carrying each of `members` at its version: the rebuild
   * stands, so the clashing version stays out of later batches and its merge
   * waits for the rebuilt version, until the task closes.
   */
  merged: z.literal(true).optional(),
});
export type BatchRebuild = z.infer<typeof batchRebuildSchema>;

/**
 * What the last check of the changes in line read, kept after each change's own try (docs/forge.md,
 * "The Batches panel"), saved so the panel's counts outlive an app restart and the batch it was made
 * on. Only the panel reads it: no rebuild is told from it.
 */
export const batchCheckedSchema = z.object({
  /** When it was last read (epoch ms). */
  at: z.number(),
  /** The open batch's or early run's version it was made on; null on the branch work goes into. */
  onto: z.string().nullable(),
  /** `onto` was held then. */
  held: z.boolean(),
  /** `onto` was a stale held batch's early run. */
  trial: z.literal(true).optional(),
  /** The branch work goes into, kept only while an entry clashes with it. */
  branch: z.string().optional(),
  entries: z.array(
    z.object({
      taskId: z.string(),
      head: z.string(),
      /**
       * A `PracticeLineState`. Open here, since a record that fails to parse reads as no batch
       * at all: a state a newer build saved is only an entry this one does not show.
       */
      state: z.string(),
      ahead: z.string().optional(),
      /** Why the batch cannot take it, in the English a left-out reason has. */
      reason: z.string().optional(),
    }),
  ),
});
export type BatchChecked = z.infer<typeof batchCheckedSchema>;

/**
 * A combined batch from just before its push until the app knows how that push ended
 * (docs/forge.md, "A push that is cut"): the branch, the version and what the combine carried, so
 * a push cut at its time limit, or by the app closing, is read back and carried on, or sent
 * again, instead of combined again. An older app drops it and combines again.
 */
export const batchPushingSchema = z.object({
  branch: z.string(),
  origin: z.string().nullable(),
  head: z.string(),
  base: z.string(),
  /** The version the branch had where the project lives, or null for a new branch. */
  expected: z.string().nullable(),
  /** When it was combined (epoch ms), which the project's batch gap counts from. */
  at: z.number(),
  /** The open batch combined again, rather than a new batch from the line. */
  again: z.literal(true).optional(),
  members: z.array(batchMemberSchema),
  /** Each change the combine left out, with why, as `Combined.leftOut` (src/core/batches/combine.ts). */
  leftOut: z.array(
    z.object({
      change: batchChangeSchema,
      reason: z.string(),
      ahead: z.string().optional(),
      clash: z.literal(true).optional(),
      stackFrom: z.string().optional(),
      stackMain: z.object({ branch: z.string(), head: z.string() }).optional(),
      stackLanded: z.literal(true).optional(),
      alone: z.literal(true).optional(),
      behind: z.literal(true).optional(),
      stacked: z.literal(true).optional(),
    }),
  ),
  waiting: z.array(batchChangeSchema).optional(),
});
export type BatchPushing = z.infer<typeof batchPushingSchema>;

const batchRecordShape = z.object({
  line: z.array(batchChangeSchema),
  open: openBatchSchema.optional(),
  receipts: z.array(batchReceiptSchema),
  leftOut: z.array(batchLeftOutSchema),
  /** The merges the project allows, as last read where it lives. */
  ways: mergeWaysSchema.optional(),
  /**
   * The held batch's one repair set (`BatchRepairSet`): replaces `fixes`, `held`, `fixBases`,
   * `fixHeads`, `open.awaits`, `open.trial`, `open.passed` and `line[].fix`, and outlives the
   * batch while a declared fix is outstanding.
   */
  repairSet: batchRepairSetSchema.optional(),
  /**
   * What each version the record still names outside the open batch carried, in
   * commit order: one that held, in `repairSet.held` or verified for a fix
   * (`heldBase`, `fixes[].base`), and one of an ended batch that a change left
   * unmerged (`endedVersions[].tasks`), whether it held or not. A change built
   * on it takes its own earlier version's files from there and none of a change
   * that left (docs/forge.md, "A held batch"). `Batches.save` alone writes it;
   * an older app drops it on its next save.
   */
  heldCarried: z
    .array(
      z.object({
        head: z.string(),
        members: z.array(z.object({ taskId: z.string(), head: z.string() })),
      }),
    )
    .optional(),
  /** Legacy read-only field mapped into `repairSet` on read. */
  fixes: z.array(z.string()).optional(),
  /** Every send-back of an open task's change, oldest first (`BatchSendBack`). */
  sentBack: z.array(batchSendBackSchema).optional(),
  /** Legacy read-only field mapped into `repairSet` on read. */
  held: z.array(z.string()).optional(),
  /** Legacy read-only field mapped into `repairSet` on read. */
  fixBases: z.record(z.string(), z.string()).optional(),
  /** Legacy read-only field mapped into `repairSet` on read. */
  fixHeads: z.record(z.string(), z.string()).optional(),
  /**
   * When the project's last batch formed from the line (epoch ms): a
   * project's batch gap counts from it (`batchGap` on the project). A held
   * batch combined again by its repair forms no new batch, so it moves nothing.
   */
  formed: z.number().optional(),
  /**
   * New batches are paused by the captain since `at` (epoch ms; docs/forge.md, "Batch
   * controls"): no batch forms from the line, whatever the gap, until Resume or Start now.
   * A held batch's repair never reads it. An older app ignores it and forms as before.
   */
  paused: z.object({ at: z.number() }).optional(),
  /** The batches that ended within `FINISHED_BATCH_KEPT_MS`, oldest first. */
  finished: z.array(finishedBatchSchema).optional(),
  /**
   * Each version the branch of a batch that has ended carried, its own and its early runs'
   * (`openBatchVersions`, `src/core/batches/branchVersions.ts`), the first ended first: `at` is
   * when that batch merged, closed or moved to another branch, and each stays for
   * `ENDED_VERSIONS_KEPT_MS` after it. `tasks` are those whose change it carried at a version
   * that had not merged by then: it is never such a change's base, since that change's own files
   * are already in it. A change approved on one is read from it when its repair is declared
   * after that end (docs/delivery-rigor.md, "Repairs"). An older app drops the list on its next
   * save.
   */
  endedVersions: z
    .array(z.object({ head: z.string(), at: z.number(), tasks: z.array(z.string()) }))
    .optional(),
  /**
   * The last open batch version each task's crewmate was told to rebuild
   * its change on (docs/forge.md, "A change rebuilt on an open batch"), at
   * the version that clashed, with the changes that batch version carries:
   * the crewmate hears once per clashing version and set of changes, and a
   * repair declared on that version goes in line as built on them. Kept
   * until the task closes.
   */
  rebuilds: z.array(batchRebuildSchema).optional(),
  /**
   * When a batch of this project last took a generated commit (epoch ms; docs/forge.md, "A
   * generated commit"): from then on its batches settle a clash only in files both sides mark
   * generated ("A clash only in generated files"). An older app ignores it.
   */
  regenerated: z.number().optional(),
  /**
   * The workflows the project's last finished batch reading ran, each by the host's id for
   * it and the event that started it (docs/forge.md, "A batch's own workflows"): a later
   * batch version stays pending until each has a run there, or `WORKFLOWS_WAIT_MS`
   * after its push. An older app ignores it.
   */
  workflows: z
    .array(z.object({ workflow: z.number(), event: z.string(), name: z.string() }))
    .optional(),
  /**
   * The refs, outside the project's branches, where the app published a
   * practice version for a crewmate to rebuild on, until it deletes each
   * once no told rebuild names it, and the one the waiting batch's commits
   * are sent to ahead of its start, until no change waits.
   */
  practiced: z.array(z.string()).optional(),
  /** What the last check of the line read, written after each change's try. An older app ignores it. */
  checked: batchCheckedSchema.optional(),
  pushing: batchPushingSchema.optional(),
});
/**
 * An interface, not an alias, with the schema typed by it, so the IPC contract that embeds a
 * project's view prints `BatchRecord` by name: the checker expands an alias field by field, and
 * expanded, invokeContract's inferred type in ipc.ts passes what the compiler will serialize
 * (TS7056).
 */
export interface BatchRecord extends z.infer<typeof batchRecordShape> {}
export const batchRecordSchema: z.ZodType<BatchRecord> = batchRecordShape;

export const EMPTY_BATCH_RECORD: BatchRecord = { line: [], receipts: [], leftOut: [] };

/**
 * Map a saved `BatchRecord` from earlier scattered fields (`fixes`, `fixHeads`,
 * `fixBases`, `held`, `open.awaits`, `open.trial`, `open.passed`, `line[].fix`)
 * into `repairSet`, stripping those legacy fields so every reader and writer uses
 * `repairSet` alone (`docs/saved-data-compatibility.md`). Returns the same object
 * when already normalized.
 */
export function normalizeBatchRecord(record: BatchRecord): BatchRecord {
  const open = record.open;
  const hasLegacy =
    record.fixes !== undefined ||
    record.held !== undefined ||
    record.fixBases !== undefined ||
    record.fixHeads !== undefined ||
    open?.awaits !== undefined ||
    open?.trial !== undefined ||
    open?.passed !== undefined ||
    record.line.some((entry) => entry.fix !== undefined) ||
    (open?.hold !== undefined && record.repairSet === undefined);
  if (!hasLegacy) return record;

  const existing = record.repairSet;
  const held = [
    ...new Set([
      ...(open?.hold?.head ? [open.hold.head] : []),
      ...(existing?.held ?? []),
      ...(record.held ?? []),
    ]),
  ];
  const members: BatchRepairMember[] =
    existing && existing.members.length > 0
      ? existing.members
      : open?.hold
        ? open.members.map(({ taskId, head }) => ({ taskId, head }))
        : (existing?.members ?? []);
  const sentBack = existing?.sentBack ?? [];

  const fixMap = new Map<string, BatchRepairFix>();
  for (const fix of existing?.fixes ?? []) fixMap.set(fix.taskId, { ...fix });
  for (const taskId of record.fixes ?? []) {
    const prev = fixMap.get(taskId) ?? { taskId };
    const boundCommit = prev.boundCommit ?? record.fixHeads?.[taskId];
    const base = prev.base ?? record.fixBases?.[taskId];
    fixMap.set(taskId, {
      ...prev,
      ...(boundCommit ? { boundCommit } : {}),
      ...(base ? { base } : {}),
    });
  }
  for (const [taskId, base] of Object.entries(record.fixBases ?? {})) {
    const prev = fixMap.get(taskId);
    if (prev && !prev.base) fixMap.set(taskId, { ...prev, base });
  }
  for (const [taskId, boundCommit] of Object.entries(record.fixHeads ?? {})) {
    const prev = fixMap.get(taskId);
    if (prev && !prev.boundCommit) fixMap.set(taskId, { ...prev, boundCommit });
  }
  for (const entry of record.line) {
    const matched =
      fixMap.get(entry.taskId) ??
      [...fixMap.values()].find((fix) => fix.boundCommit === entry.head);
    if (matched) {
      fixMap.set(matched.taskId, {
        ...matched,
        approved: matched.approved ?? entry.head,
        ...(matched.base || entry.heldBase ? { base: matched.base ?? entry.heldBase } : {}),
      });
    } else if (entry.fix) {
      fixMap.set(entry.taskId, {
        taskId: entry.taskId,
        approved: entry.head,
        ...(entry.heldBase ? { base: entry.heldBase } : {}),
      });
    }
  }
  if (open?.trial) {
    const trial = open.trial;
    const matched =
      fixMap.get(trial.task) ??
      [...fixMap.values()].find((fix) => fix.boundCommit === trial.version);
    if (matched) {
      fixMap.set(matched.taskId, { ...matched, trial: matched.trial ?? trial });
    } else {
      fixMap.set(trial.task, { taskId: trial.task, trial });
    }
  }
  const awaits = existing?.awaits ?? open?.awaits;
  const passed = existing?.passed ?? open?.passed;
  const fixes = [...fixMap.values()];

  const hasRepairSet =
    held.length > 0 ||
    members.length > 0 ||
    sentBack.length > 0 ||
    fixes.length > 0 ||
    awaits !== undefined ||
    passed !== undefined;

  const {
    fixes: _fixes,
    held: _held,
    fixBases: _fixBases,
    fixHeads: _fixHeads,
    repairSet: _repairSet,
    ...rest
  } = record;
  let nextOpen = open;
  if (open) {
    const { awaits: _awaits, trial: _trial, passed: _passed, ...openRest } = open;
    nextOpen = openRest;
  }
  const line = record.line.map(({ fix: _fix, ...entry }) => entry);
  return {
    ...rest,
    line,
    ...(nextOpen ? { open: nextOpen } : {}),
    ...(hasRepairSet
      ? {
          repairSet: {
            held,
            members,
            sentBack,
            fixes,
            ...(awaits !== undefined ? { awaits } : {}),
            ...(passed !== undefined ? { passed } : {}),
          },
        }
      : {}),
  };
}

/** The active early run (`BatchTrial`) in a batch record's repair set, if any. */
export function repairTrialOf(
  record: Pick<BatchRecord, "repairSet"> | undefined,
): BatchTrial | undefined {
  return record?.repairSet?.fixes.find((fix) => fix.trial)?.trial;
}

/** Declared fix task IDs in a batch record's repair set. */
export function repairFixesOf(record: Pick<BatchRecord, "repairSet"> | undefined): string[] {
  return record?.repairSet?.fixes.map((fix) => fix.taskId) ?? [];
}

/** One active refusal in a held batch's repair set (fix or member). */
export type RepairRefusalEntry = {
  kind: "fix" | "member";
  taskId: string;
  head: string;
  reason: string;
  at: number;
};

/** Every active refusal on fixes and members in a held batch's repair set. */
export function repairRefusalsOf(repairSet: BatchRepairSet | undefined): RepairRefusalEntry[] {
  if (!repairSet) return [];
  const list: RepairRefusalEntry[] = [];
  for (const fix of repairSet.fixes) {
    if (fix.refusal)
      list.push({
        kind: "fix",
        taskId: fix.taskId,
        head: fix.refusal.head,
        reason: fix.refusal.reason,
        at: fix.refusal.at,
      });
  }
  for (const member of repairSet.members) {
    if (member.refusal && !repairSet.sentBack.includes(member.taskId))
      list.push({
        kind: "member",
        taskId: member.taskId,
        head: member.refusal.head,
        reason: member.refusal.reason,
        at: member.refusal.at,
      });
  }
  return list;
}

/**
 * A by-hand answer to a held batch, from Settings, the first mate or a
 * repair: try the batch again, or send changes back, each with its reason.
 * Try again also answers a batch waiting on a merge its host still reads as
 * running (`mergeWait`), which has nothing to send back. `head` names the
 * held or waiting version it answers, so an answer to a hold or a wait that
 * ended is refused.
 */
export const batchAnswerSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("try-again"), head: z.string().min(1) }),
  z.object({
    action: z.literal("send-back"),
    head: z.string().min(1),
    changes: z
      .array(
        z.object({
          taskId: z.string().min(1),
          reason: z.string().trim().min(1),
        }),
      )
      .min(1),
  }),
]);
export type BatchAnswer = z.infer<typeof batchAnswerSchema>;

/**
 * The captain's control of a project's batches (docs/forge.md, "Batch controls"), from the
 * Batches panel or the first mate: form the next batch now, pause or resume new batches, or
 * stop the open batch. `head` names the version Stop answers, so a Stop of a batch that
 * ended or was combined again since is refused.
 */
export const batchControlSchema = z.discriminatedUnion("control", [
  z.object({ control: z.literal("start-now") }),
  z.object({ control: z.literal("pause") }),
  z.object({ control: z.literal("resume") }),
  z.object({ control: z.literal("stop"), head: z.string().min(1) }),
]);
export type BatchControl = z.infer<typeof batchControlSchema>;
export const BATCH_CONTROLS = ["start-now", "pause", "resume", "stop"] as const;

/** A control saved until a turn at the project's batches carries it out; Stop is answered by its own turn. */
export const batchAskSchema = z.object({
  control: z.enum(["start-now", "pause", "resume"]),
  /** When it was asked (epoch ms): a pause counts from it. */
  at: z.number(),
  /** The first mate asked, so it hears of a start that fails. */
  wake: z.literal(true).optional(),
});
export type BatchAsk = z.infer<typeof batchAskSchema>;

/**
 * A project's saved batch controls (docs/forge.md, "Batch controls") and the repair last filed
 * for its held batch ("A held batch"), kept apart from `BatchRecord`: a pass saves the record it
 * read whole, so one written there while it runs would be lost. An older app ignores them.
 */
export const batchAsksSchema = z.object({
  /** In the order they were asked. */
  waiting: z.array(batchAskSchema),
  /** The last Start now that started no batch, until a batch opens or a control is asked again. */
  failed: z
    .object({
      at: z.number(),
      /** Why, in English, or as the host or git said it. */
      reason: z.string(),
      /** The app's own words for why, which a view says in the captain's language. */
      said: saidSchema.optional(),
    })
    .optional(),
  /** The task filed as the open batch's repair, until a turn puts it in that batch's `repair`. */
  repair: z
    .object({
      taskId: z.string(),
      /** The batch it was filed for, whose branch no later batch has. */
      branch: z.string(),
      /** When it was filed (epoch ms). */
      at: z.number(),
    })
    .optional(),
});
export type BatchAsks = z.infer<typeof batchAsksSchema>;

/** The open batch's repair once the filed one is in its record; a filing for another batch counts for nothing. */
export function repairNow(open: OpenBatch, asks: BatchAsks | undefined): string | undefined {
  return asks?.repair?.branch === open.branch ? asks.repair.taskId : open.repair;
}

/** The record as it stands once a filed repair is in it: what every reader of a project gets. */
export function withFiledRepair(record: BatchRecord, asks: BatchAsks | undefined): BatchRecord {
  const { open } = record;
  const repair = open && repairNow(open, asks);
  return !repair || repair === open.repair ? record : { ...record, open: { ...open, repair } };
}

/** The pause as it stands once every waiting ask is carried out: what every reader shows. */
export function pauseAfter(
  record: Pick<BatchRecord, "paused"> | undefined,
  asks: BatchAsks | undefined,
): BatchRecord["paused"] {
  let paused = record?.paused;
  for (const ask of asks?.waiting ?? [])
    paused = ask.control === "pause" ? (paused ?? { at: ask.at }) : undefined;
  return paused;
}

/**
 * When the project's next batch may form under its gap (epoch ms), or
 * undefined when one may form at once: no gap, or no batch formed yet.
 * A pause is read apart (`BatchRecord.paused`).
 */
export function nextBatchAt(record: Pick<BatchRecord, "formed">, gap?: number): number | undefined {
  return gap && record.formed !== undefined ? record.formed + gap * 60_000 : undefined;
}

/**
 * A repair's answer to a held batch (`check_change` `batch`): its own change
 * declared the batch's fix, the changes at fault sent back, each by its
 * task key with the reason its crewmate reads, or both in one declaration. `evidence` says how every
 * failed test was accounted for against every change in the batch.
 */
export const batchDeclarationSchema = z.object({
  fix: z.boolean().optional(),
  sendBack: z.array(z.object({ task: z.string(), reason: z.string() })).optional(),
  /**
   * The held version, a full commit id, when a rerun passed its failed
   * checks: it merges at that version once its other checks pass, and a
   * fix declared beside it or meanwhile goes to the next batch.
   */
  passed: z.string().optional(),
  evidence: z.string(),
});
export type BatchDeclaration = z.infer<typeof batchDeclarationSchema>;

/**
 * A change's place in this person's batch, as its check reading and its
 * merge card's Batch check cell say it. The app keeps it on the task and
 * writes no status where the project lives.
 */
export type BatchStatus = {
  kind: "waiting" | "in-batch" | "paused" | "passed" | "failed";
  /** Served to the crew, so in English with the next batch's time in the served locale. */
  words: string;
  /** The batch's pull request. */
  link?: string;
  /** Left out of its batch, rather than failed by its batch's checks; its words say why. */
  leftOut?: true;
  /**
   * What a person reads in `words`' place where its batch's checks failed: `words` names every
   * check for the crew.
   */
  checks?: NamedCheck;
  /**
   * When the next batch starts, epoch ms, while the change waits in line under
   * the project's batch gap: a person's card words this time in their own form
   * (`waitingUntilSaid`).
   */
  startsAt?: number;
};

/**
 * The name a change's place in its batch takes among its checks: the app
 * adds one check of this name to the change's reading, and the merge card's
 * Batch check cell reads it. It is written nowhere the project lives. The
 * value is the name saved readings and paired views already know it by.
 */
export const BATCH_CHECK = "infinitary/queue";

/**
 * Whether a check carries the batch check's name: the app's own one, or one
 * with a bracketed suffix that the team queue an earlier Infinitary shipped
 * left on the host. Neither is one of the change's own checks.
 */
export function isBatchCheckName(name: string): boolean {
  return name === BATCH_CHECK || name.startsWith(`${BATCH_CHECK} [`);
}

/** What an approved change's batch check says while it waits in line. */
export const BATCH_WAITING_WORDS = "Waiting for the batch check";

/**
 * A change's batch check on a version, as its task's last reading kept it
 * (`BatchStatus` at `head`). A fact an earlier version kept may carry no
 * `kind`; the next reading replaces it.
 */
export type BatchCheckFact = {
  head: string;
  kind?: BatchStatus["kind"];
  words?: string;
  link?: string;
  leftOut?: true;
  checks?: NamedCheck;
  startsAt?: number;
  /**
   * Every time the task's change was sent back from its batch, at any
   * version, oldest first: a version not in line yet carries them too.
   */
  sentBack?: BatchSendBackFact[];
};

/** A send-back as the merge card names it: the batch's pull request as its host labels it. */
export type BatchSendBackFact = Pick<
  BatchSendBack,
  "head" | "reason" | "at" | "notRun" | "skipped"
> & {
  change?: string;
  link?: string;
};

/** The kind a batch check's state alone says, where its kept fact carries none. */
export function batchKindOf(state: string): BatchStatus["kind"] {
  return state === "pending" ? "waiting" : state === "success" ? "passed" : "failed";
}

export const BATCH_STATUS_WORDS = {
  /** A change in line while the captain paused new batches. */
  // i18n-exempt: a batch check's status words are served to models, which read English.
  paused: `${BATCH_WAITING_WORDS}; new batches are paused`,
  /** A change in line while the project's batch gap runs: the time its next batch starts. */
  waitingUntil: (time: string) => `${BATCH_WAITING_WORDS}; the next batch starts at ${time}`,
  batch: "In a batch; its checks are running",
  held: (reason: BatchHold["reason"], notCarried?: boolean) =>
    reason === "rules"
      ? "Its batch is held by a rule where the project lives, such as a required review"
      : reason === "merge-way"
        ? "Its batch is held because it could not be merged where the project lives"
        : notCarried
          ? // i18n-exempt: a batch check's status words are served to models, which read English.
            "Its batch is held because a change could not be carried"
          : "Its batch is held because the batch's checks failed",
  failed: (checks: readonly string[]) =>
    checks.length ? `Its batch's checks failed: ${checks.join(", ")}` : "Its batch's checks failed",
  leftOut: (reason: string) => `Left out of its batch: ${reason}`,
  // i18n-exempt: a batch check's status words are served to models, which read English.
  refused: (reason: string) => `Could not be carried in the held batch: ${reason}`,
  sentBack: (reason: string) => `Sent back from its batch: ${reason}`,
  merged: "Merged with its batch",
  /** Its batch passed and waits for a member whose crewmate owes an answer to the captain's words. */
  // i18n-exempt: a batch check's status words are served to models, which read English.
  waitsFor: (task: string) =>
    `In a batch whose checks passed; it waits for ${task}, whose crewmate has not yet answered the captain's newer words`,
} as const;

const TIME_OF_DAY: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };

/**
 * A change's batch check while it waits in line until the next batch starts
 * at `startsAt`. The crew reads the time in the served locale whatever the
 * captain's language (docs/i18n.md, "What stays English"); a person's card
 * reads it in their own form, as the computer or their language writes it.
 */
export function waitingUntilWords(startsAt: number, reader: "served" | "shown"): string {
  return BATCH_STATUS_WORDS.waitingUntil(
    reader === "served" ? servedDateTime(startsAt, TIME_OF_DAY) : formatTime(startsAt, TIME_OF_DAY),
  );
}

/**
 * The same wait as a person's merge card says it: a fact each window words
 * in its own language, the time in its own form.
 */
export function waitingUntilSaid(startsAt: number): Said {
  return said("settleBatchWaitingUntil", { time: { time: startsAt } });
}

/**
 * Whether a project's allowed merges can keep one commit per change. A
 * project that allows only squash merges is not offered batched pull
 * requests (the captain's answer, `squash_only`).
 */
export function keepsCommits(ways: MergeWays): boolean {
  return ways.rebase || ways.merge;
}

/** Settings' reason under "Where changes go" for a project that allows only squash merges. */
export const SQUASH_ONLY_WORDS =
  "Batched pull requests are not offered for this project: it allows only squash merges, and a batch keeps one commit for each change.";

/**
 * The merge a batch takes, from what the host allows. A batch holding an
 * outside pull request (`outside`) merges with a merge commit alone, a batch
 * of one included: a squash or a rebase would write new commits in place of
 * its author's, and the host would not read that pull request merged. Any
 * other batch keeps the commits the app wrote, with their credit: a rebase
 * merge where allowed, a merge commit otherwise. A batch of one takes a squash
 * only where nothing else is allowed, since a squash lets the host pick its
 * author (docs/forge.md, "Credit on a batch's commit"). Undefined when no
 * allowed merge fits.
 */
export function mergeWayFor(
  ways: MergeWays,
  members: number,
  outside = false,
): MergeWay | undefined {
  if (outside) return ways.merge ? "merge" : undefined;
  if (ways.rebase) return "rebase";
  if (ways.merge) return "merge";
  if (members === 1 && ways.squash) return "squash";
  return undefined;
}

/**
 * Whether an address can belong to someone who could be credited: not the
 * app's own (`infinitary@localhost`), with a dot after the `@`, not under a
 * name reserved for examples, tests or a local network (RFC 2606, RFC 6761,
 * RFC 6762), such as the stand-in names a test or an unset git writes, and
 * not a known AI model's or bot's (`MODEL_ADDRESSES`), since the captain
 * chose that a batch's commit credits people, never a model.
 */
export function creditable(email: string): boolean {
  const address = email.toLowerCase();
  const at = address.lastIndexOf("@");
  const domain = address.slice(at + 1);
  if (at < 1 || !domain.includes(".")) return false;
  if (RESERVED_DOMAINS.includes(domain)) return false;
  if (MODEL_ADDRESSES.includes(address)) return false;
  // GitHub's address for an app's bot account, such as `github-actions[bot]`, and for Copilot.
  const local = address.slice(0, at);
  if (
    domain === "users.noreply.github.com" &&
    (local.endsWith("[bot]") || /^(\d+\+)?copilot$/.test(local))
  )
    return false;
  return !RESERVED_ENDINGS.some((ending) => domain.endsWith(ending));
}

/** The addresses AI coding tools write in a commit's `Co-authored-by` line or as its author. */
const MODEL_ADDRESSES: readonly string[] = ["noreply@anthropic.com", "cursoragent@cursor.com"];

const RESERVED_DOMAINS: readonly string[] = ["example.com", "example.net", "example.org"];
const RESERVED_ENDINGS: readonly string[] = [
  ".example",
  ".invalid",
  ".local",
  ".localhost",
  ".test",
];

/** A credited person as a `Co-authored-by` value. */
export function creditValue(person: CreditPerson): string {
  return `${person.name} <${person.email}>`;
}

/**
 * The trailer paragraph that credits a change's other authors. `everyone`
 * names the author too, for a squash, where the host picks the author.
 * Empty when there is no one to name.
 */
export function creditTrailer(credit: BatchCredit | undefined, everyone = false): string {
  if (!credit) return "";
  const people = everyone ? [credit.author, ...credit.coAuthors] : credit.coAuthors;
  return people.map((person) => `Co-authored-by: ${creditValue(person)}`).join("\n");
}

/**
 * A commit's words with its credit: git reads trailers only from the last
 * paragraph, so the credit is its own paragraph after any breaking-change
 * footer.
 */
export function withCredit(words: string, trailer: string): string {
  if (!trailer || !words) return words || trailer;
  const separator = words.endsWith("\n\n") ? "" : words.endsWith("\n") ? "\n" : "\n\n";
  return `${words}${separator}${trailer}`;
}

/**
 * The gaps Settings → Projects offers under When a batch starts (docs/forge.md,
 * "The batch gap"), in minutes, after As soon as a change is approved. The
 * first mate may set any whole number of minutes; Settings then offers it too.
 */
export const BATCH_GAP_CHOICES: readonly number[] = [60, 120, 180, 240, 360];

/** The words of a project's batch gap, from one owner. */
export const BATCH_GAP_WORDS = {
  get title() {
    return m.settingsProjectsBatchGap();
  },
  get description() {
    return m.settingsProjectsBatchGapDescription();
  },
  /** The sentence the row adds while the captain paused new batches (docs/forge.md, "Batch controls"). */
  paused: (at: number): string =>
    m.settingsProjectsBatchGapPaused({
      time: formatTime(at, { hour: "numeric", minute: "2-digit" }),
    }),
  /** A gap in minutes as its choice reads, or As soon as a change is approved with none. */
  label: (gap: number | null | undefined): string =>
    !gap
      ? m.settingsProjectsBatchGapNow()
      : gap % 60 === 0
        ? m.settingsProjectsBatchGapHours({ count: gap / 60 })
        : m.settingsProjectsBatchGapMinutes({ count: gap }),
} as const;

/**
 * The open batch's checks as the app's last pass read them (docs/forge.md,
 * "The Batches panel"): counted by state at the batch's version, with the
 * failed ones' names. A skipped check, or one that neither passed nor failed,
 * is counted nowhere. It is kept in memory alone, so after a restart it is
 * not read until the next pass.
 */
export const batchChecksReadingSchema = z.object({
  /** The batch's version the reading is of. */
  head: z.string(),
  /** When the pass read it (epoch ms). */
  at: z.number(),
  passed: z.number().int().nonnegative(),
  /** Checks that failed, each name once; every one that did not pass while `cancelled` is absent. */
  failed: z.number().int().nonnegative(),
  /**
   * Checks cancelled before they finished that failed in no other run. Absent where the reading
   * was incomplete, and from an older home: failed and cancelled are not told apart.
   */
  cancelled: z.number().int().nonnegative().optional(),
  /** Checks that are queued or running. */
  running: z.number().int().nonnegative(),
  /**
   * Of `running`, the checks its CI has not started, waiting in its own
   * queue (`@shared/checkSnapshot`'s `queued`), and since when the first of
   * them waited. Absent with none, and from an older home.
   */
  queued: z.number().int().nonnegative().optional(),
  queuedSince: z.number().optional(),
  /** The names `failed` counts, as the host reads them. */
  failedNames: z.array(z.string()),
});
export type BatchChecksReading = z.infer<typeof batchChecksReadingSchema>;

/** A task in a project's batch, by its key and title; a key is null for a task no longer recorded. */
const batchTaskSchema = z.object({
  taskId: z.string(),
  key: z.string().nullable(),
  title: z.string(),
});

/**
 * `batches.list`'s answer (docs/forge.md, "The Batches panel"): each
 * project on batched pull requests, or with a batch still in its record,
 * as its record stands: the line, the open batch with its checks reading,
 * the changes left out and the batches that ended in the last day.
 */
export const batchesViewSchema = z.object({
  repos: z.array(
    z.object({
      repoId: z.string(),
      name: z.string(),
      /** The project the repository belongs to, which the window's project focus names. */
      projectId: z.string().nullable(),
      /** Where the project lives, in the host's own name (GitHub), or null when unknown. */
      place: z.string().nullable(),
      /** The project's batch gap in minutes, or null for none. */
      gap: z.number().nullable(),
      /** When the next batch may form under the gap (epoch ms), or null for at once. */
      nextBatchAt: z.number().nullable(),
      /**
       * When the captain paused new batches (epoch ms), or null while they form. Optional,
       * as `head` and `stopped` below: a home from before batch controls sends none.
       */
      paused: z.number().nullable().optional(),
      /** Since when a Start now waits for its batch to open; absent with none, and from an older home. */
      starting: z.number().optional(),
      /** The last Start now, when it started no batch, and why. */
      startFailed: z.object({ at: z.number(), reason: z.string() }).optional(),
      /** Waiting-line practice ran against a verified snapshot of the currently held batch. */
      practiceOnHeld: z.boolean().optional(),
      /**
       * Waiting-line practice ran against the early run's commit of the stale held batch ahead,
       * which tells no rebuild until that commit is the batch's version.
       */
      practiceOnTrial: z.boolean().optional(),
      /**
       * When what `line` reads was last read (epoch ms), while that is a saved result: this app
       * run has checked nothing on the batch as it is now.
       */
      practiceAt: z.number().optional(),
      line: z.array(
        batchTaskSchema.extend({
          at: z.number(),
          /** The task whose approved change it waits on, by key. */
          afterKey: z.string().nullable(),
          /** Declared the held batch's fix. */
          fix: z.boolean(),
          /** Latest waiting-line practice result for this version, when known. */
          practice: z.enum(["fits", "rebuilding", "waiting-repair"]).optional(),
          /** Key of the change ahead it clashed with or waits on in practice, when known. */
          practiceAheadKey: z.string().nullable().optional(),
          /**
           * Key of the unmerged change it is built on, or that its rebuilt version carries, that
           * practice skipped it for, with no `practice` result of its own.
           */
          practiceWaitsKey: z.string().optional(),
          /** It clashes on the early run's commit (`practiceOnTrial`), with no `practice` result of its own. */
          practiceClashes: z.boolean().optional(),
          /**
           * Practice has no reading for it because the open batch ahead is stale with no early run
           * to count on: it waits for that batch's repair, or for it to combine again.
           */
          practiceWaitsBatch: z.boolean().optional(),
          /** The branch work goes into, which it clashes with while no crewmate rebuilds it. */
          practiceClashesWith: z.string().optional(),
          /** Key of the change ahead it clashes with while no crewmate rebuilds it. */
          practiceClashesKey: z.string().optional(),
          /** Its first try is under way: it has no result to show yet. */
          practiceTrying: z.boolean().optional(),
          /** Why the batch cannot take it as approved, in the words `leftOut` says a reason in. */
          practiceRefused: z.string().optional(),
          /** Its pushed branch is no longer at the approved version. */
          practiceMoved: z.boolean().optional(),
        }),
      ),
      open: z
        .object({
          number: z.number().int().positive().nullable(),
          url: z.string().nullable(),
          /** Its version, which Stop names. */
          head: z.string().optional(),
          since: z.number(),
          members: z.array(batchTaskSchema),
          hold: z
            .object({
              reason: z.enum(["checks", "merge-way", "rules"]),
              at: z.number(),
              checks: z.array(z.string()),
              /**
               * Of `checks`, the ones cancelled before they finished; the rest failed. Absent where
               * it is not known which is which, and from an older home.
               */
              cancelled: z.array(z.string()).optional(),
              /** The check that failed first (`BatchHold.firstFailed`); absent where it is not known. */
              firstFailed: z.string().optional(),
              detail: z.string().nullable(),
              /** The host did not confirm its merge (`BatchHold.unconfirmed`); absent otherwise, and from an older home. */
              unconfirmed: z.literal(true).optional(),
            })
            .nullable(),
          /** In the host's own merge queue at its version. */
          queued: z.boolean(),
          /** Its members changed: the next pass combines it again. */
          stale: z.boolean(),
          /** The declared fixes for its hold, by key. */
          fixKeys: z.array(z.string()),
          /**
           * The members it waits for, ready to merge, whose crewmates have not yet answered the
           * captain's newer words (`OpenBatch.waits`); absent with none, and from an older home.
           */
          waits: z.array(batchTaskSchema.extend({ since: z.number() })).optional(),
          /**
           * Its checks passed at its version with nothing holding it (`mergingAt`): since when,
           * how many merges the host failed since, and the host's words for the last. Absent
           * while its checks run or it is held, and from an older home.
           */
          merging: z
            .object({
              since: z.number(),
              tries: z.number().int().nonnegative(),
              said: z.string().nullable(),
            })
            .optional(),
          /** Its checks as last read at its version; null before the first reading. */
          checks: batchChecksReadingSchema.nullable(),
          /**
           * The task repairing its hold (`OpenBatch.repair`), or a held batch of
           * one's own change, whose crewmate repairs it; null with neither.
           * `own` marks that change's own crewmate, `fixing` a repair that
           * declared its change the hold's fix.
           */
          repair: batchTaskSchema
            .extend({
              own: z.boolean(),
              fixing: z.boolean(),
              /**
               * The open review, or repair assessment, of its task, read on the board for
               * whether it moves the batch; absent from an older home.
               */
              review: batchTaskSchema.nullable().optional(),
            })
            .nullable(),
          /** It waits for its repair's fix after changes were sent back (`OpenBatch.awaits`). */
          awaitsFix: z.boolean(),
          /** Its repair declared that a rerun passed the failed checks at its version. */
          passed: z.boolean(),
          /**
           * The failed checks that declaration names (`OpenBatch.passed`);
           * absent with none, and from an older home, which names none.
           */
          passedChecks: z.array(z.string()).optional(),
          /** A declared fix joins it at the next pass (`awaitedJoins`); absent from an older home. */
          fixJoins: z.boolean().optional(),
          /** The declared fix its checks run with before approval (`OpenBatch.trial`), until they fail. */
          checkingFix: batchTaskSchema.nullable(),
          /**
           * The early run with a declared fix (`repairSet.fixes[].trial`) while it stands, failed
           * or passed included: the fix's task, when the run's commit was pushed (epoch ms) and
           * how its checks last read. `failed` while a failed check stands, even with others
           * still running; absent from an older home, which says only `checkingFix`.
           */
          fixRun: batchTaskSchema
            .extend({
              since: z.number(),
              outcome: z.enum(["running", "failed", "passed"]),
            })
            .nullable()
            .optional(),
        })
        .nullable(),
      leftOut: z.array(
        batchTaskSchema.extend({
          reason: z.string(),
          /** The change ahead it clashes with, by key. */
          aheadKey: z.string().nullable(),
          /** The open review, or repair assessment, of its task; null with none. */
          review: batchTaskSchema.nullable(),
          /**
           * The captain's approval of its task stands at a version newer than
           * the one left out, and its newest run waits on that version's
           * checks: it goes in line again once they pass.
           */
          rejoins: z.boolean(),
          /** An outside pull request that its kept approval merges alone (`BatchLeftOut.alone`). */
          alone: z.boolean(),
        }),
      ),
      finished: z.array(
        finishedBatchSchema.omit({ members: true, url: true, stopped: true }).extend({
          url: z.string().nullable(),
          /** Closed by the captain's Stop. */
          stopped: z.boolean().optional(),
          members: z.array(batchTaskSchema),
        }),
      ),
    }),
  ),
});
export type BatchesView = z.infer<typeof batchesViewSchema>;
export type BatchesRepoView = BatchesView["repos"][number];
/** The task repairing an open batch's hold, as `batches.list` gives it. */
export type BatchRepairView = NonNullable<NonNullable<BatchesRepoView["open"]>["repair"]>;
