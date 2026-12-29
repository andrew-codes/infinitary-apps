import type { MergeWay, MergeWays } from "@shared/batches";
import type { ForgeCheckState } from "@shared/checkSnapshot";
import type { ForgeKind } from "@shared/forge";
import { changeRequestHost } from "@shared/forgeKinds";
import type { ForgeProject } from "@shared/forges";
import type { PresentationDestination } from "@shared/presentationDestination";
import type { ProjectBlock } from "@shared/projectBlocks";
import type { ForgeApi } from "./api";
import type { ForgeAttachments } from "./attachments";
import type { ForgeContributions } from "./contributions";
import type { ForgeWorkflows, WorkflowJobList, WorkflowRun } from "./workflows";

/**
 * The forge seam (git integration PR 1.1, `docs/forge.md`): what the app
 * asks of the place a project lives - list the person's projects there,
 * read its default branch, open a proposed change, find the open one for a
 * branch, read its checks, put it in, close it, and name it - without the
 * rest of the core knowing which host answers. One `Forge` per repository;
 * `forgeFor` in `./index.ts` picks the implementation from the repository's
 * kind. The provider files live under `./providers/` and are fenced: only
 * this directory, its home wiring (`homeForges.ts`) among it, may import
 * one.
 *
 * The kinds answer:
 * - `github`: a pull request, its check runs and commit statuses, a merge at
 *   the checked head, over GitHub's REST API with the app's own GitHub
 *   sign-in (PR 1.2, `./signIns.ts`).
 * - `gitlab`: a merge request, the pipelines and jobs GitLab ran for its
 *   head, a squash merge at the checked head, over GitLab's REST API with
 *   the key the person made there.
 * - `bitbucket`: a pull request on Bitbucket Cloud, the build statuses on
 *   its head, a squash merge after reading the branch is still at the
 *   checked head, over Bitbucket's REST API with the person's API token.
 * - `git`: the
 *   working copy is SENT UP as its own branch; it has no checks, so it reads
 *   green with zero of them; putting it in fast-forwards the default branch
 *   onto the checked head and sends that up.
 * - `none`: nothing leaves this Mac. Putting work in is the local land that
 *   already exists (`WorkspaceService.landTaskWork`, reached through the
 *   local-only posture); this forge answers that there is nowhere to send a
 *   change.
 */

export type ForgeLocation = {
  kind: ForgeKind;
  /** Lower-case host name; null for a project on this Mac or a remote on its disk. */
  host: string | null;
  owner?: string;
  name?: string;
  /** The repository's working folder on this Mac: where git runs for it. */
  dir: string;
  /** A verified fork that supplies task branches while requests target this location. */
  source?: { id: number; fullName: string };
  /**
   * The project's account where it lives, by the host's permanent number
   * for it (`RepoView.forgeAccount`); absent while its host held one.
   */
  account?: string;
  /**
   * The sign-in every request goes through, by its key, for work with no
   * project (an integration row's calls); absent, the project's account
   * decides (`ForgeSignIns.keyServing`).
   */
  signIn?: string;
};

export type ForgeChange = {
  /** The host's own number for it (`#N` on GitHub, `!N` on GitLab); absent for a sent-up working copy. */
  number?: number;
  /** Where the person can open it; null where the host has no page for it. */
  url: string | null;
  branch: string;
  headSha: string;
  /** Source repository when the host reports it, including when the source is a fork. */
  headRepo?: string;
  /** Request title; at a contributor merge, the verified story supplies the squash title. */
  title?: string;
  /** A prerequisite publication remains a draft until final proof is reviewed. */
  draft?: boolean;
  /** Host body, retained for legacy delivery and reconciliation. */
  body?: string;
  /** A fork review publishes in a comment; the contributor’s own description is a separate reading. */
  contributorDescriptionHash?: string;
  /** An explicit commit subject can differ from the request title. */
  squashSubject?: string;
  /** Plain text from the verified saved story, never its rendered description. */
  squashMessage?: string;
  /** The branch the change targets, where the host names one (INF-1873). */
  base?: string;
};

/**
 * One check's state, normalised: `success`, `skipped` and a finished
 * `neutral` permit green, as GitHub's required checks pass on them; terminal
 * failures are red; anything still queued or running is `pending`. A check
 * a person must start (`ForgeCheck.manual`) holds green without being red; a
 * failure the project allows (`ForgeCheck.failureAllowed`) is `neutral`.
 */
export type { ForgeCheckState } from "@shared/checkSnapshot";
export { isRedCheckState } from "@shared/checkSnapshot";

/**
 * One check, with when the host says it started and finished (epoch ms),
 * where it says so: the checks cell counts from them (INF-587).
 */
