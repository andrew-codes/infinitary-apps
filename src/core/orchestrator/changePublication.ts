import { existsSync } from "node:fs";
import type {
  ChangePresentation,
  OpenChangeInput,
  StagedChangePresentation,
} from "@shared/changePresentation";
import { contributesUpstream } from "@shared/contributions";
import { forgeOf, hasChangeRequests } from "@shared/forge";
import { overridePasses, softHoldWords } from "@shared/holds";
import {
  hostedPresentation,
  type LocalPresentationDestination,
  type PresentationDestination,
} from "@shared/presentationDestination";
import { deliveryForRecord, opensPullRequest, type RepoView, reviewGateOn } from "@shared/repos";
import { effectiveTaskPolicies } from "@shared/taskPolicies";
import { branchWorkGoesInto } from "@shared/workingBranch";
import { appTool } from "../axi/appToolWords";
import { commitSubject, replacedWords } from "../batches/commitWords";
import { BatchTurnDropped } from "../batches/turns";
import {
  AttachmentUploadError,
  allowanceResetOf,
  CONTRIBUTION_DELIVERY_WORDS,
  changeTitle,
  contributionCredit,
  type Forge,
  type ForgeChange,
  ForgeError,
  ForgeWriteError,
  isForkReview,
  isSignInForgeFailure,
  PresentationAroundError,
  presentationLines,
  uncreditedCommitWords,
  whichIs,
} from "../forge";
import { noteStep } from "../session/requestLimit";
import { currentChange, storyNeverSent } from "../storage/changeProjection";
import type { TaskRecord } from "../storage/taskRecords";
import { earlyPublication, unresolvedPublication } from "../tasks/liveValidation";
import { reviewDiffBase } from "../workspace/changeReading";
import { git, gitFailure, renamedFrom } from "../workspace/git";
import { checkLocalMergeTree, LocalMergeConflict, landingBranch } from "../workspace/localLand";
import { checkedOutRefFor } from "../workspace/workspaceService";
import type { ChangeChecks } from "./changeChecks";
import {
  type ChangeContext,
  type ChangeDeliveryOptions,
  changeWords,
  crewSignInText,
  type Located,
  numberLabel,
  reviewOf,
} from "./changeContext";
import type { StartingCommit } from "./changePresentations";
import type { DraftReadiness } from "./draftReadiness";
import { mergedAheadWords, mergedStory } from "./mergedStory";
import { asSentence, openLimitWords, refusedOpenWords } from "./openRefusalWords";
import { publicationRepo } from "./publicationRepo";
import { carryPassedReview, sameFilesOf, taskChangeReader } from "./reviewCarry";
import { batchSquash } from "./storySquash";

/**
 * The branch the task's working copy has checked out, read where the task
 * runs: on a computer that runs work, what that computer reports, and the
 * task's own branch when it cannot say; here, the folder's own checkout.
 * Undefined for a detached checkout or a task with no working copy.
 */
export async function checkedOutBranch(
  options: Pick<ChangeDeliveryOptions, "checkedOut">,
  record: TaskRecord,
): Promise<string | undefined> {
  if (record.deviceId) {
    const there = await options.checkedOut?.(record.id);
    return there ? (there.branch ?? undefined) : record.branch;
  }
  if (!record.worktreeDir) return undefined;
  const branch = (
    await git(record.worktreeDir, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "")
  ).trim();
  return branch && branch !== "HEAD" ? branch : undefined;
}

/**
 * A task's change offered where the project lives: its saved change story
 * prepared and published, and the change opened - in the task's own project
 * or another the app manages - for the checks and the merge to read.
 */
/**
 * The steps open_change names as it goes (`noteStep`), beside a media upload's and a batch
 * write's own, so a stall says where it is.
 */
// i18n-exempt: steps served to the crew
const OPEN_STEPS = {
  contribution: "preparing the contribution",
  branch: "reading the branch",
  pull: "reading the pull request",
  confirming: "confirming the story",
  publishing: "publishing the story",
  opening: "opening or updating the pull request",
} as const;

/** What open_change answers for a change that joins this person's batch instead of opening a pull request. */
export const BATCH_OPEN_WORDS = {
  confirmed: (branch: string) =>
    `Confirmed the story on the pushed branch ${branch}. This project merges approved changes together, as one batch pull request, so this change opens no pull request of its own: its story is published on its batch's pull request once the change is approved. Read its checks with ${appTool("check_change")}, which reads the checks the project runs on the pushed branch; if the project runs none there, declare that with ${appTool("check_change")} absentChecks after the local gate. That declaration covers this branch only: the batch pull request runs the project's pull request checks and merges once they pass. Then show the merge card: the captain's click on it, or the task's autonomy, puts this version in line for the project's next batch, where it merges as one commit of its own. If the rest of your work needs this merged first, list it in the story's afterMerge and end this task with the merge card.`,
  around:
    "This change has no pull request of its own: it merges in this project's batch, so there are no words around its story to change. Pass presentation alone.",
  /** A confirm that restarts a passed early run with the same files (INF-8069 / INF-9435). */
  // i18n-exempt: served to the crewmate in open_change's answer, never shown to a person
  replacesPassedTrial: (head: string, cause: "words" | "version" = "words", version?: string) =>
    cause === "version"
      ? `Note: this restarts the passed early run at ${head} with the same files, because it confirms a new commit instead of ${version ?? "the earlier version"}. Keeping the earlier commit keeps that passed run.`
      : `Note: this restarts the passed early run at ${head} with the same files, because its commit message changed. Keeping the earlier squash subject and body keeps that passed run.`,
  /** A confirm of a held batch's fix that starts no early run, with why (`Batches.revise`). */
  // i18n-exempt: served to the crewmate in open_change's answer, never shown to a person
  noRun: (why: string) => `Note: the held batch starts no early run with this version: ${why}.`,
  /** Said before a story is confirmed, while the earlier words can still be kept (#1080). */
  // i18n-exempt: served to the crewmate in prepare_change's answer, never shown to a person
  willRestartChecks: (earlier: string) =>
    `Note: this story changes the commit message of a change its batch already carries, so confirming it starts the batch's checks again for every change in it. Keeping the earlier message avoids that: prepare the story again with squash set to the earlier subject, "${earlier}", and the earlier body. The title and the rest of the story can still change.`,
  /** Said once a confirmed story's new commit words restart them. */
  // i18n-exempt: served to the crewmate in open_change's and show_merge_card's answers, never shown to a person
  restartsChecks:
    "Note: this story's new commit message starts the batch's checks again for every change in it. Keeping the earlier squash subject and body in a later story avoids another restart.",
  /** A branch renamed from the task's own, which would open a pull request that merges alone (INF-7081). */
  // i18n-exempt: served to the crewmate in open_change's and show_merge_card's answers, never shown to a person
  renamed: (own: string, renamed: string) =>
    `Nothing was published: this project merges approved changes together, as one batch pull request, and a change joins its batch only from its task's own branch, ${own}. ${renamed} was renamed from it, so it would open a pull request of its own that merges alone. Keep the task's branch name: rename it back and push it under that name (git branch -m ${own}, then git push -u origin ${own}). If you pushed ${renamed}, delete it there (git push origin --delete ${renamed}). Its story stays with the branch it was prepared on, so pass the story again.`,
  /** A branch other than the task's own that the task never adopted as its rebuild, named or not (INF-11915, INF-10458). */
  // i18n-exempt: served to the crewmate in open_change's and show_merge_card's answers, never shown to a person
  undeclared: (own: string, branch: string) =>
    `Nothing was published: this project merges approved changes together, as one batch pull request, and a change joins its batch only from its task's own branch, ${own}. ${branch} is not it, so it would open a pull request of its own that merges alone. If you rebuilt this task's work on ${branch}, declare it with ${appTool("check_change")} rebuild, which makes it the task's own branch, then publish again. A stacked change onto another task's branch passes ${appTool("open_change")} base. Any other pull request of its own in this project is the captain's choice: report it to the first mate instead of publishing. Its story stays with the branch it was prepared on, so pass the story again.`,
  /** The branch work goes into could not be read, so a base naming it cannot be told from a stacked change's. */
  // i18n-exempt: served to the crewmate in open_change's answer, never shown to a person
  workBranchUnread: (base: string, why: string) =>
    `Nothing was published: this project merges approved changes together, as one batch pull request, and only a stacked change onto a branch other than the one work goes into opens a pull request of its own. The branch work goes into could not be read to compare with base ${base}: ${why}. Call ${appTool("open_change")} again once it can be read.`,
} as const;

/**
 * What `open_change`'s answer to a story confirmed on `branch` adds about its batch's checks and
 * a held batch's early run, for a merge card that confirms the story itself and says so in its own
 * words.
 */
export function batchConfirmNotes(answer: string, branch: string): string | undefined {
  const confirmed = `${BATCH_OPEN_WORDS.confirmed(branch)}\n\n`;
  return answer.startsWith(confirmed) ? answer.slice(confirmed.length) : undefined;
}

/**
 * What a task that merges locally is told when its working copy has another
 * branch checked out than the task's own (#1119): the local merge lands only
 * the task's own branch (`landTaskWork`), so a story kept for another branch
 * never reaches its merge card, and the version checked is not the one landed.
 */