export type ForgeCheck = {
  name: string;
  state: ForgeCheckState;
  startedAt?: number;
  finishedAt?: number;
  run?: number;
  workflow?: number;
  /** The name of the workflow `workflow` identifies, as the host keeps it. */
  workflowName?: string;
  event?: string;
  status?: string;
  conclusion?: string | null;
  allowFailure?: boolean;
  /**
   * A check that waits for a person to start it, such as a GitLab manual job
   * that blocks its pipeline: it holds the change, and nothing finishes on
   * its own (`@shared/checkSnapshot`'s `checkItemSchema`).
   */
  manual?: boolean;
  /**
   * A check a rule on the change's base branch requires that has not
   * reported at this version, such as one whose workflow cannot run while
   * Actions is off (#1939). It is also `manual`, which carries its hold
   * without a watch: nothing is running that could end it on its own.
   */
  expected?: boolean;
  /**
   * A `neutral` check that failed or was cancelled where its project allows
   * it to fail, such as a GitLab job with `allow_failure` or a GitHub job
   * with `continue-on-error`: it holds nothing, as the host's own pipeline
   * passes with it (`@shared/checkSnapshot`).
   */
  failureAllowed?: boolean;
  /**
   * A `pending` check its CI has not started: it waits in the CI's own
   * queue, such as a GitHub run a concurrency group holds, a GitLab job
   * `created`, `pending` or `waiting_for_resource`, or a Bitbucket pipeline
   * with no step running (`@shared/checkSnapshot`'s `checkItemSchema`).
   * `queuedAt` is when the CI took it (epoch ms); `startedAt` stays unset
   * until a machine starts it.
   */
  queued?: true;
  queuedAt?: number;
  /**
   * A row that sums up a whole run rather than one check of its own, such as
   * GitHub's unfinished workflow run or a GitLab pipeline beside its jobs:
   * its jobs are the checks, so nothing re-runs it by its name.
   */
  summary?: boolean;
  /**
   * A `pending` row for a workflow the version is expected to run and has no
   * run of yet (`awaitedWorkflows.ts`): the app's own marker, never a check
   * that ran.
   */
  awaited?: true;
  ref?: string;
  /** A commit status's description, as the host keeps it; the batch check's words. */
  detail?: string;
  /** A commit status's link; the batch check's is its batch's pull request. */
  link?: string;
};

/** A check's start and finish from the host's ISO times, leaving out any it lacks or garbles. */
export function checkTimes(
  started: string | null | undefined,
  finished: string | null | undefined,
): { startedAt?: number; finishedAt?: number } {
  const startedAt = started ? Date.parse(started) : Number.NaN;
  const finishedAt = finished ? Date.parse(finished) : Number.NaN;
  return {
    ...(Number.isFinite(startedAt) ? { startedAt } : {}),
    ...(Number.isFinite(finishedAt) ? { finishedAt } : {}),
  };
}

/** One run of a batched watch read. */
export type WatchedRun = { run: WorkflowRun; list: WorkflowJobList };

/** One version of a batched watch read: a change's checks there, or nothing when `checks` must read them. */
export type WatchedChecks = (change: ForgeChange) => Promise<ForgeChecks | undefined>;

export type ForgeOverall = "green" | "red" | "pending";

export type ForgeChecks = {
  complete?: boolean;
  /** A known read refusal, preserved with partial facts rather than hidden as running. */
  problem?: string;
  /** Legacy readers may supply this; the host never uses it as a verdict. */
  overall?: ForgeOverall;
  items: ForgeCheck[];
  /**
   * The host added its own "checks have not started yet" marker, not a real
   * check: the list was empty, or a pull request's own workflow runs are
   * not on the version yet. A head-bound absence declaration may waive only
   * this marker, never a check beside it that has not passed.
   */
  notStarted?: boolean;
};

/**
 * Whether the host would let a change merge now, in typed terms (GitHub's
 * `mergeable_state`, GitLab's `detailed_merge_status`): `clean` may merge; `conflict` is in conflict with
 * newer work; `behind` must be brought up to date first; `blocked` is held
 * by the branch's rules - a required review, a required check, another
 * protection; `computing` is the host still working it out; `draft` is a
 * draft. Anything the app cannot place reads `computing`, never `clean`.
 */
export type ForgeReadiness = "clean" | "conflict" | "behind" | "blocked" | "computing" | "draft";

/**
 * One comment on a pull request as the host lists it (docs/forge.md,
 * "Comments on a pull request"): who wrote it and where, never its words.
 * `story` marks the app's own story comment and `empty` a review with no
 * words of its own, such as a bare approval; neither wakes anyone.
 */
export type ForgePullComment = import("@shared/pullComments").PullCommentFact & {
  /** The review a line comment was sent in, when it was. */
  reviewId?: number;
  story?: true;
  empty?: true;
};

/** One of the app's own comments on a pull request, with its words: an id to rewrite or delete it by. */
export type ForgeComment = { id: number; body: string };

export type ForgePullOptions = { description?: true; recipients?: true };

/** One pull request (a merge request on GitLab) read by its number, whatever its state (FI3-304). */
export type ForgePull = {
  url?: string;
  number: number;
  state: "open" | "closed";
  merged: boolean;
  mergedSha?: string;
  /**
   * Where the branch it went into stood before a merge that moved it straight
   * to `mergedSha`, as `MergeAnswer.from` names it for a merge the app sends:
   * the merge brought in every commit `git rev-list mergedFrom..mergedSha`
   * names. Only with `mergedSha`, and only where the host's reading names it.
   */
  mergedFrom?: string;
  /** The host's last change time, including review activity, never a local guess. */
  updatedAt?: string;
  headSha: string;
  base: string;
  branch?: string;
  title?: string;
  /** Only requested by the fork story reader; ordinary status reads carry no description. */
  description?: string;
  /**
   * The source repository (`owner/name`, or GitLab's immutable project identity). Absent when
   * the host did not say, which a referenced merge treats as unproven.
   */
  headRepo?: string;
  /** Immutable host repository id, when supplied. */
  headRepoId?: number;
  /** Who opened it, where the host named both the account's id and its handle. */
  author?: import("@shared/mergeReview").PullAuthor;
  /**
   * A contributor's pull request whose author allows the project's
   * maintainers to push to its branch (GitHub's `maintainer_can_modify`).
   */
  maintainerCanModify?: true;
  readiness: ForgeReadiness;
  /**
   * Whether a person's review still holds it (docs/forge.md, "A review the
   * host requires"), read only for an open pull request its host does not
   * read clean; absent where the host has no reviews or it was not read. A
   * failed read is `unknown`, never `none`.
   */
  review?: import("@shared/pullReview").PullReview;
  /** Reviewers actually listed on readback, not the people eligible under branch rules. */
  requestedReviewers?: import("@shared/pullReview").PullReviewer[];
  mergeable?: boolean | null;
  mergeableState?: string;
  /**
   * Its host's merge names no version (`Forge.mergeNamesNoVersion`): an open
   * read after a merge was sent cannot show that nothing went in.
   */
  mergeNamesNoVersion?: true;
  /**
   * The host refused the read of the merge it took (`MergeAnswer.unconfirmed.mergeTask`)
   * in a way that may mean the merge failed or that the task is not this
   * pull request's, or no longer keeps that merge's result (`Forge.mergeTaskFailed`
   * answering null): it does not confirm either, so nothing is sent again.
   */
  mergeTaskRefused?: true;
  /**
   * The host's own word that the merge it took failed (`Forge.mergeTaskFailed`),
   * in its words: nothing went in, so that merge's outcome is known.
   */
  mergeTaskFailed?: string;
};

/**
 * Whether the signed-in person may skip a rule set, as GitHub says it
 * (`current_user_can_bypass`); null when GitHub did not say.
 */
export type ForgeBypass = "always" | "pull_requests_only" | "exempt" | "never" | null;

/** One active rule set holding a branch, read for this sign-in (FI3-1571 piece 2). */
export type ForgeRuleset = {
  id: number;
  name: string;
  bypass: ForgeBypass;
  /** The rule types it holds the branch to, in GitHub's names: `pull_request`, `required_status_checks`. */
  rules: string[];
  /** The merge methods its pull request rule allows, when it names any. */
  mergeMethods?: string[];
};

/**
 * A confirmed merge may omit its commit. A queue handoff is not a merge,
 * and an unconfirmed send may still land: neither is permission to retry.
 */
export type MergeAnswer = {
  unconfirmed?: { message: string; mergeTask?: string };
  sha?: string;
  /**
   * Where the branch work goes into stood before a merge that moved it
   * straight to `sha`, as a plain Git host's push, GitHub's rebase merge and
   * GitLab's fast-forward merge do. For a rebase the activity range can
   * include adjacent pushes, so only a matching suffix extends the credit.
   */
  from?: string;
  queued?: true;
  /**
   * The full source version the host says it merged. A fallback reading or
   * a merge that takes no version can name a different one from the request;
   * batch completion must not credit the requested version in its place.
   */
  mergedHead?: string;
};

/**
 * A merge past the rules as the host reports it: merged, failed (nothing
 * merged), or not finished when the app stopped reading - an outcome the
 * app does not know and never sends again.
 */