export const LOCAL_BRANCH_WORDS = {
  // i18n-exempt: served to the crewmate in check_change's, prepare_change's, show_merge_card's and emit_card's answers, never shown to a person
  elsewhere: (own: string, checkedOut: string) =>
    `This task merges locally, and its local merge lands only the task's own branch, ${own}, but the working copy has ${checkedOut} checked out. If this task's work now lives on ${checkedOut}, declare it with ${appTool("check_change")} rebuild, which makes ${checkedOut} the task's own branch, then prepare its story again with ${appTool("prepare_change")}. Otherwise check out ${own}.`,
  // i18n-exempt: served to the crewmate in prepare_change's answer, never shown to a person
  prepare: (own: string, checkedOut: string) =>
    `No story was saved. ${LOCAL_BRANCH_WORDS.elsewhere(own, checkedOut)}`,
  // i18n-exempt: served to the crewmate in show_merge_card's answer, never shown to a person
  card: (own: string, checkedOut: string, passed: boolean) =>
    `No merge card was shown${passed ? ", and the story words you passed were not saved" : ""}. ${LOCAL_BRANCH_WORDS.elsewhere(own, checkedOut)}`,
} as const;

/**
 * What Careful work is told when it gives a short story: its reader and the
 * captain judge it from the full one, with a row per live scenario.
 */
export const CAREFUL_STORY_WORDS = (base?: string) =>
  // i18n-exempt: served to the crewmate in show_merge_card's and prepare_change's answers, never shown to a person
  `This task is Careful, so its story keeps the full form: pass story in ${appTool("prepare_change")}'s whole shape, with a validation row for each recorded scenario${base ? `, and keep its base ${base}` : ""}. The short story was not used.`;

function reconciledMessage(forge: Forge, change: ForgeChange): string {
  return `Recorded the squash message for ${changeWords(forge, change)} at the current reading. No public text or merge approval changed.`;
}

export class ChangePublication {
  private readonly options: ChangeDeliveryOptions;

  constructor(
    private readonly context: ChangeContext,
    private readonly checks: ChangeChecks,
    private readonly readiness: DraftReadiness,
  ) {
    this.options = context.options;
  }

  /**
   * The crewmate's prepare_change: the change story saved for the change on
   * the branch the working copy has checked out, for open_change to publish
   * and the completion card to show. Nothing is uploaded and no card shown.
   */
  async preparePresentation(taskId: string, staged: StagedChangePresentation): Promise<string> {
    return (await this.prepareStory(taskId, staged)).said;
  }

  /**
   * prepare_change's work, typed for show_merge_card: the revision saved, or
   * only the words when nothing was saved, with why a runbook's section
   * for a host record falls back (`recordFallbackWords`). `reuseSame` answers the newest
   * revision for the same words at the same version instead of adding one.
   */
  async prepareStory(
    taskId: string,
    given: StagedChangePresentation,
    how: { reuseSame?: boolean } = {},
  ): Promise<{ revision?: number; said: string; fallback?: string }> {
    const said = (text: string) => ({ said: text });
    let staged = given;
    try {
      if (given.brief) {
        if (this.takesFullStory(taskId)) return said(CAREFUL_STORY_WORDS());
        staged = await this.fromItsStart(taskId, given);
      }
      const fork = this.options.tasks.get(taskId)?.delivery?.checkTarget;
      if (!fork || !isForkReview(fork)) {
        const contribution = await this.options.prepareContribution?.(taskId);
        if (contribution) return said(contribution);
      }
      const local = this.localStoryDestination(taskId);
      if (local) {
        if (!this.options.presentations) return said("Saved change stories are unavailable.");
        const elsewhere = await this.localBranchElsewhere(taskId);
        if (elsewhere) return said(LOCAL_BRANCH_WORDS.prepare(elsewhere.own, elsewhere.checkedOut));
        await this.checkLocalMerge(taskId, await this.presentationHead(taskId));
        const revision = await this.options.presentations.prepare(taskId, staged, local, how);
        const fallback = await this.options.presentations.recordFallbackWords(taskId, revision);
        return {
          revision,
          ...(fallback ? { fallback } : {}),
          said: `Prepared presentation ${revision} for ${staged.head}. Nothing was uploaded and no card was shown. This work merges locally: pass presentation: ${revision} to ${appTool("emit_card")}; no ${appTool("open_change")} or host sign-in is needed.${fallback ? ` ${fallback}` : ""}`,
        };
      }
      // A story is prepared for the task's own project; a change opened in
      // another managed project carries its body instead (INF-2510).
      const located = this.context.locate(
        taskId,
        "open",
        fork && isForkReview(fork) ? "current" : "own",
      );
      if ("said" in located) return said(located.said);
      if (!this.options.presentations) return said("Saved change stories are unavailable.");
      try {
        // The story is for the change on the branch the working copy has
        // checked out; each change keeps its own (INF-2490).
        const current = currentChange(located.record.delivery, located.branch);
        const branch = (await this.presentationBranch(taskId)) ?? current.branch;
        const ledger = this.options.tasks.delivery.changePresentation(taskId, branch);
        // Only a pull request still open for the branch predates saved stories;
        // a recorded one that has closed is forgotten, as for any new task.
        if (
          !ledger &&
          !(fork && isForkReview(fork)) &&
          hasChangeRequests(located.forge.kind) &&
          (await located.forge.changeFor(branch))
        )
          return said(
            `This pull request predates saved stories and will not be rewritten into one. To replace its description, pass body to ${appTool("open_change")}.`,
          );
        const merged =
          branch === located.record.branch
            ? await this.mergedBeforeStories(
                ledger,
                this.context.savedOwnNumber(located),
                located.forge,
              )
            : undefined;
        if (merged) return said(merged);
        const repo = located.repo;
        const origin = repo ? publicationRepo(located.record, repo).origin : null;
        const revision = await this.options.presentations.prepare(taskId, staged, located.forge, {
          ...how,
          ...(repo && origin
            ? {
                approvedAddress: {
                  origin,
                  current: () => this.context.approvedOrigin(taskId) === origin,
                  recover:
                    !repo.contribution &&
                    !located.record.delivery?.publicationOrigin &&
                    !(fork && isForkReview(fork)),
                },
              }
            : {}),
        });
        const saved = this.options.tasks.delivery
          .changePresentation(taskId, branch)
          ?.revisions.find((entry) => entry.revision === revision);
        const destination = saved?.destination;
        const fallback = await this.options.presentations.recordFallbackWords(taskId, revision);
        const restarts =
          saved && !(fork && isForkReview(fork))
            ? this.willRestartChecks(located, branch, saved)
            : undefined;
        return {
          revision,
          ...(fallback ? { fallback } : {}),
          said: `Prepared presentation ${revision} for ${staged.head}. ${destination ? `${storyAudience(destination)} ` : ""}No file was uploaded and no card was shown. Pass presentation: ${revision} to ${appTool("open_change")} after review and pushing; pass the same current published revision to ${appTool("emit_card")} after checks pass.${fallback ? ` ${fallback}` : ""}${restarts ? ` ${restarts}` : ""}`,
        };
      } catch (caught) {
        if (isSignInForgeFailure(caught))
          return said(
            crewSignInText(this.context.signInFact(located.forge, located.record.repoId)),
          );
        return said(
          `Could not prepare the change story: ${caught instanceof Error ? caught.message : String(caught)}`,
        );
      }
    } catch (caught) {
      return said(
        `Could not prepare the change story: ${caught instanceof Error ? caught.message : String(caught)}`,
      );
    } finally {
      await this.options.presentations?.discardStaged(taskId, staged);
    }
  }

  /** Whether the task's change keeps the full story form (docs/forge.md, "The short story"). */
  takesFullStory(taskId: string): boolean {
    const record = this.options.tasks.get(taskId);
    return !!record && this.options.tasks.policiesOf(record)?.rigor.value === "reviewed";
  }

  /**
   * A short story from the commit its change started from. The crewmate's
   * working copy measured that against the default branch; only the home
   * knows an earlier revision's base, the approved version this task was
   * built on and the project's working branch.
   */
  private async fromItsStart(
    taskId: string,
    staged: StagedChangePresentation,
  ): Promise<StagedChangePresentation> {
    const base = await this.shortStoryBase(taskId, staged);
    if (base === staged.base) return staged;
    return {
      ...staged,
      base,
      views: staged.views.map((view) => ({
        ...view,
        before: view.before.map((media) =>
          media.captureHead === staged.base ? { ...media, captureHead: base } : media,
        ),
      })),
    };
  }