export type ForgeSkipMerge =
  | { status: "merged"; sha?: string }
  | { status: "failed"; message: string }
  | { status: "unknown"; message: string };

export type { ForgeProject } from "@shared/forges";

/**
 * What a host says of a sign-in and one project: it opens; an organization
 * stops it, as the host names it; the host hides it, or has none by that
 * name; or no answer says.
 */
export type ProjectReading =
  | { reads: "opens" }
  | { reads: "blocked"; block: ProjectBlock }
  | { reads: "hidden" }
  | { reads: "unknown" };

/**
 * Why a forge call failed, as a typed fact rather than words to match:
 * `transient` is a network or host hiccup worth a quiet retry; `sign-in` is
 * the host refusing who the app is (a 401); `permission` is the host
 * refusing what was asked (a 403); `not-found` and `refused` are the host's
 * verdict on the thing itself (a stale head, a change that cannot go in);
 * `unsupported` is a kind that has no such thing.
 */
export type ForgeFailure =
  | "transient"
  | "sign-in"
  | "permission"
  | "not-found"
  | "refused"
  | "unsupported";

// i18n-exempt: the operation inside the clients’ English write-error diagnostics, not the translated Activity note.
export const SEND_DRAFT_OPERATION = "sending the draft for review";

export class ForgeError extends Error {
  constructor(
    readonly failure: ForgeFailure,
    message: string,
    /** True when nothing was sent: the ask records refused, not unknown. */
    readonly beforeSend = false,
  ) {
    super(message);
    this.name = "ForgeError";
  }
}

/**
 * GitHub answered a read with a redirect to a repository by its number,
 * which is how it answers an address a repository moved or was renamed
 * from. The gateway follows no redirect; `path` is where it pointed,
 * relative to the API, for a caller that may read there itself.
 */
export class ForgeMovedError extends ForgeError {
  constructor(
    message: string,
    readonly path: string,
  ) {
    super("refused", message);
    this.name = "ForgeMovedError";
  }
}

/**
 * What a host read after it refused to open a change, so the refusal's words
 * rest on held facts rather than a guess (#1989). Only GitHub reads them.
 */
export type OpenRefusalFacts = {
  /** Whether the branch is on the repository the change reads it from. */
  branchThere: boolean;
  /** Whether the sign-in may push to the project; absent when unread. */
  canPush?: boolean;
  /** When it cannot push: its open pull requests in the project, drafts counted apart. */
  open?: { login: string; project: string; pulls: number; drafts: number };
};

/** A write's owner distinguishes a definite refusal from a response lost after sending. */
export class ForgeWriteError extends ForgeError {
  constructor(
    readonly outcome: "failed" | "uncertain",
    failure: ForgeFailure,
    message: string,
    readonly facts?: OpenRefusalFacts,
  ) {
    super(failure, message);
    this.name = "ForgeWriteError";
  }
}

/**
 * The host refused a call for its rate limit: the sign-in's hourly
 * allowance is spent (a 403 or 429 with no calls left), or GitHub's
 * secondary limit holds it (a 403 or 429 with calls left), with the time
 * the host said to call again: a wait on a fact the host gave, not a
 * verdict on what was asked. The host did nothing with the call. Its
 * failure stays `permission`, so a write is never retried as if nothing
 * happened; a timed read sends nothing before `resetAt` (INF-2149), and
 * one refused again waits longer each time (`hostWaitAfter`).
 */
export class ForgeAllowanceSpent extends ForgeError {
  constructor(
    /**
     * When the host said to call again, in epoch milliseconds: its reset or
     * retry-after, or a minute on when it named no time, GitHub's floor.
     */
    readonly resetAt: number,
    message: string,
  ) {
    super("permission", message);
    this.name = "ForgeAllowanceSpent";
  }
}

/**
 * The host refused a merge because the branch it merges into moved while it
 * merged (GitHub's 405 "Base branch was modified"): a fact about when the
 * request went out, not a verdict on the change. Its failure stays
 * `refused`, so nothing treats it as a hiccup; the merge reads the pull
 * request again and sends once more only where the host says it may merge.
 */
export class ForgeBaseMoved extends ForgeError {
  constructor(message: string) {
    super("refused", message);
    this.name = "ForgeBaseMoved";
  }
}

/**
 * The host answered that a branch does not exist there (`Forge.branchHead`):
 * the one failed read of a branch that says anything about the branch. Every
 * other failure is about the read, so a caller never takes one as a branch
 * that is gone (INF-17480). Its failure stays `refused`, the verdict a story
 * whose branch is not pushed yet was always refused with.
 */