  private async shortStoryBase(taskId: string, staged: StagedChangePresentation): Promise<string> {
    const { base, head } = staged;
    // The branch's own first base stands for every later revision (`ChangePresentations.prepare`).
    const branch = await this.presentationBranch(taskId).catch(() => undefined);
    const first = this.options.tasks.delivery
      .changePresentation(taskId, branch)
      ?.revisions.at(-1)?.base;
    if (first && (await this.startingCommit(taskId, first, head)) !== "missing") return first;
    const record = this.options.tasks.get(taskId);
    // Once the branch work goes into holds the approved version, the
    // measured base is past it and is the truer start.
    const builtOn = this.options.tasks.graph.startedOn(record)?.head;
    if (
      builtOn &&
      (await this.startingCommit(taskId, builtOn, head)) === "descends" &&
      (await this.startingCommit(taskId, base, builtOn)) === "descends"
    )
      return builtOn;
    const repo = record?.repoId ? this.options.repos.get(record.repoId) : undefined;
    const goesInto = branchWorkGoesInto(record, repo);
    if (!repo || !goesInto) return base;
    const measured = await reviewDiffBase(repo.path, undefined, goesInto)
      .then((onto) => git(repo.path, ["merge-base", onto, head]))
      .catch(() => "");
    return measured.trim() || base;
  }

  /**
   * What prepare_change says when confirming `story` would start its batch's checks again for its
   * commit words alone. A change with a pull request of its own, an outside contributor's
   * included, publishes there, and its batch keeps the words it was approved with.
   */
  private willRestartChecks(
    located: Located,
    branch: string,
    story: ChangePresentation,
  ): string | undefined {
    const { record } = located;
    const repo = branch === record.branch ? this.context.ownBatch(record.id, "own") : undefined;
    if (!repo || !story.squash || this.context.savedOwnNumber(located) !== undefined)
      return undefined;
    const batches = this.context.batches?.record(repo.id);
    const change = { taskId: record.id, head: story.head, ...batchSquash(story) };
    const earlier = batches && replacedWords(batches, change);
    return earlier && BATCH_OPEN_WORDS.willRestartChecks(commitSubject(earlier));
  }

  /**
   * The pull request a task recorded before saved stories, merged outside the
   * app: nothing more is opened for it, as for a merged published story. One
   * closed without merging is forgotten and the task starts a story.
   */
  private async mergedBeforeStories(
    story: { published?: unknown; reconciled?: unknown } | undefined,
    number: number | undefined,
    forge: Forge,
  ): Promise<string | undefined> {
    // Once a story is published or reconciled, #N is the story's own pull
    // request and its own stops decide. A failed read reaches the caller's
    // catch, so the check fails closed.
    if (story?.published || story?.reconciled) return undefined;
    if (number === undefined) return undefined;
    const pull = await this.context.pullOf(forge, number);
    return pull.merged
      ? `${numberLabel(forge, pull.number)} was merged outside the app. Nothing more is opened for it; close this task or start a new one.`
      : undefined;
  }

  async presentationHead(taskId: string): Promise<string> {
    const record = this.options.tasks.get(taskId);
    if (!record?.branch) throw new Error("The task has no committed branch.");
    let dir = record.worktreeDir;
    if (record.deviceId) {
      // A working copy there reads its own checkout (INF-2490): another
      // branch the crewmate checked out answers its commit there.
      const there = await this.options.checkedOut?.(taskId);
      if (there && there.branch !== record.branch) return there.head;
      dir = (await this.options.bringBranchHome?.(taskId, true)) ?? "";
    } else if (dir && (await git(dir, ["status", "--porcelain", "--untracked-files=no"])).trim()) {
      throw new Error(
        "Commit the task's changes before preparing or publishing its demonstrated version.",
      );
    }
    if (!dir) throw new Error("The current code version is unavailable.");
    // Here the demonstrated version is the commit the working copy has
    // checked out: the task's own branch, or an existing branch or another
    // change the crewmate checked out to deliver (INF-2184, INF-2490).
    return git(dir, ["rev-parse", `${record.deviceId ? record.branch : "HEAD"}^{commit}`]);
  }

  /**
   * Whether a story's starting commit is a commit in the project that `head`
   * descends from, read in the project's own folder: a working copy here
   * shares its commits, and a branch from another computer arrives there
   * (`presentationHead`). Where `head` is not there, nothing is judged.
   */
  async startingCommit(taskId: string, base: string, head: string): Promise<StartingCommit> {
    const record = this.options.tasks.get(taskId);
    if (!record) return "unread";
    let dir: string;
    try {
      dir = this.context.projectDir(record.repoId, record.repoDir);
    } catch {
      return "unread";
    }
    const commit = (sha: string) =>
      git(dir, ["cat-file", "-e", `${sha}^{commit}`]).then(
        () => true,
        () => false,
      );
    if (!(await commit(head))) return "unread";
    if (!(await commit(base))) return "missing";
    return git(dir, ["merge-base", "--is-ancestor", base, head]).then(
      () => "descends" as const,
      () => "unrelated" as const,
    );
  }

  /**
   * With "current" (the default), a selected contributor review supplies its
   * branch. "own" ignores that review, as a named-project publication needs.
   * Otherwise the branch the working copy has checked out, whose change a
   * story is prepared for (INF-2184, INF-2490): the task's own, or an existing
   * branch the crewmate checked out to deliver, on this Mac or on the
   * computer that runs the task. Undefined - the current change - with no
   * branch checked out. A computer that cannot say delivers the task's own.
   */
  async presentationBranch(
    taskId: string,
    target: "current" | "own" = "current",
  ): Promise<string | undefined> {
    const record = this.options.tasks.get(taskId);
    const selected = record?.delivery?.checkTarget;
    if (target === "current" && selected && isForkReview(selected)) return selected.branch;
    return record ? checkedOutBranch(this.options, record) : undefined;
  }

  /**
   * The refusal for publishing `branch`, another than the task's own, in a
   * project that merges in batches of the person's own: a change joins its
   * batch only from the task's own branch, so any other would open a pull
   * request that merges alone (INF-10458's pull request of its own).
   * - Renamed from the task's own (INF-7081): rename it back. The rename is
   *   read where the task runs, from the branch's own log: here for any
   *   branch, on another computer for the one checked out there.
   * - Otherwise, unless it is the selected pull request's: declare it
   *   rebuilt with check_change, which makes it the task's own
   *   (docs/forge.md, "A rebuild on a new branch"). Naming it with
   *   open_change branch passes nothing; only a stacked change's base does,
   *   and the caller checks that before asking.
   */
  async batchBranchRefusal(taskId: string, branch: string): Promise<string | undefined> {
    const record = this.options.tasks.get(taskId);
    const own = record?.branch;
    if (!record || !own || branch === own || !this.context.ownBatch(taskId, "own"))
      return undefined;
    let former: readonly string[] | undefined;
    if (record.deviceId) {
      const there = await this.options.checkedOut?.(taskId).catch(() => null);
      former = there?.branch === branch ? there.renamedFrom : undefined;
    } else if (record.worktreeDir) former = await renamedFrom(record.worktreeDir, branch);
    if (former?.includes(own)) return BATCH_OPEN_WORDS.renamed(own, branch);
    if (record.delivery?.checkTarget?.branch === branch) return undefined;
    return BATCH_OPEN_WORDS.undeclared(own, branch);
  }

  /** Delivery, not the presence of an origin, decides whether a story reaches a host. */
  localStoryDestination(taskId: string): LocalPresentationDestination | undefined {
    const record = this.options.tasks.get(taskId);
    if (!record) throw new Error("The task no longer exists.");
    const repo = record.repoId ? this.options.repos.get(record.repoId) : undefined;
    if (record.repoId && !repo) throw new Error("The task's project is no longer registered.");
    if (deliveryForRecord(record, repo?.delivery, repo) !== "local-only") return undefined;
    return { kind: "local", project: record.repoId ?? record.repoDir };
  }

  /**
   * A task that merges locally whose working copy has another branch checked
   * out than the task's own, read where the task runs (`checkedOutBranch`).
   * Undefined for a task whose delivery opens a pull request, a detached
   * checkout and a working copy that cannot be read.
   */
  async localBranchElsewhere(
    taskId: string,
  ): Promise<{ own: string; checkedOut: string } | undefined> {
    const record = this.options.tasks.get(taskId);
    const own = record?.branch;
    if (!record || !own || !this.localStoryDestination(taskId)) return undefined;
    const checkedOut = await checkedOutBranch(this.options, record).catch(() => undefined);
    return checkedOut && checkedOut !== own ? { own, checkedOut } : undefined;
  }

  async checkLocalMerge(taskId: string, head: string): Promise<void> {
    const record = this.options.tasks.get(taskId);
    if (!record?.branch) return;
    const previous = record.delivery?.localConflict;
    if (previous?.head === head) throw new LocalMergeConflict(previous);
    const repo = record.repoId ? this.options.repos.get(record.repoId) : undefined;
    // presentationHead brought a placed branch home before this read.
    const dir = this.context.projectDir(record.repoId, record.repoDir);
    const into = await landingBranch(dir, branchWorkGoesInto(record, repo));
    if (!into) throw new Error("Check out the landing branch before showing the merge card.");
    const target = await git(dir, ["rev-parse", `refs/heads/${into}^{commit}`]);
    await checkLocalMergeTree(dir, into, target, head);
  }

  /**
   * The local story's committed version, checked before its merge card shows
   * and again before the local merge. The version read is the working copy's
   * checkout while the merge lands the task's own branch, so another branch
   * checked out refuses, naming both.
   */
  async validateLocalStory(taskId: string): Promise<string> {
    const destination = this.localStoryDestination(taskId);
    if (!destination || !this.options.presentations)
      throw new Error("The local story cannot be checked.");
    const elsewhere = await this.localBranchElsewhere(taskId);
    if (elsewhere)
      throw new Error(LOCAL_BRANCH_WORDS.elsewhere(elsewhere.own, elsewhere.checkedOut));
    const head = await this.presentationHead(taskId);
    if (overridePasses(this.options.tasks.get(taskId)?.delivery, "story", head)) return head;
    return this.options.presentations.assertLocal(taskId, destination);
  }