export class ForgeBranchMissing extends ForgeError {
  constructor(place: string) {
    super(
      "refused",
      // i18n-exempt: an error's own words, handed on to `Error` by `ForgeError`
      `The story's branch has not been confirmed on ${place}. Push the reviewed version first.`,
    );
    this.name = "ForgeBranchMissing";
  }
}

/**
 * A merge the host took and has not confirmed: on a host whose merge names
 * no version, or one whose background merge's result could not be read,
 * such as GitHub's. An outcome not yet known, never sent again by a batch.
 * `mergeTask` is the host's own reference to that merge, when it gave one,
 * which a later read asks how it ended (`Forge.mergeTaskRefused`,
 * `Forge.mergeTaskFailed`).
 */
export function unconfirmedMerge(message: string, mergeTask?: string) {
  return { unconfirmed: { message, mergeTask } };
}

export function allowanceResetOf(caught: unknown): number | undefined {
  return caught instanceof ForgeAllowanceSpent ? caught.resetAt : undefined;
}

/**
 * GitHub's rate-limit page: with no time named, "wait for at least one
 * minute before retrying", and while the limit holds, "wait for an
 * exponentially increasing amount of time between retries".
 */
export const HOST_WAIT_FLOOR_MS = 60_000;
/**
 * The longest wait a repeated refusal grows to: the hourly allowance's own
 * window, so a host that answers again is read within the hour.
 */
const HOST_WAIT_CAP_MS = 60 * 60_000;

/**
 * How long a timed read waits after the host refused it for its rate
 * limit: a minute the first time, then double the last wait while the
 * host keeps refusing, up to an hour. The read waits until this long from
 * now or the host's own time (`ForgeAllowanceSpent.resetAt`), whichever is
 * later.
 */
export function hostWaitAfter(lastWait: number | undefined): number {
  return lastWait === undefined ? HOST_WAIT_FLOOR_MS : Math.min(lastWait * 2, HOST_WAIT_CAP_MS);
}

/** A change's own title, without the marker a host such as GitLab keeps in a draft's title (`Draft: `). */
export function changeTitle(kind: ForgeKind, change: ForgeChange): string | undefined {
  const prefix = changeRequestHost(kind)?.draftTitlePrefix;
  return prefix && change.draft && change.title?.startsWith(prefix)
    ? change.title.slice(prefix.length)
    : change.title;
}

export function isSignInForgeFailure(caught: unknown): boolean {
  return caught instanceof ForgeError && caught.failure === "sign-in";
}

/** A failure the caller may retry quietly: only a typed transient one. */
export function isTransientForgeFailure(caught: unknown): boolean {
  return caught instanceof ForgeError && caught.failure === "transient";
}

/**
 * The team queue's files a project still carries, by their paths, and the
 * default branch's rule that still requires the queue's status, in the
 * host's own name for it.
 */
export type TeamQueueLeftovers = { files: string[]; rule?: string };

/**
 * Which of a branch's open changes a lookup means. `base` is the pair a change opens on: only the
 * one onto that base is answered. `number` is a change already known: it is answered while it is
 * open, and once it is not, whichever other one is, so its reader compares the number it got.
 */
export type WhichChange = { base: string } | { number: number };

/** A change read before, looked up again among those open from its branch. */
export function whichIs(change: { number?: number }): WhichChange | undefined {
  return change.number === undefined ? undefined : { number: change.number };
}

/** The one of a branch's open changes, as the host listed them, that `which` means. */
export function whichOf<T>(
  open: readonly T[],
  which: WhichChange | undefined,
  facts: (listed: T) => { number: number | undefined; base: string | undefined },
): T | undefined {
  if (which && "base" in which) return open.find((listed) => facts(listed).base === which.base);
  const known = which && open.find((listed) => facts(listed).number === which.number);
  return known ?? open[0];
}