  async completionPresentation(taskId: string, revision: number, selectedRequest?: number) {
    if (this.localStoryDestination(taskId)) {
      if (!this.options.presentations) throw new Error("Saved change stories are unavailable.");
      const head = await this.validateLocalStory(taskId);
      await this.checkLocalMerge(taskId, head);
      return {
        ...(await this.options.presentations.completion(taskId, revision, head)),
        revision,
      };
    }
    const located = this.context.locate(taskId);
    if ("said" in located) throw new Error(located.said);
    if (!this.options.presentations) throw new Error("Saved change stories are unavailable.");
    const target = located.record.delivery?.checkTarget;
    const fork = target && isForkReview(target) ? target : undefined;
    const forge = fork
      ? this.context.contributorForge(taskId, located.forge, fork, located.repo)
      : located.forge;
    // Own changes follow the checked-out branch; a fork review stays bound to its numbered request.
    const selected = currentChange(located.record.delivery, located.branch);
    const checkedOut = await this.presentationBranch(taskId).catch(() => undefined);
    if (
      selectedRequest !== undefined &&
      (target?.number !== selectedRequest || (checkedOut && checkedOut !== target.branch))
    )
      // i18n-exempt: a tool refusal served to the crewmate
      throw new Error(
        "The selected pull request or checkout changed before its card could be shown. Read the request again.",
      );
    const branch = fork?.branch ?? checkedOut ?? selected.branch;
    // A change that joins a batch of this person's own has no pull request:
    // its story is confirmed on its pushed branch (docs/forge.md, "Batches of your own").
    const change =
      (fork || selectedRequest !== undefined
        ? await forge.changeFor(
            branch,
            selectedRequest !== undefined ? { number: selectedRequest } : undefined,
          )
        : await this.context.openRequest(forge, located.record, branch)) ??
      (!fork && branch === located.record.branch && this.context.ownBatch(taskId)
        ? await this.context.pushedBranch(
            located.forge,
            branch,
            located.record.delivery,
            branchWorkGoesInto(located.record, located.repo),
          )
        : null);
    if (selectedRequest !== undefined && change && change.number !== selectedRequest)
      // i18n-exempt: a tool refusal served to the crewmate
      throw new Error("The checkout names a different pull request now. No merge card was shown.");
    if (!change) {
      // The story's pull request merged outside the app (INF-3799), a
      // reviewed fork's too (INF-18750): its merge card shows the story it
      // merged with, and closes the task.
      const merged = await mergedStory(this.options.tasks, taskId, forge, branch);
      if (merged && "refused" in merged) throw new Error(merged.refused);
      if (merged) {
        if (revision !== merged.revision && revision !== merged.refreshOf)
          throw new Error(
            `${numberLabel(forge, merged.pull.number)} was merged outside the app with story revision ${merged.revision}: show its merge card with presentation ${merged.revision}.`,
          );
        const completion = await this.options.presentations.completion(
          taskId,
          merged.revision,
          merged.pull.headSha,
          branch,
          merged.pull.number,
          (committed) => mergedAheadWords(forge, merged.pull, committed),
        );
        return { ...completion, revision: merged.revision };
      }
      if (fork) throw new Error("The story's pull request is not open.");
      const elsewhere = this.currentStoryWords(taskId, checkedOut);
      throw new Error(
        `The story's pull request is not open: no open pull request was found for ${branch}${checkedOut ? ", the branch the working copy has checked out" : ""}. ${elsewhere ?? `Publish its story with ${appTool("open_change")}, which opens one.`}`,
      );
    }
    // INF-2509: a pull request that moved past its published story shows it
    // republished at the pushed version, with the same words.
    const shown = await this.options.presentations.atPushedVersion(
      taskId,
      revision,
      change,
      forge,
      this.context.attestsAt(taskId),
    );
    const current =
      shown === revision
        ? change
        : await forge.changeFor(change.branch, whichIs(change)).then((read) => {
            if (!read || read.number !== change.number || read.headSha !== change.headSha)
              throw new Error("The pull request changed while its story was republished.");
            return read;
          });
    await this.options.presentations.assertPublished(taskId, current, forge, shown);
    const completion = await this.options.presentations.completion(
      taskId,
      shown,
      current.headSha,
      current.branch,
      current.number,
    );
    // The merge card merges the task's current change: the change whose
    // story it shows becomes current, as open_change makes it (INF-3717).
    if (!fork && branch !== selected.branch) {
      if (branch === located.record.branch)
        this.options.tasks.delivery.selectOwnChange(taskId, {
          ...(current.number !== undefined ? { number: current.number } : {}),
          headSha: current.headSha,
          ...(current.base ? { base: current.base } : {}),
        });
      else await this.selectOpened(located.record, forge, current, undefined);
      this.checks.noteChange(taskId, { change: current, forge });
    }
    return { ...completion, revision: shown };
  }

  /**
   * The crewmate's open_change (git integration PR 1.2): offer the task's
   * branch as a proposed change where the project lives - a pull request
   * on GitHub (the crewmate has pushed the branch), the branch sent up on a
   * plain host (the forge pushes it). A change already open for the branch
   * is answered, not opened twice, and a body replaces its description when
   * that is not a saved story (`redescribe`). Recorded like a reading's change:
   * `pr_opened` on the timeline, the label and link on the delivery facts.
   */
  async open(taskId: string, input: OpenChangeInput, selectedRequest?: number): Promise<string> {
    const selected = this.options.tasks.get(taskId)?.delivery?.checkTarget;
    if (
      selected &&
      isForkReview(selected) &&
      input.repository === undefined &&
      (input.branch === undefined || input.branch === selected.branch)
    ) {
      const located = this.context.locate(taskId, "open");
      if ("said" in located) return located.said;
      noteStep(OPEN_STEPS.publishing);
      try {
        if (
          !this.options.presentations ||
          input.presentation === undefined ||
          input.body !== undefined
        )
          return `Prepare the contributor review story with ${appTool("prepare_change")}, then pass presentation to ${appTool("open_change")}. The contributor's description stays unchanged.`;
        if (input.base !== undefined && input.base !== selected.base)
          return "The reviewed contributor change keeps its destination branch.";
        const forge = this.context.contributorForge(taskId, located.forge, selected, located.repo);
        const change = await this.options.presentations.publish(
          taskId,
          input.presentation,
          forge,
          selected.branch,
          input.title,
          "passed",
          input.recovery,
          input.around,
        );
        if (input.recovery?.squash) return reconciledMessage(forge, change);
        await this.checks.run(taskId, "crewmate");
        return `Published the crew's story in a comment on ${numberLabel(forge, selected.number)}. The contributor's description is unchanged. ${change.url ?? ""}`;
      } catch (caught) {
        if (isSignInForgeFailure(caught))
          return crewSignInText(this.context.signInFact(located.forge, located.record.repoId));
        return `Could not publish the contributor review story: ${caught instanceof Error ? caught.message : String(caught)}`;
      }
    }
    noteStep(OPEN_STEPS.contribution);
    const contribution = await this.options.prepareContribution?.(taskId);
    if (contribution) return contribution;
    noteStep(OPEN_STEPS.branch);
    const located = this.context.locate(taskId, "open", "own");
    if ("said" in located) return located.said;
    const { record, forge } = located;
    if (input.repository !== undefined) {
      const named = this.projectNamed(record, input.repository);
      if ("said" in named) return named.said;
      if (!named.own) return this.openElsewhere(record, named.repo, input);
    }
    // INF-2184: an existing branch the crewmate names opens as it is, at
    // its own head. Named none, it is the branch the working copy has
    // checked out, whose change prepare_change saved the story for and the
    // merge card shows (INF-3717 piece 1); the task's own with none.
    const branch =
      input.branch?.trim() ||
      ((await this.presentationBranch(taskId, "own").catch(() => undefined)) ?? located.branch);
    const own = branch === record.branch;
    const base = input.base?.trim() || undefined;
    // A stacked change opens a pull request of its own whatever its branch is
    // called; for another branch than the task's own, in a project that merges
    // in batches, a base that is the branch work goes into stacks nothing, and
    // a failed read of that branch refuses rather than counting as stacked.
    let stacked = Boolean(base);
    if (!own && base && this.context.ownBatch(taskId, "own"))
      try {
        stacked = base !== (await this.context.workBranch(located.repo, forge, record));
      } catch (caught) {
        if (isSignInForgeFailure(caught))
          return this.openFailure(record, forge, located.repo, caught);
        return BATCH_OPEN_WORDS.workBranchUnread(
          base,
          caught instanceof Error ? caught.message : String(caught),
        );
      }
    if (!own && !stacked) {
      const refused = await this.batchBranchRefusal(taskId, branch);
      if (refused) return refused;
    }
    try {
      if (own) await this.context.branchHome(record);
      // Where this Mac's git reads the branch: by its name, or another
      // branch from the computer that runs the task at the task's own ref
      // for it (INF-2490).
      const read = own || !record.deviceId ? branch : await this.otherBranchHome(record, branch);
      const batched = own && !base ? this.context.ownBatch(taskId, "own") : undefined;
      const dir = this.context.projectDir(record.repoId, record.repoDir);
      // One branch can be open onto several bases (#354): a named base is that pair's request
      // alone, and with none named the call is for the one the task already has.
      const known =
        selectedRequest !== undefined
          ? { number: selectedRequest }
          : this.context.namedRequest(record, branch);
      noteStep(OPEN_STEPS.pull);
      const existing = await forge.changeFor(branch, base ? { base } : known);
      if (selectedRequest !== undefined && existing?.number !== selectedRequest)
        // i18n-exempt: a tool refusal served to the crewmate
        return `The selected ${numberLabel(forge, selectedRequest)} is not the open request for ${branch}. No replacement will be opened.`;
      const onto = base ? { base } : await this.openRequestBase(record, forge, branch, existing);
      if ("said" in onto) return onto.said;

      const current = this.options.tasks.get(taskId);
      const policy =
        current &&
        effectiveTaskPolicies(
          current,
          current.repoId ? this.options.repos.get(current.repoId) : undefined,
        );
      if (!current || !policy || !opensPullRequest(policy.delivery.value))
        return "Cannot open the change: its delivery policy changed. Read the current task record.";
      let prerequisite: string | undefined;
      let validationHead: string | undefined;
      if (
        !existing &&
        current.repoId &&
        unresolvedPublication(current.delivery?.liveValidation, {
          repoId: current.repoId,
          branch,
        })
      )
        return "The earlier prerequisite publication has an unknown outcome. Reconcile it before another publication; a missing result does not prove it failed.";
      // A task with a review or a live-validation record carries it to the
      // version being opened, at any care: the care's name holds nothing
      // here, and a task with neither record has nothing to read. The
      // version is read where the range was checked: the project's folder,
      // where a branch from another computer came home.
      if (current.delivery?.reviewVerdict || current.delivery?.liveValidation) {
        const head = existing?.headSha ?? (await git(dir, ["rev-parse", read]));
        await carryPassedReview({
          tasks: this.options.tasks,
          taskId,
          record: current,
          repoDir: dir,
          head,
          read: taskChangeReader(this.options, current),
        });
        validationHead = head;
        this.options.tasks.delivery.recordChangeEvidence(taskId, { validationHead: head });
        const early =
          earlyPublication(
            current.delivery?.liveValidation,
            head,
            Boolean(existing),
            current.repoId ? { repoId: current.repoId, branch } : undefined,
          ) ??
          (existing
            ? current.delivery?.liveValidation?.permissions.find(
                (item) =>
                  item.request.kind === "effect" &&
                  item.request.prerequisitePublication &&
                  item.request.head === head &&
                  item.request.publication?.repoId === current.repoId &&
                  item.request.publication.branch === branch &&
                  ["started", "unknown", "succeeded"].includes(item.state),
              )
            : undefined);
        if (
          early?.request.kind === "effect" &&
          early.request.publication?.repoId === current.repoId &&
          early.request.publication.branch === branch
        )
          prerequisite = early.request.id;
      }
      // INF-3995: a story prepared for the branch the working copy has
      // checked out goes with an existing branch named at its very version.
      let carried = "";
      if (
        input.branch?.trim() &&
        input.presentation !== undefined &&
        input.body === undefined &&
        this.options.presentations &&
        !(selected && isForkReview(selected))
      ) {
        const carry = await this.carryStory(
          taskId,
          branch,
          input.presentation,
          existing,
          forge,
          () => git(dir, ["rev-parse", read]),
        );
        if ("said" in carry) return carry.said;
        carried = carry.words;
      }
      const presentations = this.options.presentations;
      // The story of the change on this branch: each change keeps its own (INF-2490).
      const ledger = this.options.tasks.delivery.changePresentation(taskId, branch);
      if (own && !existing && presentations && hasChangeRequests(forge.kind)) {
        // The slot names the own pull request only while no other change is
        // selected; the selection moves only once this call succeeds.
        const merged = await this.mergedBeforeStories(
          ledger,
          this.context.savedOwnNumber(located),
          forge,
        );
        if (merged) return merged;
      }
      // The captain's override on the saved story lets this task open its
      // pull request with a body; the default stays as he chose.
      const storyPassed =
        input.presentation === undefined &&
        current.delivery?.override?.holds.includes("story") === true &&
        overridePasses(
          current.delivery,
          "story",
          existing?.headSha ?? (await git(dir, ["rev-parse", read])),
        );
      // prepare_change saves no story while the branch has a request open from before saved
      // stories, so a request onto another base takes its description as body too.
      const beforeStories =
        base !== undefined &&
        !existing &&
        !ledger &&
        input.body !== undefined &&
        hasChangeRequests(forge.kind) &&
        (await forge.changeFor(branch)) !== null;
      const usesStory =
        presentations &&
        (forge.storyDestination || forge.attachments) &&
        (!hasChangeRequests(forge.kind) || !existing || ledger) &&
        !beforeStories &&
        !storyPassed;
      if (usesStory && (input.presentation === undefined || input.body !== undefined))
        return `Prepare the current change story with ${appTool("prepare_change")}, then pass its presentation revision, not body. Native media hosts confirm every selected attachment before publication; other description hosts receive text only. A plain branch keeps its story on the merge card. To change only the words around a published story, pass around. ${softHoldWords("story", "crewmate")}`;
      if (!usesStory && input.presentation !== undefined)
        return "This host or existing pull request does not use saved change stories. Keep its existing delivery.";
      if (input.recovery?.squash && (!usesStory || !existing || input.around || input.record))
        return "Reconcile a squash only on its existing published story; send no description edits or review record with it.";
      if (!usesStory && (input.around !== undefined || input.record))
        return "This pull request does not carry a saved story, so around and record have nothing to work on; pass body to replace its description.";
      if (
        input.around &&
        presentationLines(input.around.from) === presentationLines(input.around.to)
      )
        return "Nothing was sent: around.to is the same as around.from.";
      if (!usesStory && !existing && input.body === undefined)
        return "The pull request description is missing.";
      const beginPublication = (head: string) => {
        if (!validationHead || (prerequisite && existing)) return;
        const latest = this.options.tasks.get(taskId);
        if (
          head !== validationHead ||
          latest?.repoId !== current.repoId ||
          latest.branch !== record.branch
        )
          throw new Error(
            "The publication changed; nothing was sent. Read its current version and permission.",
          );
        if (!prerequisite) return;
        // The transition rechecks the current approval, code clearance and
        // scenario. For saved stories this runs after their preflight, before
        // any attachment leaves the computer, not before a possibly long read.
        this.options.tasks.delivery.recordLiveValidation(
          taskId,
          {
            kind: "effect-state",
            request: prerequisite,
            state: "started",
            evidence: "The approved prerequisite draft publication passed its execution gate.",
          },
          // The approval is tied to the branch this call publishes, which may not be the record's.
          { head, ...(current.repoId ? { publication: { repoId: current.repoId, branch } } : {}) },
        );
        this.options.tasks.delivery.recordLiveValidation(
          taskId,
          {
            kind: "effect-state",
            request: prerequisite,
            state: "unknown",
            evidence:
              "The approved prerequisite publication is being sent; read the host before any repeat.",
          },
          { head },
        );
      };
      // A project that gets batches of its own opens no pull request for a
      // change: its story is confirmed on the pushed branch and published on
      // its batch's pull request (docs/forge.md, "Batches of your own"). A
      // change that already has a pull request, targets another branch or
      // publishes a draft for its validation keeps its own.
      const batchRoute = batched && !existing && usesStory && !prerequisite;
      noteStep(OPEN_STEPS.branch);
      // The route determines which commit range this change carries:
      // a held batch's fix from its held version only where its batch carries it as its own
      // difference; any other route opens a pull request that merges the branch whole.
      const range = await this.context.checkRange(
        record,
        branch,
        forge,
        read,
        batchRoute ? taskId : undefined,
        // An explicit or stacked base, else the open pull request's, is the branch the change
        // goes onto, so its range starts there.
        onto.base,
      );
      // A contribution opens whatever its commits credit, as the captain chose for this
      // check ("warn"); its card and this answer say how many credit nobody.
      const credit =
        contributesUpstream(current.delivery?.contribution) && range.rangeBase
          ? await contributionCredit(range.dir, range.rangeBase, read)
          : undefined;
      if (batchRoute) {
        if (input.around) return BATCH_OPEN_WORDS.around;
        const before = this.options.tasks.delivery.changePresentation(taskId, branch)?.completion;
        noteStep(OPEN_STEPS.confirming);
        const confirmed = await presentations.confirmBranch(
          taskId,
          input.presentation as number,
          forge,
          branch,
          input.title,
          validationHead ? { beforePublish: beginPublication } : undefined,
        );
        // The confirmed branch becomes current as an opened pull request does below, so the
        // checks, the merge card's offer and its approval act on it, not on a selected one.
        if (this.options.tasks.get(taskId)?.delivery?.checkTarget)
          this.options.tasks.delivery.selectOwnChange(taskId, {
            ...confirmed,
            url: forge.url(confirmed) ?? null,
          });
        this.checks.noteChange(record.id, { change: confirmed, forge });
        // A story revised under a kept approval: the change keeps its
        // place in line or in its batch, which takes the story's words.
        // A held batch's declared fix also starts the batch's own checks with it.
        const revised = await this.context.batches
          ?.revise(
            batched.id,
            {
              taskId,
              branch,
              head: confirmed.headSha,
              ...presentations.batchCommit(taskId, branch, confirmed.headSha),
            },
            sameFilesOf(this.options.tasks.get(taskId)?.delivery),
          )
          .catch(async (caught: unknown) => {
            // The batch never took the story, so it is not confirmed: the line keeps its words.
            if (caught instanceof BatchTurnDropped)
              await presentations.unconfirmBranch(taskId, branch, before);
            throw caught;
          });
        const replaced = revised?.replacedPassedTrial;
        const notes = [
          ...(replaced
            ? [
                BATCH_OPEN_WORDS.replacesPassedTrial(
                  replaced.head,
                  replaced.cause,
                  replaced.version,
                ),
              ]
            : revised?.restartsChecks
              ? [BATCH_OPEN_WORDS.restartsChecks]
              : []),
          ...(revised?.noRun ? [BATCH_OPEN_WORDS.noRun(revised.noRun)] : []),
        ];
        return [BATCH_OPEN_WORDS.confirmed(branch), ...notes].join("\n\n");
      }
      // A project whose merges need a review gets the crew's own pull request
      // as a draft, so no teammate is asked before the captain's click
      // (docs/forge.md, "A project whose merges need a review"). Its record is
      // kept the moment the host answers the opening, before the story's
      // read-back can fail. An opening whose answer never came kept no number,
      // and an update always names one, so a draft found under such a story
      // is this opening's and gets its record once the story is reconciled.
      const unansweredOpening =
        existing?.draft === true &&
        ledger?.publication !== undefined &&
        ledger.publication.state !== "confirmed" &&
        ledger.publication.number === undefined &&
        !ledger.published;
      const reviewDraft =
        own &&
        (!existing || unansweredOpening) &&
        !prerequisite &&
        !contributesUpstream(current.delivery?.contribution) &&
        hasChangeRequests(forge.kind) &&
        (await this.reviewGated(current, located.repo, forge, base));
      const keepReviewDraft = (opened: ForgeChange) => {
        if (opened.number !== undefined)
          this.options.tasks.delivery.recordChangeEvidence(taskId, {
            reviewDraft: { number: opened.number, draft: opened.draft === true },
          });
      };
      let change: ForgeChange;
      let described = "";
      noteStep(usesStory ? OPEN_STEPS.publishing : OPEN_STEPS.opening);
      if (usesStory) {
        change = await presentations.publish(
          taskId,
          input.presentation as number,
          forge,
          branch,
          input.title,
          current.delivery?.ci === "green" && current.delivery.headSha === existing?.headSha
            ? "passed"
            : "pending",
          input.recovery,
          input.around,
          {
            ...(validationHead
              ? {
                  beforePublish: beginPublication,
                  attests: this.context.attestsAt(taskId),
                  ...(prerequisite && !existing ? { draft: hasChangeRequests(forge.kind) } : {}),
                }
              : {}),
            ...(reviewDraft ? { draft: true, opened: keepReviewDraft } : {}),
            ...(selectedRequest !== undefined ? { selectedRequest } : {}),
            ...(base ? { onto: { base, number: existing?.number } } : {}),
            ...(known ? { known: known.number } : {}),
            base:
              input.base?.trim() ||
              (await this.context.workBranch(located.repo, forge, located.record)),
            ...(input.record ? { record: true } : {}),
            ...(located.repo ? { branchOrigin: () => this.context.approvedOrigin(taskId) } : {}),
            ...(read === branch ? {} : { source: read }),
          },
        );
        if (input.recovery?.squash) return reconciledMessage(forge, change);
        const place = forge.place ?? "the project's host";
        // INF-717: a renamed change says its new title, the story's.
        const renamed =
          existing && changeTitle(forge.kind, change) !== changeTitle(forge.kind, existing);
        described = [
          carried,
          input.around
            ? `Changed the words around the story: ${place} shows them, and the story is as published.`
            : "",
          renamed ? `Its title now reads "${changeTitle(forge.kind, change)}", the story's.` : "",
        ]
          .filter(Boolean)
          .join(" ");
      } else if (existing) {
        ({ change, said: described } = await this.redescribe(forge, branch, existing, input));
      } else {
        beginPublication(validationHead ?? "");
        change = await forge.openChange({
          branch,
          title: input.title,
          body: input.body ?? "",
          base:
            input.base?.trim() ||
            (await this.context.workBranch(located.repo, forge, located.record)),
          ...(read === branch ? {} : { source: read }),
          ...((prerequisite && hasChangeRequests(forge.kind)) || reviewDraft
            ? { draft: true }
            : {}),
        });
        if (!hasChangeRequests(forge.kind)) described = keepsNoDescription(forge);
      }
      if (
        prerequisite &&
        ["started", "unknown"].includes(
          this.options.tasks
            .get(taskId)
            ?.delivery?.liveValidation?.permissions.find((item) => item.request.id === prerequisite)
            ?.state ?? "",
        )
      )
        this.options.tasks.delivery.recordLiveValidation(
          taskId,
          {
            kind: "effect-state",
            request: prerequisite,
            state: "succeeded",
            evidence: `The host confirmed ${changeWords(forge, change)}.`,
          },
          { head: validationHead ?? "" },
        );
      change = await this.readiness.readyPrerequisite(record.id, forge, change);
      if (reviewDraft) keepReviewDraft(change);
      const origin = this.context.approvedOrigin(taskId);
      if (
        own &&
        !prerequisite &&
        !reviewDraft &&
        selectedRequest === undefined &&
        origin &&
        !contributesUpstream(current.delivery?.contribution) &&
        change.number !== undefined &&
        change.url &&
        change.branch === record.branch
      ) {
        this.options.tasks.delivery.recordChangeEvidence(taskId, {
          ownPublishedPull: {
            origin,
            branch: change.branch,
            number: change.number,
            head: change.headSha,
            url: change.url,
          },
        });
      }
      // The change it opened or answered becomes current only once it is
      // there: a refused call leaves the current change as it was (INF-3717).
      if (own && this.options.tasks.get(taskId)?.delivery?.checkTarget)
        this.options.tasks.delivery.selectOwnChange(taskId, {
          ...change,
          url: forge.url(change) ?? null,
        });
      else if (!own) await this.selectOpened(record, forge, change, base);
      this.checks.noteChange(record.id, { change, forge });
      if (credit)
        this.options.tasks.delivery.recordChangeEvidence(taskId, { contributionCredit: credit });
      const next = [
        credit?.uncredited ? uncreditedCommitWords(credit) : "",
        contributesUpstream(current.delivery?.contribution)
          ? CONTRIBUTION_DELIVERY_WORDS
          : `Read its checks with ${appTool("check_change")}. If the rest of your work needs this merged first, list it in the story's afterMerge and end this task with the merge card after the checks pass.`,
        this.readiness.readinessProblem(taskId, change),
      ]
        .filter(Boolean)
        .join(" ");
      const said = described ? ` ${described}` : "";
      return existing
        ? `A pull request for ${branch} is already open: ${changeWords(forge, change)}.${said} ${next}`
        : `Opened ${changeWords(forge, change)} for ${branch}.${said} ${next}`;
    } catch (caught) {
      return this.openFailure(record, forge, located.repo, caught);
    }
  }