export interface Forge {
  readonly kind: ForgeKind;
  readonly host: string | null;
  /** The person's word for where the project lives ("GitHub", a host's address), or null. */
  readonly place: string | null;
  /**
   * Whether the host runs checks on a change that the app can read, and so
   * watch (`docs/forge.md`, "The check watch"). A kind without them reads
   * green with zero checks; the app watches nothing there and says so.
   */
  readonly hasChecks: boolean;
  /**
   * The host's merge takes no version to hold it to (Bitbucket Cloud), and
   * an owner's sign-in may merge past its rules. Every merge then reads the
   * pull request's own readiness first, and a merge request whose answer
   * never came is never sent again: only a read says how it ended.
   */
  readonly mergeNamesNoVersion?: true;
  /**
   * Whether the host refused the read of a merge it took and had not
   * confirmed (`MergeAnswer.unconfirmed.mergeTask`); false while it runs or
   * once it merged. A refusal is not proof the merge failed.
   */
  mergeTaskRefused?(number: number, task: string): Promise<boolean>;
  /**
   * The host's own word that a merge it took and had not confirmed
   * (`MergeAnswer.unconfirmed.mergeTask`) failed, in its words, as its merge
   * would have answered had the result been read in time: nothing went in.
   * Undefined while it runs and once it merged or went into a merge queue.
   * Null once the host no longer keeps that merge's result, such as GitHub
   * 24 hours after its last update: the reference says nothing more, as if
   * the host had given none.
   */
  mergeTaskFailed?(number: number, task: string): Promise<string | null | undefined>;
  /** The selected contributor change publishes its saved story in a comment. */
  readonly storyInComment?: boolean;
  /**
   * The line that opens a contributor change's story comment, from its
   * project's setting (docs/forge.md, "Disclosing AI assistance");
   * undefined posts none.
   */
  readonly storyDisclosure?: string;
  readonly workflows?: ForgeWorkflows;
  /**
   * The host's own words for why it has no runs, logs or release files,
   * where it keeps none of its own (Bitbucket Data Center, whose checks are
   * build statuses another service posts); said to a crewmate that asks
   * for one in place of the general refusal.
   */
  readonly noRunsWords?: string;
  /**
   * The sign-in its requests go through now, by its key
   * (`@shared/forgeAccounts`), or none: the project's account alone. A
   * kept write finds its connection by it (`IntegrationConnection.forgeSignIn`).
   */
  signInKey?: () => string | undefined;
  /**
   * That sign-in as one the person made: another account, or the same one
   * signed in again, reads differently though its key may not (`signInKey`).
   * What is kept from an answer for later reads is kept under it.
   */
  signInStamp?: () => string | undefined;
  /** Native evidence attachments, offered only on hosts qualified for publication. */
  readonly attachments?: ForgeAttachments;
  readonly contributions?: ForgeContributions;
  readonly api?: ForgeApi;
  /** Saved-story identity, also on hosts without native media or a description. */
  storyDestination?(): Promise<PresentationDestination>;
  /** The person's projects on this host, newest first. */
  listProjects(): Promise<ForgeProject[]>;
  /** What the host says stops its sign-in from opening this project; absent where a host names nothing of the kind. */
  projectAccess?(): Promise<ProjectReading>;
  /** Every project the sign-in lists, and whether that was all; absent where the host pages none. */
  listProjectsPaged?(): Promise<{ projects: ForgeProject[]; complete: boolean }>;
  /** One project by its exact owner/name, or null; absent where the host cannot look one up. */
  findProject?(fullName: string): Promise<ForgeProject | null>;
  defaultBranch(): Promise<string>;
  /**
   * Offer the branch as a proposed change; on a plain host this sends it up.
   * `base` names the branch it targets where the host takes one (INF-1873);
   * absent, the default branch. `source` names the ref this Mac holds the
   * branch at when not under its own name (INF-2490), for a host that is
   * sent the branch from here.
   */
  openChange(input: {
    branch: string;
    title: string;
    body: string;
    draft?: boolean;
    base?: string;
    source?: string;
  }): Promise<ForgeChange>;
  /**
   * Replace the description, a saved story or legacy words, only if its just-read body and code
   * version still match. A `title` goes in the same write, only if the just-read title still
   * matches too; it is the change's own title, and GitLab keeps a draft's marker before it.
   */
  updateChangeBody?(change: ForgeChange, body: string, title?: string): Promise<void>;
  /**
   * The pushed branch's version. A branch the host says is not there throws
   * `ForgeBranchMissing`; any other failed read keeps its own failure.
   */
  branchHead?(branch: string): Promise<string>;
  /**
   * The page that shows what the pushed branch adds to the branch work goes
   * into, for a change with no pull request of its own (INF-4196); absent
   * where the host has no such page.
   */
  branchPage?(branch: string, into?: string): Promise<string | null>;
  /**
   * Checks on the branch work goes into, and the commit they were read on
   * (INF-833 Fix 4). Absent where the host cannot read a branch's checks
   * apart from a proposed change; the close of the named task remains the
   * resume there.
   */
  branchChecks?(into?: string): Promise<{ sha: string; checks: ForgeChecks }>;
  /**
   * The open proposed change for a branch, or null when there is none. A host keeps one for each
   * base the branch goes onto (#354), so `which` says which of them is meant; without it, the
   * host's first. A host with no pull requests has one change for a branch and ignores it.
   */
  changeFor(branch: string, which?: WhichChange): Promise<ForgeChange | null>;
  /** Host-owned readiness transition for this version, never the public write gateway. */
  markReady?(change: ForgeChange, beforeSend: () => void): Promise<ForgeChange>;
  /**
   * The checks on `change.headSha`, the change's head version, read by the one
   * green rule; or, given `movedPast`, on another version an open repair was
   * declared at (INF-685). The change's own checks never start on a version it
   * has moved past, so that reading carries no marker of them not having
   * started (INF-988); a run on a branch still at that version may start there
   * yet (`branchesAt`, INF-1185).
   */
  checks(change: ForgeChange, movedPast?: string): Promise<ForgeChecks>;
  /**
   * The branches whose head is `sha` (INF-1185): the host starts a run - on a
   * push, or one dispatched on a branch - only at a branch's head, so a
   * version no branch is at gets no new check. Throws when it cannot say.
   * Absent where the host cannot list them.
   */
  branchesAt?(sha: string): Promise<string[]>;
  /**
   * Whether the host holds `sha` as that exact full commit id (INF-1184):
   * false when it holds no such commit, as for a mistyped, shortened or
   * unpushed id; throws when it cannot say. Absent where the host cannot
   * look a commit up.
   */
  holdsCommit?(sha: string): Promise<boolean>;
  /**
   * Put the change in, only while its head is still `headSha`. A host that
   * confirms the merge names its commit when known. A send that might
   * still land returns `unconfirmed` with the host's reference if available.
   * `queued` is a host whose branch has a merge queue of its own taking the
   * change into it instead (docs/forge.md, "The host's merge queue"): the
   * change is not merged, and the host merges or removes it later.
   */
  putIn(
    change: ForgeChange,
    headSha: string,
    /**
     * The merge the project allows, as read from where it lives right before
     * this call (`wayToSend` for a merge card's click, `mergeWayFor` for a
     * batch; docs/forge.md, "Batches of your own"): `rebase` and `merge` keep
     * each commit. Never assumed: undefined only where the host has no
     * `mergeWays` to read, and a host that has them refuses it.
     */
    way: MergeWay | undefined,
    /**
     * On a host whose merge names no version (`mergeNamesNoVersion`), runs
     * once as the merge request leaves, after every read before it; a throw
     * stops the request with nothing sent. Other hosts never run it, so
     * their caller runs its check before the call.
     */
    beforeSend?: () => void,
  ): Promise<MergeAnswer | undefined>;
  /**
   * Whether the host's own merge queue holds this change now. Read, never
   * written: a change the host removed from its queue is not sent again by
   * a retry. Absent on a host whose branches have no merge queue of their own.
   */
  inHostQueue?(number: number): Promise<boolean>;
  /**
   * The merges the project allows, from its own settings and its default
   * branch's rules, as the host answers them now.
   */
  mergeWays?(): Promise<MergeWays>;
  /**
   * What the project still carries of the team queue the app once shipped,
   * read on its default branch (docs/forge.md, "A project that still
   * carries the team queue's files"). Nothing in the app reads those files
   * now: the answer is for the one offer to remove them.
   */
  teamQueueLeftovers?(): Promise<TeamQueueLeftovers>;
  /**
   * Whether the project's checks read the review record the app writes at
   * the end of a story, from its default branch's check files (docs/forge.md,
   * "No-mistakes' attestation"). A read the host refuses answers false. Absent on a
   * host where the app writes no record.
   */
  checksReadRecord?(): Promise<boolean>;
  /** Delete a branch the app pushed; one already gone is not an error. */
  deleteBranch?(branch: string): Promise<void>;
  /**
   * Cancel the runs still queued or running at a closed change's version on its own
   * branch or for its pull request (docs/forge.md, "Batch controls"); a run that
   * finished meanwhile is left as it is. Every run is tried before
   * a refusal throws, naming how many the host refused.
   * Absent on a host whose checks the app cannot cancel, such as Bitbucket Data Center's
   * build statuses, which another service posts.
   */
  cancelChecks?(change: ForgeChange): Promise<void>;
  /**
   * The project's runs a machine runs now, repository-wide, whoever started
   * them, by id and version: GitHub's workflow runs `in_progress`, GitLab's
   * pipelines `running`, Bitbucket's pipelines in progress among its newest.
   * One page of the newest, which is enough to say whether any runs. The
   * check watch and run watch read it, once a tick per project and only
   * while a watched run waits in its CI's queue (docs/forge.md, "The check
   * watch"). Absent on a host whose runs the app cannot list.
   */
  runsRunning?(): Promise<{ id: number; head: string }[]>;
  /**
   * The runs of the project by their numbers, read together for a round
   * of watches (docs/forge.md, "Batched watch reads"): each with its latest
   * attempt's jobs, a failed one naming no step. A run the host leaves out
   * is not in the answer and is read by `workflows`; a rate limit throws.
   * Absent on a host that answers one run at a time.
   */
  watchedRuns?(ids: readonly number[]): Promise<Map<number, WatchedRun>>;
  /** The same for pushed versions: each one's checks, as `checks` reads them. */
  watchedChecks?(versions: readonly string[]): Promise<Map<string, WatchedChecks>>;
  /** Close a change with a note saying where its work went. */
  closeWithNote?(change: ForgeChange, note: string): Promise<void>;
  /**
   * Approve pull request `number` at version `head` with a review that says
   * nothing more, under the person's own sign-in: what an outside pull
   * request's author sees at the captain's click when it joins the next
   * batch (docs/forge.md, "An outside pull request in a batch"). Sent once;
   * the caller never repeats one whose outcome is unknown.
   */
  approveChange?(number: number, head: string): Promise<void>;
  /**
   * The pull request by its number, open or not, with whether it may merge
   * now: the pinned read a kept merge approval runs on. Absent on a kind
   * with no pull requests.
   */
  pull?(number: number, options?: ForgePullOptions): Promise<ForgePull>;
  /**
   * The pull request's comments, line comments and reviews changed at or
   * after `since` (the host's own time), or every one without it (docs/forge.md,
   * "Comments on a pull request"). Absent on a host the app reads no comments on.
   * A comment in `seen`, already read by an earlier reading, may be left out.
   */
  pullComments?(
    number: number,
    since?: string,
    seen?: ReadonlySet<number>,
  ): Promise<ForgePullComment[]>;
  /** The files one commit changes, for handing a batch's line comment to its change. */
  commitFiles?(sha: string): Promise<string[]>;
  /**
   * The comments on the pull request that the signed-in account wrote and
   * whose words open with `marker`, oldest first: the app's own comments
   * that carry a batch's stories past its description (docs/forge.md,
   * "Batches of your own"). Absent, with `writeComment` and
   * `deleteComment`, on a host the app writes no comments on.
   */
  ownComments?(number: number, marker: string): Promise<ForgeComment[]>;
  /** Post a comment on the pull request, or with `id` replace that comment's words. */
  writeComment?(number: number, body: string, id?: number): Promise<void>;
  /** Delete a comment on the pull request; one already gone is not an error. */
  deleteComment?(number: number, id: number): Promise<void>;
  /**
   * The active rule sets that hold `branch`, each with whether this sign-in
   * may skip it. GitHub only (FI3-1571 piece 2); absent elsewhere.
   */
  branchRules?(branch: string): Promise<ForgeRuleset[]>;
  /**
   * Whether the host's own rules ask for a person's approval before a change
   * merges into `branch` (docs/forge.md, "A project whose merges need a
   * review"): GitHub's rule sets with a required approval or code owner
   * review, GitLab's approval rules. False when no rule the app can read
   * asks for one; a failed read throws. Absent where the host has none.
   */
  reviewRequired?(branch: string): Promise<boolean>;
  /**
   * Merge the change with squash past the rules this sign-in may skip, only
   * while its head is still `headSha`, and read the result. Sent once and
   * never retried; only the captain's click on its card calls it.
   */
  putInSkippingRules?(change: ForgeChange, headSha: string): Promise<ForgeSkipMerge>;
  close(change: ForgeChange): Promise<void>;
  /** How the change is named on a surface: `#N`, `!N`, or the branch where it has no number. */
  label(change: ForgeChange): string;
  url(change: ForgeChange): string | null;
}

export { BATCH_CHECK, BATCH_WAITING_WORDS } from "@shared/batches";

/** A full commit id: 40 hexadecimal characters, or 64 in a SHA-256 repository. */
export function isFullCommitId(sha: string): boolean {
  return /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(sha);
}

/** A check state in a tool's words: `completed / <conclusion>`, or still running. */
export function describeCheckState(
  check: Pick<
    ForgeCheck,
    "state" | "manual" | "expected" | "failureAllowed" | "status" | "conclusion"
  >,
): string {
  // i18n-exempt: a tool's words, served to the crew
  if (check.expected) return "expected / required by a rule on the base branch, not reported";
  if (check.manual) return "manual / waiting for a person to start it";
  if (check.failureAllowed) {
    // GitHub says how a check ended in its conclusion, GitLab in its status.
    const how = check.conclusion ?? check.status;
    const ended = how ? `${how}, ` : "";
    return `completed / ${ended}allowed to fail, so it holds nothing`;
  }
  return check.state === "pending" ? "in_progress / -" : `completed / ${check.state}`;
}