  /**
   * Whether the project's merges need a review: its record, or else its
   * host's rules for the branch the change merges into, which the project
   * then keeps. A read that fails opens the pull request ready, as before.
   */
  private async reviewGated(
    record: TaskRecord,
    repo: RepoView | undefined,
    forge: Forge,
    base: string | undefined,
  ): Promise<boolean> {
    if (!repo || repo.kind === "personal") return false;
    const kept = this.options.repos.get(repo.id)?.reviewGate;
    if (kept) return kept.state === "on";
    if (!forge.reviewRequired) return false;
    try {
      const branch = base?.trim() || (await this.context.workBranch(repo, forge, record));
      if (!branch || !(await forge.reviewRequired(branch))) return false;
    } catch (caught) {
      if (isSignInForgeFailure(caught)) throw caught;
      return false;
    }
    // The project as it stands once the reads answered: a switch the person
    // set while they ran wins over the rules.
    return reviewGateOn(
      this.options.repos.recordReviewGate(repo.id, {
        at: this.context.now(),
        from: "rules",
        ...(record.key ? { task: record.key } : {}),
      }),
    );
  }

  /**
   * Where a call that names no base measures its commits from, once a pull request is open for
   * the branch (#1176): that pull request's own base, as its merge measures it, and the call
   * writes to that pull request. The host is asked for the one the task names (`namedRequest`)
   * and may hold others from the same branch (#354), so where it answers another while a named
   * one is still open, the call stops rather than measure or write the wrong one. With none
   * open, the branch work goes into decides.
   */
  private async openRequestBase(
    record: TaskRecord,
    forge: Forge,
    branch: string,
    open: ForgeChange | null,
  ): Promise<{ base?: string } | { said: string }> {
    if (!open) return {};
    const answered = { ...(open.base ? { base: open.base } : {}) };
    const current = currentChange(record.delivery, record.branch);
    const ledger = this.options.tasks.delivery.changePresentation(record.id, branch);
    const named = new Set(
      [
        current.branch === branch ? current.number : undefined,
        ledger?.published?.number,
        ledger?.reconciled?.number,
      ].filter((number) => number !== undefined),
    );
    if (open.number === undefined || named.size === 0 || named.has(open.number) || !forge.pull)
      return answered;
    for (const number of named) {
      const pull = await forge.pull(number);
      if (pull.state === "open" && !pull.merged && (pull.branch ?? branch) === branch)
        // i18n-exempt: a tool refusal served to the crewmate
        return {
          said: `${branch} has more than one open request: ${forge.place ?? "the project's host"} answered ${numberLabel(forge, open.number)} onto ${open.base ?? "its base"}, and this task's ${numberLabel(forge, number)} onto ${pull.base} is still open. Nothing was published: with no base named, the call measures and writes to the request the host answers. Close the one that is not this change's where the project lives, then call again.`,
        };
    }
    return answered;
  }

  /**
   * open_change naming an existing branch that keeps no story of its own
   * (INF-3995): the story prepare_change saved for the branch the working
   * copy has checked out - the current change's with none - goes with it
   * when the crewmate names that story's newest revision, nothing of it was
   * sent anywhere, and it was prepared at the very commit the named branch
   * is at where the project lives. Otherwise the answer names the fact that
   * does not hold. A pull request open before saved stories keeps its own
   * delivery.
   */
  private async carryStory(
    taskId: string,
    branch: string,
    revision: number,
    existing: ForgeChange | null,
    forge: Forge,
    readHere: () => Promise<string>,
  ): Promise<{ words: string } | { said: string }> {
    const tasks = this.options.tasks;
    const record = tasks.get(taskId);
    if (!record || tasks.delivery.changePresentation(taskId, branch)) return { words: "" };
    if (existing && hasChangeRequests(forge.kind)) return { words: "" };
    const checkedOut = await this.presentationBranch(taskId).catch(() => undefined);
    const from = checkedOut ?? currentChange(record.delivery, record.branch).branch;
    if (from === branch) return { words: "" };
    const where = `${from}, ${checkedOut ? "the branch the working copy has checked out" : "the task's current change"}`;
    const ledger = tasks.delivery.changePresentation(taskId, from);
    const story = ledger?.revisions.at(-1);
    if (!ledger || !story)
      return {
        said: `${branch} has no prepared story, and neither has ${where}. ${checkOutWords(branch)} and prepare its story there with ${appTool("prepare_change")}.`,
      };
    if (story.revision !== revision)
      return {
        said: `Use the newest prepared story revision: the newest for ${where}, is revision ${story.revision}, not ${revision}.`,
      };
    if (!storyNeverSent(ledger))
      return {
        said: `${where}, keeps a story already sent where the project lives, so the story stays with that change. ${checkOutWords(branch)} and prepare its own story there with ${appTool("prepare_change")}.`,
      };
    // Where the project lives when its host can say, else as this Mac reads it.
    const at =
      existing?.headSha ??
      (forge.branchHead ? await forge.branchHead(branch).catch(() => undefined) : undefined) ??
      (await readHere().catch(() => undefined));
    if (at !== story.head)
      return {
        said: `Story revision ${revision} was prepared for ${where}, at ${story.head}, and ${branch} is ${at ? `at ${at}` : "not pushed where the project lives"}. A story goes with a named branch only at the version it was prepared for: ${lowerFirst(checkOutWords(branch))} and prepare its story there with ${appTool("prepare_change")}.`,
      };
    tasks.delivery.carryChangePresentation(taskId, from, branch);
    return {
      words: `Story revision ${revision}, prepared for ${from} at this version, now belongs to ${branch}.${checkedOut ? ` Its merge card follows the branch the working copy has checked out: ${lowerFirst(checkOutWords(branch))} before showing it.` : ""}`,
    };
  }

  /**
   * The words that say how to show the current change's merge card while
   * the working copy has another branch checked out (INF-3995): undefined
   * unless the current change is another branch of this project that keeps
   * a story.
   */
  currentStoryWords(taskId: string, checkedOut: string | undefined): string | undefined {
    const target = this.options.tasks.get(taskId)?.delivery?.checkTarget;
    if (
      !checkedOut ||
      !target ||
      isForkReview(target) ||
      target.repoId ||
      target.branch === checkedOut
    )
      return undefined;
    const story = this.options.tasks.delivery
      .changePresentation(taskId, target.branch)
      ?.revisions.at(-1);
    if (!story) return undefined;
    return `${target.branch}, the task's current change, keeps story revision ${story.revision}; its merge card follows the branch the working copy has checked out. ${checkOutWords(target.branch)}, then show its merge card.`;
  }

  /**
   * open_change in another project the app manages (INF-2510): the crewmate
   * pushed a branch to where that project lives. The host reads the branch
   * into that project's folder, verifies its history there, and opens the
   * change with the crewmate's description through that project's host. The
   * change becomes the task's current one, so check_change and the merge
   * read and act on it there. It carries no saved story: prepare_change
   * prepares the task's own project's.
   */
  private async openElsewhere(
    record: TaskRecord,
    repo: RepoView,
    input: OpenChangeInput,
  ): Promise<string> {
    const forge = this.options.forgeFor(repo, repo.path);
    if (!hasChangeRequests(forge.kind))
      return `Cannot open the change in ${repo.name}: ${forge.place ?? "where it lives"} has no pull requests, so the app opens no change there for another project's task.`;
    const branch = input.branch?.trim();
    if (!branch)
      return `Name the branch you pushed to ${repo.name} with branch: a change in another project opens from its own pushed branch.`;
    if (branch === record.branch)
      return `Cannot open the change in ${repo.name} from ${branch}: that name is this task's own branch. Push the work there under another branch name, then name it with branch.`;
    if (
      input.presentation !== undefined ||
      input.around !== undefined ||
      input.recovery !== undefined
    )
      return "A change in another project carries no saved story: pass body as its description, without presentation, around or recovery.";
    if (!existsSync(repo.path)) return `${repo.name}'s folder is gone; cannot open a change there.`;
    try {
      await this.validateElsewhere(record.id, repo, branch, forge);
      const base = input.base?.trim() || undefined;
      const current = currentChange(record.delivery, record.branch);
      noteStep(OPEN_STEPS.pull);
      const existing = await forge.changeFor(
        branch,
        base
          ? { base }
          : current.branch === branch && current.number !== undefined
            ? { number: current.number }
            : undefined,
      );
      let change: ForgeChange;
      let described = "";
      noteStep(OPEN_STEPS.opening);
      if (existing) {
        ({ change, said: described } = await this.redescribe(forge, branch, existing, input));
      } else {
        if (input.body === undefined) return "The pull request description is missing.";
        change = await forge.openChange({
          branch,
          title: input.title,
          body: input.body,
          base: base ?? (await this.context.workBranch(repo, forge)),
        });
      }
      await this.selectOpened(record, forge, change, input.base, repo);
      this.checks.noteChange(record.id, { change, forge });
      const next = `Read its checks with ${appTool("check_change")}; they are read there, and the merge goes there. Show its outcome on the merge card after they pass.`;
      const said = described ? ` ${described}` : "";
      return existing
        ? `A pull request for ${branch} in ${repo.name} is already open: ${changeWords(forge, change)}.${said} ${next}`
        : `Opened ${changeWords(forge, change)} in ${repo.name} for ${branch}.${said} ${next}`;
    } catch (caught) {
      return this.openFailure(record, forge, repo, caught);
    }
  }

  /**
   * Reads a branch pushed to another managed project into that project's
   * folder, beside its default branch, then verifies that their histories
   * have a common base (INF-2510). Its private ref leaves the person's branches as
   * they were.
   */
  private async validateElsewhere(
    taskId: string,
    repo: { path: string; workingBranch?: string | null },
    branch: string,
    forge: Forge,
  ): Promise<void> {
    const dir = repo.path;
    if (this.options.validateRange) {
      await this.options.validateRange(dir, branch, forge, branch);
      return;
    }
    const name = await this.context.workBranch(repo, forge);
    const head = `refs/infinitary/opened/${taskId}`;
    try {
      await git(
        dir,
        [
          "fetch",
          "--quiet",
          "--no-tags",
          "origin",
          `+refs/heads/${name}:refs/remotes/origin/${name}`,
          `+refs/heads/${branch}:${head}`,
        ],
        { env: { GIT_TERMINAL_PROMPT: "0" } },
      );
    } catch (caught) {
      throw new ForgeError(
        "refused",
        `could not read ${branch} there (${gitFailure(caught)})`,
        true,
      );
    }
    await git(dir, ["merge-base", head, `refs/remotes/origin/${name}`]);
  }

  /** What open_change says when the host or the checks refused the change, in either project. */
  private openFailure(
    record: TaskRecord,
    forge: Forge,
    repo: RepoView | undefined,
    caught: unknown,
  ): string {
    const message = caught instanceof Error ? caught.message : String(caught);
    if (isSignInForgeFailure(caught)) {
      return crewSignInText(this.context.signInFact(forge, repo?.id ?? record.repoId));
    }
    // An evidence upload says what stopped it; the branch is already pushed (INF-290 F4).
    // A permission refusal keeps the write-access note and blocker words below (INF-290 G1).
    if (caught instanceof AttachmentUploadError && caught.failure !== "permission") return message;
    // INF-497: nothing was sent, or what the host shows; the words carry the current text.
    if (caught instanceof PresentationAroundError) return message;
    // A batch's write dropped unrun says what was not recorded and to send it again; no pull
    // request was refused.
    if (caught instanceof BatchTurnDropped) return message;
    const place = forge.place ?? "the project's host";
    const facts = caught instanceof ForgeWriteError ? caught.facts : undefined;
    // Ahead of the 403 words: a sign-in held at a limit needs no write access to contribute.
    const limited = openLimitWords(place, message, facts);
    if (limited) return limited;
    // A spent allowance is a wait the host named, not missing write access.
    if (
      caught instanceof ForgeError &&
      caught.failure === "permission" &&
      allowanceResetOf(caught) === undefined
    ) {
      this.options.onNote?.(
        `${place} did not allow the change on ${repo?.name ?? record.title} - ask its owner for write access.`,
        record.id,
      );
      return `${place} did not allow opening the change: ${asSentence(message)} Report this as a blocker: the captain needs write access to the project there.`;
    }
    if (caught instanceof ForgeError && caught.failure === "refused") {
      return refusedOpenWords(place, message, facts);
    }
    return `Could not open the pull request: ${message}`;
  }

  /**
   * An open change whose description is the crewmate's own words, not a
   * saved story (INF-291): a body replaces it whole through the forge's
   * conditional write, and the answer says what the host shows when read
   * back, never only that the change exists. A refused or uncertain write,
   * or a read-back that differs, is said as such; nothing is sent again.
   */
  private async redescribe(
    forge: Forge,
    branch: string,
    existing: ForgeChange,
    input: OpenChangeInput,
  ): Promise<{ change: ForgeChange; said: string }> {
    const { body } = input;
    // A title is never renamed here; say so rather than drop it quietly.
    const titled =
      existing.title !== undefined && existing.title !== input.title
        ? ` Its title stays "${existing.title}".`
        : "";
    const place = forge.place ?? "the project's host";
    const readBack = `Read it with ${appTool("github_read")} before calling ${appTool("open_change")} again.`;
    if (!hasChangeRequests(forge.kind))
      return { change: existing, said: body === undefined ? "" : keepsNoDescription(forge) };
    if (body === undefined)
      return {
        change: existing,
        said: `Its description is unchanged; pass body to replace it.${titled}`,
      };
    if (sameDescription(existing.body, body))
      return {
        change: existing,
        said: `${place} already shows this description; nothing was sent.${titled}`,
      };
    if (!forge.updateChangeBody)
      return {
        change: existing,
        said: `Its description was not replaced: ${place} offers no way to replace it here.`,
      };
    try {
      await forge.updateChangeBody(existing, body);
    } catch (caught) {
      // A missing sign-in or write access keeps the blocker words open_change already gives.
      const denied =
        isSignInForgeFailure(caught) ||
        (caught instanceof ForgeError && caught.failure === "permission");
      if (!(caught instanceof ForgeWriteError) || denied) throw caught;
      return {
        change: existing,
        said:
          caught.outcome === "failed"
            ? `Its description was not replaced: ${caught.message}`
            : `Its description may or may not have been replaced: ${caught.message} ${readBack}`,
      };
    }
    let read: ForgeChange | null;
    try {
      read = await forge.changeFor(branch, whichIs(existing));
    } catch (caught) {
      if (isSignInForgeFailure(caught)) throw caught;
      const why = caught instanceof Error ? caught.message : String(caught);
      return {
        change: existing,
        said: `Sent the new description, but could not read it back: ${why}. ${readBack}`,
      };
    }
    if (read && read.number === existing.number && sameDescription(read.body, body))
      return {
        change: read,
        said: `Replaced its description: ${place} now shows the ${body.length}-character body you passed, at version ${read.headSha.slice(0, 7)}.${titled}`,
      };
    return {
      change: read ?? existing,
      said: `Sent the new description, but ${place} shows different words; someone may have edited it at the same time. ${readBack}`,
    };
  }

  /**
   * open_change names the project the change opens on (INF-1873): the
   * task's own or any other project the app manages (INF-2510), by its
   * name, id, owner/name or origin where it lives. A name the app does not
   * manage is refused in words that list the ones it does.
   */
  private projectNamed(
    record: TaskRecord,
    repository: string,
  ): { repo: RepoView; own: boolean } | { said: string } {
    const asked = repository.trim().toLowerCase();
    const namesOf = (repo: RepoView) => {
      const origin = forgeOf(repo.origin);
      const full = origin.owner && origin.name ? `${origin.owner}/${origin.name}` : undefined;
      return [repo.id, repo.name, full, repo.origin]
        .filter((name): name is string => Boolean(name))
        .map((name) => name.toLowerCase());
    };
    const repos = this.options.repos.list();
    const own = record.repoId ? repos.find((repo) => repo.id === record.repoId) : undefined;
    if (own && namesOf(own).includes(asked)) return { repo: own, own: true };
    const matches = repos.filter((repo) => repo.id !== own?.id && namesOf(repo).includes(asked));
    if (matches.length === 1) return { repo: matches[0] as RepoView, own: false };
    const managed = repos.map((repo) => repo.name).join(", ");
    if (matches.length > 1)
      return {
        said: `Cannot open the change on "${repository}": more than one project the app manages answers to that name (${matches.map((repo) => repo.name).join(", ")}). Name it by owner/name or its origin.`,
      };
    return {
      said: `Cannot open the change on "${repository}": a change opens only in a project the app manages${managed ? ` (${managed})` : ""}. Name one of them, or leave repository out for this task's own.`,
    };
  }

  /**
   * A change open_change opened from an existing branch (INF-2184) becomes
   * the task's current change, selected the way a named pull request is,
   * by a review that says the task opened it (`MergeReview.opened`).
   * A host with no pull requests keeps no selection: its branch is read by
   * name. One opened in another managed project names that project
   * (INF-2510).
   */
  private async selectOpened(
    record: TaskRecord,
    forge: Forge,
    change: ForgeChange,
    asked: string | undefined,
    elsewhere?: RepoView,
  ): Promise<void> {
    const repo = elsewhere ?? (record.repoId ? this.options.repos.get(record.repoId) : undefined);
    const origin = forgeOf(repo?.origin);
    if (
      change.number === undefined ||
      !hasChangeRequests(forge.kind) ||
      !origin.host ||
      !origin.owner ||
      !origin.name
    )
      return;
    const base = change.base ?? asked ?? (await this.context.workBranch(repo, forge, record));
    this.context.select(
      this.options.tasks.get(record.id) ?? record,
      reviewOf(
        forge,
        { host: origin.host, owner: origin.owner, name: origin.name },
        { ...change, number: change.number, base },
        this.context.now(),
        { opened: true, ...(elsewhere ? { repoId: elsewhere.id } : {}) },
      ),
    );
  }

  /**
   * Another branch a placed task's crewmate checked out there to deliver,
   * brought to the task's own ref for it here (INF-2490); answers that ref.
   */
  private async otherBranchHome(record: { id: string }, branch: string): Promise<string> {
    await this.options.bringBranchHome?.(record.id, true, branch);
    return checkedOutRefFor(record.id);
  }
}

/**
 * How a crewmate checks out an existing branch to deliver it (INF-3995): by
 * name, or at its commit where another working copy holds the name.
 */
function checkOutWords(branch: string): string {
  return `Check out ${branch} (git switch ${branch}; where another working copy holds it, git switch --detach ${branch})`;
}

function lowerFirst(words: string): string {
  return words.charAt(0).toLowerCase() + words.slice(1);
}

/** What open_change says of a body on a host whose pushed branch carries no description. */
function keepsNoDescription(forge: Forge): string {
  return `${forge.place ?? "The project's host"} keeps no description for a pushed branch, so body was not published.`;
}

/** Two descriptions alike as a host keeps them: line endings and trailing space aside. */
function sameDescription(held: string | undefined, body: string): boolean {
  const plain = (text: string) => text.replace(/\r\n?/g, "\n").trimEnd();
  return plain(held ?? "") === plain(body);
}

/**
 * Who reads a story, from the visibility the host read when it was prepared
 * (INF-2142's approved plan): the crewmate is told the audience it writes for.
 */
function storyAudience(destination: PresentationDestination): string {
  if (hostedPresentation(destination))
    return destination.visibility === "public"
      ? `${destination.fullName} is public: anyone can read this story, so it names nothing personal or local.`
      : `${destination.fullName} is ${destination.visibility}: everyone with access can read this story, and the project can turn public, so it names nothing personal or local.`;
  return destination.kind === "branch"
    ? "Everyone who can reach the branch where the project lives can read its commits; write them for a stranger."
    : "";
}
