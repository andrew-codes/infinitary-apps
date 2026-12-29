import { rm } from "node:fs/promises";
import { join } from "node:path";
import { cardSizeRefusal } from "@shared/cardSize";
import {
  type ChangePresentation,
  type ChangePresentationRecord,
  changePresentationSchema,
  type PresentationAsset,
  type PresentationFile,
  type PresentationPublication,
  type PresentationRecovery,
  readyPresentation,
  type StoryAround,
} from "@shared/changePresentation";
import { changeRequestHost } from "@shared/forgeKinds";
import { servedNumber } from "@shared/i18n/format";
import {
  assertBranchStoryAddress,
  type HostedPresentationDestination,
  hostedPresentation,
  type LocalPresentationDestination,
  localPresentation,
  nativePresentationMedia,
  type PresentationDestination,
  presentationFormat,
  samePresentationDestination,
  sameProjectAnyAudience,
  storyAtOrigin,
  widenedAudience,
} from "@shared/presentationDestination";
import { parseWithZodRefusal } from "@shared/zodRefusal";
import { appTool } from "../axi/appToolWords";
import {
  changeTitle,
  type Forge,
  type ForgeChange,
  ForgeWriteError,
  neutralizePipelineAttestation,
  PresentationAroundError,
  pipelineAttestationSection,
  presentationAround,
  presentationBodyLimit,
  presentationCardBody,
  presentationContentHash,
  presentationLines,
  presentationMarkdown,
  presentationMarkdownText,
  presentationRegionMarkers,
  presentationSizingUrl,
  readPresentationRegion,
  replaceAroundPresentation,
  replacePresentationRegion,
  sameAroundPresentation,
  storyAlone,
} from "../forge";
import { type RecordSectionLookup, recordFallbackWords } from "../forge/recordSections";
import type { StagedChangePresentation } from "../pi/changePresentation";
import { type StoryRequest, storyLedgers, storyNumberOf } from "../storage/changeProjection";
import { clickedShownRevision } from "../tasks/taskDeliveries";
import type { TaskService } from "../tasks/taskService";
import { releaseClosedStoryPull } from "./closedStoryPull";
import type { PublicationOpening } from "./publicationOpening";
import { nativeAssets, receiptMatches, StoryAttachments } from "./storyAttachments";
import { completionWayOut, pushFirst, STORY_SHRINK, storyMergeCard } from "./storyCard";
import { hostWords } from "./storyHostWords";
import { offerStory, type StoryOffer } from "./storyOffer";
import { renameFor, StoryReconciliation } from "./storyReconcile";
import { checkRetained, hash } from "./storyRetainedMedia";
import { keptRevisions, sameStoryWords, shownRevision } from "./storyRevisions";
import { filledSections, type RankedCardSection, unansweredAsk } from "./storySections";
import { batchSquash, observedSquashSource, publishedSquash, squashReading } from "./storySquash";
import { StoryValidation, withKeptEvidence } from "./storyValidation";

export type PresentationLedger = Pick<TaskService, "get"> & {
  delivery: Pick<
    TaskService["delivery"],
    | "changePresentation"
    | "presentationFor"
    | "presentationsOn"
    | "offerPresentation"
    | "updateChangePresentation"
    | "afterMergeRefusal"
    | "afterMergeShown"
  >;
};
/** GitHub's body limit covers the rendered region and all surrounding project/human text. */
export const GITHUB_STORY_BODY_LIMIT = presentationBodyLimit("github.com");

type PresentationTarget = Forge | LocalPresentationDestination;

async function storyDestination(target: PresentationTarget): Promise<PresentationDestination> {
  if (target.kind === "local") return target;
  if (target.storyDestination) return target.storyDestination();
  if (target.attachments) return target.attachments.destination();
  throw new Error("The story's destination cannot be read.");
}

/**
 * The way past a story kept for a local merge, named where the project lives:
 * the task's delivery moved there after the story was prepared.
 */
// i18n-exempt: a tool refusal served to the crewmate
const localStoryWords = (revision: number) =>
  `Story revision ${revision} was prepared for a local merge, so it has no remote publication. Prepare the story again with ${appTool("prepare_change")}: its next revision is prepared where the project lives now. Then pass that revision.`;

/** What the project says of a story's Before base, read beside its version. */
export type StartingCommit = "descends" | "missing" | "unrelated" | "unread";
type ReadStartingCommit = (taskId: string, base: string, head: string) => Promise<StartingCommit>;

/** Serialization, retained receipts and the all-files-first barrier; never merge authority. */
// i18n-exempt: refusal served only to the crewmate
export const parseStory = (input: unknown): ChangePresentation =>
  parseWithZodRefusal(changePresentationSchema, input, { prefix: "story", lead: "Story refused" });

export class ChangePresentations {
  private readonly proof: StoryValidation;
  private readonly attachments: StoryAttachments;
  private readonly reconciliation: StoryReconciliation;
  private readonly active = new Map<string, ReadonlySet<string>>();
  /** The end of each task's sends for a batch, the one asked last. */
  private readonly forBatch = new Map<string, Promise<unknown>>();

  constructor(
    private readonly options: {
      tasks: PresentationLedger;
      mediaDir: (taskId: string) => string;
      /** Read actual committed code, including after asynchronous uploads. */
      head: (taskId: string) => Promise<string>;
      /**
       * The branch the working copy has checked out, whose change a story
       * is prepared for (INF-2490); undefined for the task's current change.
       */
      branch?: (taskId: string) => Promise<string | undefined>;
      /**
       * The map part a story's map view draws in on the merge card
       * (`docs/forge.md`, "A map view"); undefined where it cannot be read,
       * and the view shows its picture.
       */
      mapPart?: () => Promise<string | undefined>;
      /**
       * The card section a runbook that is on declares under an id for the
       * task's project (`Runbooks.cardSection`), read when a story is
       * saved, and at each draw for a host record's section; absent, no
       * declared section can be given and the app's own draws each record.
       */
      cardSection?: (taskId: string, id: string) => RankedCardSection | undefined;
      /**
       * A story's files read again at a pushed version (`retakeStoryFiles`);
       * absent, they stay as they were and their rows say so.
       */
      retakeFiles?: (
        taskId: string,
        files: readonly PresentationFile[],
        toHead: string,
        branch: string,
      ) => Promise<PresentationFile[]>;
    },
  ) {
    this.proof = new StoryValidation((id) => options.tasks.get(id), options.mediaDir);
    this.attachments = new StoryAttachments({
      tasks: options.tasks,
      mediaDir: options.mediaDir,
      ledger: (taskId, branch, number) => this.ledger(taskId, branch, number),
      required: (record) => this.required(record),
    });
    this.reconciliation = new StoryReconciliation({
      tasks: options.tasks,
      ledgerAt: (taskId, branch, at) => this.ledgerAt(taskId, branch, at),
      required: (record) => this.required(record),
      confirm: (taskId, branch, publication, at) => this.confirm(taskId, branch, publication, at),
    });
  }

  /**
   * Whether a story's Before base is a commit in the project that its
   * version descends from, bound by the delivery that reads the version
   * (`ChangePublication.startingCommit`); unbound, nothing is looked up.
   */
  private startsFrom?: ReadStartingCommit;

  startingCommitsFrom(read: ReadStartingCommit): void {
    this.startsFrom = read;
  }

  async prepare(
    taskId: string,
    staged: StagedChangePresentation,
    target: PresentationTarget,
    how: {
      /**
       * The same words at the same version answer the newest revision, so a
       * call made again adds no revision and uploads nothing (show_merge_card).
       */
      reuseSame?: boolean;
      /** The approved project address seen by the caller, checked again when saving. */
      approvedAddress?: { origin: string; current: () => boolean; recover: boolean };
    } = {},
  ): Promise<number> {
    try {
      return await this.serial(
        taskId,
        async () => {
          if ((await this.options.head(taskId)) !== staged.head)
            throw new Error("The code changed. Prepare a story for the current committed version.");
          const branch = await this.options.branch?.(taskId);
          const destination = await storyDestination(target);
          const kept = this.options.tasks.delivery.changePresentation(taskId, branch);
          const at = kept && { number: storyNumberOf(kept) };
          const address = how.approvedAddress;
          if (address) assertBranchStoryAddress(destination, address.origin);
          const former = kept?.revisions.at(-1)?.destination;
          // An address already moved by an older build has no retirement event. Recover only
          // an ordinary remote story, and only after reading the currently approved destination.
          const retired =
            address?.recover &&
            former &&
            kept?.forkNumber === undefined &&
            (hostedPresentation(former) && hostedPresentation(destination)
              ? !former.media && !destination.media
              : !hostedPresentation(former) &&
                former.kind === "branch" &&
                !hostedPresentation(destination) &&
                destination.kind === "branch") &&
            storyAtOrigin(destination, address.origin) &&
            !storyAtOrigin(former, address.origin);
          const current = retired ? undefined : kept;
          if (
            current?.publication &&
            current.publication.state !== "confirmed" &&
            !current.publication.retryOpening
          )
            throw new Error("Reconcile the uncertain story write before preparing a replacement.");
          const prior = current?.revisions.at(-1);
          const task = this.options.tasks.get(taskId);
          // A story kept for the task's own local merge never left this computer,
          // so once the task's delivery reaches where that project lives, the next
          // revision is prepared there; from then on that host's project holds.
          const leavesLocal =
            prior !== undefined &&
            localPresentation(prior.destination) &&
            !localPresentation(destination) &&
            prior.destination.project === (task?.repoId ?? task?.repoDir);
          // The same project at a new visibility starts the next revision at the
          // audience read now; its identity and Before base still hold, and every
          // publication check compares the audience again.
          if (prior && !leavesLocal && !sameProjectAnyAudience(prior.destination, destination))
            throw new Error(
              "Keep the story's original project; reconcile a changed project identity before publishing.",
            );
          if (!prior || prior.base !== staged.base) {
            // A later revision keeps the first base; the one exception is a
            // first base that names no commit in the project, which nothing
            // could ever be compared against.
            const startsFrom = this.startsFrom;
            if (prior && (await startsFrom?.(taskId, prior.base, staged.head)) !== "missing")
              throw new Error(
                `Keep the original Before base ${prior.base}: every story revision names the starting commit the first one named.`,
              );
            const found = await startsFrom?.(taskId, staged.base, staged.head);
            if (found === "missing")
              throw new Error(
                `The Before base ${staged.base} is not a commit in this project. Give the full id git rev-parse prints for the commit the change started from, then prepare the story again.`,
              );
            if (found === "unrelated")
              throw new Error(
                `The committed version ${staged.head} does not descend from the Before base ${staged.base}. Give the full id of the commit the change started from, such as git merge-base prints against the branch work goes into, then prepare the story again.`,
              );
          }
          const revision = retired ? 1 : this.nextRevision(taskId, branch);

          // The home names the computer holding each kept file: the one this
          // task runs on, never what the staged story claimed.
          const deviceId = this.options.tasks.get(taskId)?.deviceId;
          const { sections: given, ...rest } = staged;
          const cardSections =
            staged.version === 2 && given
              ? filledSections(given, (id) => this.options.cardSection?.(taskId, id))
              : undefined;
          const story = parseStory({
            ...rest,
            ...(cardSections ? { cardSections } : {}),
            ...(staged.files
              ? {
                  files: staged.files.map(({ computer: _claimed, ...file }) =>
                    deviceId ? { ...file, computer: deviceId } : file,
                  ),
                }
              : {}),
            taskId,
            destination,
            revision,
            ...(staged.version === 2
              ? {
                  liveValidation: this.proof.storyValidation(
                    taskId,
                    staged.head,
                    staged.validationRows,
                  ),
                }
              : {}),
          });
          const steps =
            story.afterMerge &&
            this.options.tasks.delivery.afterMergeRefusal(taskId, story.afterMerge);
          if (steps) throw new Error(steps);
          if (story.version === 2) {
            const unanswered = unansweredAsk(
              story.cardSections ?? [],
              this.options.tasks.get(taskId)?.delivery?.servedSectionAsks ?? [],
              (id) => this.options.cardSection?.(taskId, id),
            );
            if (unanswered) throw new Error(unanswered);
          }
          if (how.reuseSame && prior && prior.head === story.head && sameStoryWords(prior, story))
            return prior.revision;
          await this.checkRetained(story);
          // Its merge card is measured now, with the log lines showing it adds,
          // so a story too large to open is refused before it is saved.
          const tooLarge = cardSizeRefusal(
            presentationCardBody(
              withKeptEvidence(story, this.proof.validationAt(taskId, story.head)),
              story.views.some((view) => view.map !== undefined)
                ? await this.options.mapPart?.()
                : undefined,
              this.records(taskId),
            ),
            STORY_SHRINK,
          );
          if (tooLarge) throw new Error(tooLarge);
          // Before media for a surviving view stays the original comparison, never silently refreshed.
          for (const view of prior?.views ?? []) {
            const next = story.views.find((candidate) => candidate.id === view.id);
            if (!next) continue;
            const identities = (owner: ChangePresentation, entries: typeof view.before) =>
              entries.map(
                (entry) => owner.assets.find((asset) => asset.id === entry.asset)?.uploadSha256,
              );
            if (
              JSON.stringify(identities(prior as ChangePresentation, view.before)) !==
              JSON.stringify(identities(story, next.before))
            )
              throw new Error(`Keep the original Before evidence for ${view.id}.`);
          }
          await this.save(
            taskId,
            branch,
            (saved) => {
              if (address && !address.current())
                throw new Error("The approved project address changed. Prepare the story again.");
              const record = retired ? undefined : saved;
              const receipts = [...(record?.receipts ?? [])];
              for (const asset of nativeAssets(story)) {
                if (!hostedPresentation(story.destination))
                  throw new Error("An upload needs a host.");
                if (receipts.some((receipt) => receiptMatches(story, asset, receipt))) continue;
                receipts.push({
                  destination: story.destination,
                  digest: asset.uploadSha256,
                  mediaType: asset.mediaType,
                  state: "prepared",
                });
              }
              return {
                ...record,
                revisions: [...(record?.revisions ?? []), story],
                receipts,
                ...(localPresentation(destination)
                  ? {
                      completion: {
                        revision,
                        head: story.head,
                        contentHash: presentationContentHash(story),
                      },
                    }
                  : // The local merge's binding ends with the local story it named.
                    leavesLocal
                    ? { completion: undefined }
                    : {}),
              };
            },
            at,
          );
          return revision;
        },
        staged.assets,
      );
    } finally {
      await this.discardStaged(taskId, staged);
    }
  }

  /** Also used for refusals before preparation starts, including transferred staging copies. */
  async discardStaged(taskId: string, staged: StagedChangePresentation): Promise<void> {
    await this.cleanupMedia(taskId, staged.assets);
  }

  /** Does not replace an old PR or leave a new PR with only some of its planned evidence. */
  async publish(
    taskId: string,
    revision: number,
    forge: Forge,
    branch: string,
    title: string,
    checks: "pending" | "passed" = "pending",
    recovery?: PresentationRecovery,
    around?: StoryAround,
    opening?: PublicationOpening,
  ): Promise<ForgeChange> {
    return this.serial(taskId, async () =>
      this.publishLocked(
        taskId,
        await offerStory(this.options.tasks, taskId, revision, forge, branch, opening),
        forge,
        branch,
        title,
        checks,
        recovery,
        false,
        undefined,
        around,
        opening,
      ),
    );
  }

  private async publishLocked(
    taskId: string,
    { revision, at: offered, which }: StoryOffer,
    forge: Forge,
    branch: string,
    title: string,
    checks: "pending" | "passed",
    recovery?: PresentationRecovery,
    remoteOnly = false,
    inherited?: { contentHash: string; refreshOf: number },
    around?: StoryAround,
    opening?: PublicationOpening,
  ): Promise<ForgeChange> {
    // Named by its number once the request has one, so a reading that selects another of the
    // branch's changes meanwhile moves no write.
    let at = offered;
    const story = this.current(taskId, branch, revision, at);
    if (story.version === 2 && title !== story.title)
      throw new Error("Use the saved title for the pull request and merge card.");
    if (!hostedPresentation(story.destination)) {
      if (story.destination.kind !== "branch") throw new Error(localStoryWords(revision));
      if (around || recovery)
        throw new Error("A pushed branch has no description to replace or reconcile.");
      await this.validatePrepared(story, forge, remoteOnly);
      if (opening?.branchOrigin)
        assertBranchStoryAddress(story.destination, opening.branchOrigin());
      const existing = await forge.changeFor(branch, which);
      if (existing && existing.headSha !== story.head)
        throw new Error("The pushed branch does not match this story.");
      if (opening?.branchOrigin)
        assertBranchStoryAddress(story.destination, opening.branchOrigin());
      opening?.beforePublish?.(story.head);
      // A placed branch is brought home before publication. Preserve the plain
      // forge's first push from there; an already-pushed branch needs no write.
      const change =
        existing ??
        (await forge.openChange({
          branch,
          title,
          body: "",
          ...(opening?.base ? { base: opening.base } : {}),
          ...(opening?.source ? { source: opening.source } : {}),
        }));
      await this.validateCurrent(story, forge, branch, remoteOnly);
      if (this.proof.repairGate(taskId, story.head)) this.proof.currentValidation(taskId, story);
      if (change.headSha !== story.head)
        throw new Error("The pushed branch does not match this story.");
      await this.save(
        taskId,
        branch,
        (record) => {
          if (opening?.branchOrigin)
            assertBranchStoryAddress(story.destination, opening.branchOrigin());
          return {
            ...this.required(record),
            completion: { revision, head: story.head, contentHash: presentationContentHash(story) },
          };
        },
        at,
      );
      return change;
    }
    const destination = story.destination;
    if (nativePresentationMedia(destination) && !forge.attachments)
      throw new Error("Native evidence publication is not available on this host.");
    const words = hostWords(forge);
    const requireSelected = (change: ForgeChange | null) => {
      if (opening?.selectedRequest !== undefined && change?.number !== opening.selectedRequest)
        // i18n-exempt: a tool refusal served to the crewmate
        throw new Error(
          `The selected ${words.change} is not open for this branch. No replacement will be opened.`,
        );
    };
    let ledger = this.ledgerAt(taskId, branch, at);
    if (ledger.publication && ledger.publication.state !== "confirmed") {
      if (recovery?.squash)
        throw new Error("Resolve the uncertain publication before reconciling its squash message.");
      // Recover a prior write by reading, even if a later push moved the code.
      // Its original head stays on the receipt; completion still needs a current story.
      if (!samePresentationDestination(destination, await storyDestination(forge)))
        throw new Error("The publication destination or audience changed.");
      const reconciled = await this.reconciliation.reconcile(
        story,
        ledger.publication,
        forge,
        branch,
        at,
        which,
        recovery,
      );
      // A reconciled write is this revision's; words around it still need their own change.
      if (reconciled && ledger.publication.revision === revision && !around) return reconciled;
      ledger = this.ledgerAt(taskId, branch, at);
    }
    const existing = await forge.changeFor(branch, which);
    requireSelected(existing);
    if (recovery?.squash) {
      if (
        !existing ||
        Object.keys(recovery).length !== 1 ||
        around ||
        opening?.record ||
        ledger.publication?.state !== "confirmed" ||
        ledger.published?.revision !== revision ||
        ledger.published?.number !== existing.number ||
        story.head !== existing.headSha ||
        !samePresentationDestination(destination, await storyDestination(forge)) ||
        recovery.squash.reading !== squashReading(existing, changeTitle(forge.kind, existing))
      )
        throw new Error(
          "The request or story changed. Read its current description and reconcile the squash again, without a publication or recovery write.",
        );
      const reconciledSquash = { revision, ...recovery.squash };
      await this.save(
        taskId,
        branch,
        (record) => ({ ...this.required(record), reconciledSquash }),
        at,
      );
      return existing;
    }

    if (existing && !ledger.published && ledger.publication?.retryOpening) {
      const reconciled = await this.reconciliation.reconcile(
        story,
        ledger.publication,
        forge,
        branch,
        at,
        which,
        recovery,
        existing,
      );
      if (reconciled && ledger.publication.revision === revision && !around) return reconciled;
      ledger = this.ledgerAt(taskId, branch, at);
    }
    // A pull request already open when a story is prepared is refused there as legacy, so one
    // found here with no publication record opened after the story was saved, from outside the
    // app (INF-7519): the story joins it below its own description. On a contributor's review the
    // body read is a comment already naming this task's story, which no record says the app wrote.
    if (
      existing &&
      !ledger.published &&
      !ledger.reconciled &&
      forge.storyInComment &&
      existing.body
    )
      throw new Error(`This ${words.change} predates the saved story. It will not be rewritten.`);
    if (!existing && (ledger.published || ledger.reconciled))
      throw new Error(
        `The published ${words.change} is no longer open. Publication stops; close this task or deliberately reopen that same ${words.change} on ${words.place}.`,
      );
    const knownNumber = ledger.published?.number ?? ledger.reconciled?.number;
    if (existing && knownNumber !== undefined && existing.number !== knownNumber)
      throw new Error(
        `Another ${words.change} is open for this branch. Publication stops rather than replacing the named ${words.change}.`,
      );
    // INF-497: changing only the words around the published story keeps its region byte for byte.
    const kept = around && ledger.published?.revision === revision ? ledger.published : undefined;
    await this.validateCurrent(story, forge, branch, remoteOnly);
    if (story.liveValidation?.verdict || this.proof.repairGate(taskId, story.head))
      this.proof.currentValidation(taskId, story);
    // A person's rename stops the story before any file is sent, not only before the write.
    renameFor(story, ledger, existing, forge, title);
    const previousRegion =
      recovery?.replaceRegion ?? ledger.reconciled?.region ?? ledger.published?.region;
    if (opening?.record && !ledger.pipelineRecord) {
      this.options.tasks.delivery.updateChangePresentation(
        taskId,
        (kept) => ({ ...this.required(kept), pipelineRecord: true }),
        branch,
        at,
      );
      ledger = this.ledgerAt(taskId, branch, at);
    }
    // The app's own texts that may stand in the description now.
    const written = [ledger.publication?.region, ledger.published?.region];
    // INF-1793, INF-7476: on github.com a Careful version's record ends the app's own region,
    // only where the project's checks read it or a crewmate asked for it.
    const attests = opening?.attests?.(story.head) ?? false;
    if (this.proof.repairAttestationRequired(taskId, story.head) && !attests)
      throw new Error(
        "The project requires a current-version Careful attestation. Only independent review and accepted proof of this version can supply it.",
      );
    const recorded =
      destination.host === "github.com" &&
      attests &&
      (ledger.pipelineRecord === true || ((await forge.checksReadRecord?.()) ?? false));
    const attested = (rendered: string): string => {
      const region = recorded
        ? `${rendered}\n\n${pipelineAttestationSection(story.head, story.liveValidation)}`
        : rendered;
      if (!forge.storyInComment) return region;
      // The native title belongs to the contributor. Only the hidden markers identify the review comment as ours.
      const { start, end } = presentationRegionMarkers(taskId);
      const title = `# ${presentationMarkdownText(story.title)}`;
      return [start, forge.storyDisclosure, title, region, end].filter(Boolean).join("\n\n");
    };
    // A reviewed story alone is found as shown; a reviewed whole description keeps every word.
    const reviewed = recovery?.replaceRegion
      ? storyAlone(recovery.replaceRegion, taskId, written)
      : ledger.reconciled?.story === true;
    const findable = reviewed ? [...written, previousRegion] : written;
    const bodyFor = (region: string, current: ForgeChange | null): string => {
      if (around && !current)
        throw new PresentationAroundError(
          `Nothing was sent: around changes the words around the story on an open ${words.change}. On its first publication, put them in the story's projectText.`,
        );
      const replaced =
        current && previousRegion !== undefined
          ? replacePresentationRegion(current.body ?? "", previousRegion, region, taskId, findable)
          : [current?.body?.trim(), story.projectText, region].filter(Boolean).join("\n\n");
      const changed = around
        ? replaceAroundPresentation(
            replaced,
            around,
            taskId,
            changeRequestHost(forge.kind)?.quickActions ?? false,
            [region],
          )
        : replaced;
      // The check reads the first attestation it finds; words around the region carry none live.
      const outside = region.includes(pipelineAttestationSection(story.head, story.liveValidation))
        ? presentationAround(changed, taskId, [region])
        : undefined;
      const body = outside
        ? `${neutralizePipelineAttestation(outside.above)}${region}${neutralizePipelineAttestation(outside.below)}`
        : changed;
      const limit = presentationBodyLimit(presentationFormat(destination));
      if (Array.from(body).length > limit)
        throw new Error(
          `The complete ${words.change} description exceeds ${words.place}'s ${servedNumber(limit)}-character limit. Shorten the story or surrounding text before publishing.`,
        );
      return body;
    };
    // Render the actual layout, escaping, links and recovery-preserved words before sending files.
    bodyFor(
      kept?.region ??
        attested(
          presentationMarkdown(
            story,
            // Never saved as a receipt or sent: a real receipt's length, for sizing alone.
            new Map(
              nativeAssets(story).map((asset) => [
                asset.id,
                presentationSizingUrl(destination.host, asset.mediaType),
              ]),
            ),
            existing ? checks : "pending",
            this.records(taskId),
          ),
        ),
      existing,
    );
    opening?.beforePublish?.(story.head);
    const urls = await this.attachments.upload(story, branch, forge, destination, recovery, at);
    // Uploading may have taken time. No write until code, destination and all retained files still match.
    await this.validateCurrent(story, forge, branch, remoteOnly);
    const region =
      kept?.region ??
      attested(
        presentationMarkdown(story, urls, existing ? checks : "pending", this.records(taskId)),
      );
    const fresh = await forge.changeFor(branch, which);
    if (existing?.number !== fresh?.number)
      throw new Error(`The ${words.change} changed during publication. Read it again.`);
    if (fresh && fresh.headSha !== story.head)
      throw new Error("The pushed code does not match this story.");
    // A person may have added words during upload. Recheck before any description write.
    const body = bodyFor(region, fresh);
    const rename = renameFor(story, ledger, fresh, forge, title);
    if (
      fresh &&
      body === fresh.body &&
      rename === undefined &&
      ledger.published?.revision === revision
    )
      return fresh;
    const observed =
      inherited || ledger.published?.revision === revision ? ledger.published : undefined;
    const publication: PresentationPublication = {
      revision,
      head: story.head,
      state: "sending",
      region,
      regionHash: hash(region),
      contentHash: inherited?.contentHash ?? kept?.contentHash ?? presentationContentHash(story),
      ...(inherited
        ? { refreshOf: inherited.refreshOf }
        : kept?.refreshOf !== undefined
          ? { refreshOf: kept.refreshOf }
          : {}),
      ...(story.version === 2 || !fresh ? { title } : {}),
      ...observedSquashSource(forge, story, fresh, observed),
      ...(fresh?.number ? { number: fresh.number } : {}),
      ...((fresh ? fresh.base : opening?.base) ? { base: fresh ? fresh.base : opening?.base } : {}),
    };
    this.options.tasks.delivery.updateChangePresentation(
      taskId,
      (record) => ({
        ...this.required(record),
        publication,
      }),
      branch,
      at,
    );
    at = { number: publication.number ?? at.number, base: publication.base };
    let read: ForgeChange | null;
    try {
      if (fresh) {
        if (!forge.updateChangeBody) throw new Error("This host cannot replace a saved story.");
        await forge.updateChangeBody(fresh, body, rename);
      } else {
        const opened = await forge.openChange({
          branch,
          title,
          body,
          ...(opening?.draft !== undefined ? { draft: opening.draft } : {}),
          ...(opening?.base ? { base: opening.base } : {}),
        });
        if (opened.number) publication.number = opened.number;
        if (opened.base) publication.base = opened.base;
        opening?.opened?.(opened);
      }
      // Neither GitHub nor GitLab offers an atomic conditional body update. Reread both sides and disclose the race.
      // Only the generated region is the app's: GitLab runs and strips a project
      // template's own quick actions around it, and a person may add words (INF-290 F3).
      read = await forge.changeFor(
        branch,
        publication.number !== undefined ? { number: publication.number } : which,
      );
      if (
        !read ||
        (publication.number !== undefined && read.number !== publication.number) ||
        read.headSha !== story.head ||
        // A description read back exactly as sent confirms the write even where a person's
        // copies of the story leave none of them told apart as the app's.
        (presentationLines(read.body ?? "") !== presentationLines(body) &&
          readPresentationRegion(read.body ?? "", taskId, [region]) !== presentationLines(region))
      )
        throw new Error(
          "The story write did not read back exactly; a simultaneous edit or an uncertain write needs reconciliation.",
        );
      await this.confirm(taskId, branch, { ...publication, number: read.number }, at);
    } catch (error) {
      this.options.tasks.delivery.updateChangePresentation(
        taskId,
        (record) => ({
          ...this.required(record),
          publication:
            error instanceof ForgeWriteError && error.outcome === "failed"
              ? ledger.publication
              : { ...publication, state: "uncertain" },
        }),
        branch,
        at,
      );
      throw error;
    }
    // The story is the app's and is confirmed; the words around it are a person's too.
    if (around && !sameAroundPresentation(read.body ?? "", body, taskId, [region]))
      throw new PresentationAroundError(
        `The story is published, but ${words.place} shows different words around it than you sent; someone may have edited them at the same time. Read the description with ${appTool("github_read")} before changing them again.`,
      );
    // INF-717: the title went in the same write; a person may have renamed the change meanwhile.
    const shown = changeTitle(forge.kind, read);
    if (
      !forge.storyInComment &&
      fresh &&
      story.version === 2 &&
      shown !== undefined &&
      shown !== title
    )
      throw new PresentationAroundError(
        `The story is published, but ${words.place} shows the title "${shown}" rather than "${title}"; someone may have renamed the ${words.change} at the same time. Read it with ${appTool("github_read")} before calling ${appTool("open_change")} again.`,
      );
    return read;
  }

  /**
   * A completion offer must use the newest fully published story at the
   * current committed version. `ahead` words the refusal of another
   * committed version, where no push answers it: a pull request merged
   * outside the app (INF-3799).
   */
  async completion(
    taskId: string,
    revision: number,
    head: string,
    branch?: string,
    number?: number,
    ahead?: (committed: string) => string,
  ) {
    return this.serial(taskId, async () => {
      const story = this.publishedStory(taskId, branch, head, revision, number);
      const committed = await this.options.head(taskId);
      if (committed !== head)
        throw new Error(
          ahead?.(committed) ??
            `${pushFirst(committed, head)} Then show the merge card again with presentation ${revision}.`,
        );
      const currentValidation =
        story.liveValidation || this.proof.repairGate(taskId, story.head)
          ? this.proof.currentValidation(taskId, story)
          : undefined;
      await this.checkRetained(story);
      return storyMergeCard(taskId, story, currentValidation, {
        tasks: this.options.tasks,
        mediaDir: this.options.mediaDir,
        mapPart: this.options.mapPart,
        records: this.records(taskId),
        cleanupMedia: (id, copies) => this.cleanupMedia(id, copies),
      });
    });
  }

  /**
   * The newest story again, its words unchanged, once live validation was
   * accepted after it was prepared with the same scenarios (show_merge_card,
   * INF-3717 piece 2): a new revision whose validation summary is the one
   * accepted now. Undefined when nothing needs it: no live validation on the
   * story, proof not accepted yet, the story at another version, a write
   * still being reconciled, or the summary already current. Scenarios that
   * changed refuse, since only the crewmate can write their public rows.
   */
  async refreshValidation(taskId: string, branch: string | undefined): Promise<number | undefined> {
    return this.serial(taskId, async () => {
      const record = this.options.tasks.delivery.changePresentation(taskId, branch);
      const newest = record?.revisions.at(-1);
      if (!record || !newest?.liveValidation || newest.version !== 2) return undefined;
      if (record.publication && record.publication.state !== "confirmed") return undefined;
      if ((await this.options.head(taskId)) !== newest.head) return undefined;
      const current = this.proof.validationAt(taskId, newest.head);
      if (
        !current ||
        (!current.verdict && !this.proof.repairValidationRequired(taskId, newest.head)) ||
        (current.revision === newest.liveValidation.revision &&
          current.label === newest.liveValidation.label)
      )
        return undefined;
      const story = parseStory({
        ...newest,
        revision: this.nextRevision(taskId, branch),
        liveValidation: this.proof.storyValidation(taskId, newest.head, newest.validationRows),
      });
      await this.save(
        taskId,
        branch,
        (old) => ({
          ...this.required(old),
          revisions: [...this.required(old).revisions, story],
        }),
        { number: storyNumberOf(record) },
      );
      return story.revision;
    });
  }

  /**
   * Confirm a story on its pushed branch where its change takes no pull
   * request of its own (docs/forge.md, "Batches of your own"): the pushed
   * code is this story's, and the story is published later, on its batch's
   * pull request. Nothing is written where the project lives.
   */
  async confirmBranch(
    taskId: string,
    revision: number,
    forge: Forge,
    branch: string,
    title: string,
    opening?: PublicationOpening,
  ): Promise<ForgeChange> {
    const record = this.options.tasks.delivery.changePresentation(taskId, branch);
    const named = (record && shownRevision(record, revision)) ?? revision;
    return this.serial(taskId, async () => {
      const story = this.current(taskId, branch, named);
      if (story.version === 2 && title !== story.title)
        throw new Error("Use the saved title for the pull request and merge card.");
      if (localPresentation(story.destination)) throw new Error(localStoryWords(named));
      if (!hostedPresentation(story.destination))
        throw new Error("A batch needs a host that keeps a description.");
      this.assertBatchable(taskId, story, story.destination, forge);
      const released = await releaseClosedStoryPull(this.ledger(taskId, branch), forge);
      await this.validateCurrent(story, forge, branch);
      if (story.liveValidation?.verdict || this.proof.repairGate(taskId, story.head))
        this.proof.currentValidation(taskId, story);
      opening?.beforePublish?.(story.head);
      await this.save(taskId, branch, (kept) => ({
        ...this.required(kept),
        ...released,
        completion: {
          revision: named,
          head: story.head,
          contentHash: presentationContentHash(story),
        },
      }));
      return { branch, headSha: story.head, url: null, title };
    });
  }

  /**
   * Takes back a branch confirmation its batch did not take, such as one whose write at the
   * project's batches was dropped unrun (`BatchTurnDropped`): the completion goes back to
   * `before`, so the merge card reads the story as not confirmed and opening it again
   * confirms it and sends it to the batch again.
   */
  async unconfirmBranch(
    taskId: string,
    branch: string,
    before: ChangePresentationRecord["completion"],
  ): Promise<void> {
    await this.serial(taskId, () =>
      this.save(taskId, branch, (kept) => {
        const { completion: _confirmed, ...rest } = this.required(kept);
        return before ? { ...rest, completion: before } : rest;
      }),
    );
  }

  /**
   * A batch of one carries its change's story whole as its description, the
   * words around it included, so a story the host's description limit cannot
   * hold is refused at confirmation, as a pull request of the change's own is
   * refused before publishing (docs/forge.md, "Batches of your own").
   */
  private assertBatchable(
    taskId: string,
    story: ChangePresentation,
    destination: HostedPresentationDestination,
    forge: Forge,
  ): void {
    const limit = presentationBodyLimit(presentationFormat(destination));
    const region = presentationMarkdown(
      story,
      // Never saved as a receipt or sent: a real receipt's length, for sizing alone.
      new Map(
        nativeAssets(story).map((asset) => [
          asset.id,
          presentationSizingUrl(destination.host, asset.mediaType),
        ]),
      ),
      "pending",
      this.records(taskId),
    );
    const size = Array.from([story.projectText, region].filter(Boolean).join("\n\n")).length;
    if (size <= limit) return;
    const words = hostWords(forge);
    // i18n-exempt: a tool refusal served to the crewmate
    throw new Error(
      `The story is ${servedNumber(size)} characters as its batch's ${words.change} would carry it, over ${words.place}'s ${servedNumber(limit)}-character limit on a description, so no batch could carry it. Shorten the story, prepare it again with ${appTool("prepare_change")} and confirm the new revision.`,
    );
  }

  batchCommit(taskId: string, branch: string, head: string) {
    return batchSquash(this.publishedStory(taskId, branch, head));
  }

  /**
   * The change as `confirmBranch` last confirmed it on `branch`, with the words its batch's
   * commit takes. Undefined while its newest story is not confirmed there, or went to a pull
   * request of its own.
   */
  confirmedOnBranch(taskId: string, branch: string) {
    const record = this.options.tasks.delivery.changePresentation(taskId, branch);
    const head = record?.completion?.head;
    if (!record || !head || record.published || record.publication) return undefined;
    if (readyPresentation(record)?.head !== head) return undefined;
    return { taskId, branch, head, ...this.batchCommit(taskId, branch, head) };
  }

  /**
   * The subject a batch gives, or gave, the commit of the change at `head`.
   * Undefined when that version has no story of its own to read it from.
   */
  batchSubject(taskId: string, branch: string, head: string): string | undefined {
    try {
      const { title, squashSubject } = this.batchCommit(taskId, branch, head);
      return squashSubject ?? title;
    } catch {
      return undefined;
    }
  }

  /**
   * A change's story as its batch's pull request shows it: its selected
   * files sent by their receipts, then the same words its own pull request
   * would carry, between the task's own markers. The app asks it at times
   * no crewmate sees, so any other story operation of the task waits for it
   * (`serial`) and is not refused over it.
   */
  async batchRegion(
    taskId: string,
    branch: string,
    head: string,
    forge: Forge,
    number?: number,
  ): Promise<{ story: ChangePresentation; region: string }> {
    const under = this.forBatch.get(taskId);
    const read = async () => {
      const story = await this.atWidenedAudience(
        this.publishedStory(taskId, branch, head, undefined, number),
        forge,
      );
      if (!hostedPresentation(story.destination))
        throw new Error("A batch needs a host that keeps a description.");
      await this.validatePrepared(story, forge, true);
      const urls = await this.attachments.upload(story, branch, forge, story.destination);
      return { story, region: presentationMarkdown(story, urls, "pending", this.records(taskId)) };
    };
    const sending = under ? under.then(() => this.alone(taskId, read)) : this.alone(taskId, read);
    const ended = sending.then(
      () => {},
      () => {},
    );
    this.forBatch.set(taskId, ended);
    try {
      return await sending;
    } finally {
      if (this.forBatch.get(taskId) === ended) this.forBatch.delete(taskId);
    }
  }

  /** prepare_change's words when a saved revision's record falls back (`recordFallbackWords`). */
  async recordFallbackWords(taskId: string, revision: number): Promise<string | undefined> {
    const branch = await this.options.branch?.(taskId);
    const saved = this.options.tasks.delivery.changePresentation(taskId, branch)?.revisions;
    const story = saved?.find((entry) => entry.revision === revision);
    return story && recordFallbackWords(story, this.records(taskId));
  }

  /** The runbooks' sections for the host's records, read at each draw (`RecordSectionLookup`). */
  private records(taskId: string): RecordSectionLookup {
    return (id) => this.options.cardSection?.(taskId, id);
  }

  /** Local completion validates the committed code and retained files without reaching a forge. */
  async assertLocal(taskId: string, destination: LocalPresentationDestination): Promise<string> {
    const head = await this.options.head(taskId);
    if (!this.options.tasks.delivery.changePresentation(taskId)) {
      const own = this.options.tasks.get(taskId)?.branch;
      // i18n-exempt: served to the crewmate in show_merge_card's and emit_card's answers, never shown to a person
      throw new Error(
        `${own ? `This task's branch ${own}` : "This task's change"} has no prepared story. Prepare it with ${appTool("prepare_change")} before showing its merge card or merging.`,
      );
    }
    const story = this.publishedStory(taskId, undefined, head);
    if (!samePresentationDestination(story.destination, destination))
      throw new Error("The story's local project changed.");
    if (!story.squash)
      throw new Error(
        "Prepare this older local story again with its intended commit subject and body before delivery.",
      );
    await this.checkRetained(story);
    return head;
  }

  /**
   * Publication completeness is independent of checks and of permission to
   * merge. A completion offer passes its revision, so a refusal names the way
   * to a current story.
   */
  async assertPublished(
    taskId: string,
    change: ForgeChange,
    forge: Forge,
    revision?: number,
  ): Promise<ForgeChange> {
    // The story of the change being checked, on its own branch (INF-2490).
    const branch = change.branch;
    const record = this.ledger(taskId, branch, change.number);
    const story = this.publishedStory(taskId, branch, change.headSha, revision, change.number);
    if (!samePresentationDestination(story.destination, await storyDestination(forge)))
      throw new Error("The story's destination or audience changed.");
    if (this.proof.repairGate(taskId, story.head)) this.proof.currentValidation(taskId, story);
    if (!hostedPresentation(story.destination)) return change;
    // A story awaiting its batch carries no description of its own to read back.
    if (!record.published && !record.publication) {
      const commit = this.batchCommit(taskId, branch, change.headSha);
      return {
        ...change,
        ...(commit.squashSubject ? { squashSubject: commit.squashSubject } : {}),
        squashMessage: commit.body,
      };
    }
    if (!record.published) throw new Error("The current story has not been published.");
    for (const asset of nativeAssets(story)) {
      const receipt = this.attachments.receipt(story, branch, asset, change.number);
      if (receipt?.state !== "confirmed" || !receipt.url)
        throw new Error("The current story is missing a confirmed attachment.");
    }
    if (record.published.regionHash !== hash(record.published.region))
      throw new Error("The saved publication record changed.");
    return publishedSquash(
      story,
      record,
      record.published.region,
      change,
      forge.storyInComment === true,
      changeTitle(forge.kind, change),
    );
  }

  /** A completion offer names its revision; the merge path names none and keeps its own words. */
  private publishedStory(
    taskId: string,
    branch: string | undefined,
    head: string,
    revision?: number,
    number?: number,
  ): ChangePresentation {
    const record = this.ledger(taskId, branch, number);
    const story = record.revisions.at(-1);
    if (story && !hostedPresentation(story.destination)) {
      const ready = readyPresentation(record);
      if (!ready || ready.head !== head || (revision !== undefined && ready.revision !== revision))
        throw new Error(
          `The current committed version needs its newest story. Prepare it with ${appTool("prepare_change")}, and on a pushed branch confirm it with ${appTool("open_change")}, before showing its merge card or merging.`,
        );
      return story;
    }
    // Confirmed on its pushed branch, to be published on its batch's pull request.
    if (story && !record.published && !record.publication) {
      const ready = readyPresentation(record);
      if (ready && ready.head === head && (revision === undefined || ready.revision === revision))
        return story;
    }
    if (!story || (!record.published && revision === undefined))
      throw new Error("The current story has not been published.");
    if (
      !record.published ||
      (revision !== undefined && story.revision !== revision) ||
      record.publication?.state !== "confirmed" ||
      record.published?.revision !== story.revision ||
      record.published.head !== head ||
      story.head !== head
    )
      throw new Error(
        `The current story and all evidence must be published and read back before the merge card or merge.${revision === undefined ? "" : ` ${completionWayOut(record, story, head)}`}`,
      );
    return story;
  }

  private async confirm(
    taskId: string,
    branch: string | undefined,
    publication: PresentationPublication,
    at: StoryRequest,
  ): Promise<void> {
    const confirmed = { ...publication, state: "confirmed" as const };
    await this.save(
      taskId,
      branch,
      (record) => ({
        ...this.required(record),
        publication: confirmed,
        published: confirmed,
        reconciled: undefined,
      }),
      at,
    );
  }

  private async save(
    taskId: string,
    branch: string | undefined,
    update: (record: ChangePresentationRecord | undefined) => ChangePresentationRecord,
    at?: StoryRequest,
  ): Promise<void> {
    const previous = this.options.tasks.delivery.presentationFor(taskId, branch, at);
    const record = this.options.tasks.get(taskId);
    const clicked = record && clickedShownRevision(record, branch ?? previous?.branch);
    this.options.tasks.delivery.updateChangePresentation(
      taskId,
      (record) => {
        const next = update(record);
        return { ...next, revisions: keptRevisions(next, clicked) };
      },
      branch,
      at,
    );
    await this.cleanupMedia(taskId, previous?.revisions.flatMap((story) => story.assets) ?? []);
  }

  private async cleanupMedia(taskId: string, assets: PresentationAsset[]): Promise<void> {
    // Every change's story keeps its own files (INF-2490).
    const kept = new Set(
      storyLedgers(this.options.tasks.get(taskId)?.delivery).flatMap((ledger) =>
        ledger.revisions.flatMap((story) => story.assets.map((asset) => asset.file)),
      ),
    );
    for (const asset of assets) {
      if (
        kept.has(asset.file) ||
        this.active.get(taskId)?.has(asset.file) ||
        !asset.file.startsWith(`${taskId}-`) ||
        !/^[A-Za-z0-9_-]+\.(png|jpg|webp|mp4)$/.test(asset.file)
      )
        continue;
      // A failed unlink must not turn a confirmed external write into an uncertain one.
      await rm(join(this.options.mediaDir(taskId), asset.file), { force: true }).catch(() => {
        console.warn("Could not remove superseded story media", taskId, asset.id);
      });
    }
  }

  /** Called only on a host-accepted repair lineage, not an author's arbitrary new story. */
  async refreshConflictOnly(
    taskId: string,
    fromHead: string,
    toHead: string,
    forge: Forge,
    branch: string,
    title: string,
    attests?: (head: string) => boolean,
    number?: number,
  ): Promise<void> {
    await this.serial(taskId, () =>
      this.republishLocked(taskId, toHead, forge, branch, number, title, {
        fromHead,
        remoteOnly: true,
        checks: "passed",
        ...(attests ? { attests } : {}),
      }),
    );
  }

  /**
   * A pushed branch's story confirmed again at an accepted repair's version,
   * where its change joins a batch of the person's own (docs/forge.md,
   * "Batches of your own"): as `refreshConflictOnly` republishes a pull
   * request's story, a new revision with the same words and the content its
   * merge card approved, naming the revision its author confirmed. Called
   * only on a host-accepted repair lineage (`repairedFrom` names its heads);
   * a newer revision its author prepared stays theirs, and nothing happens.
   */
  async confirmRepairedBranch(
    taskId: string,
    branch: string,
    repairedFrom: (head: string) => boolean,
    toHead: string,
    forge: Forge,
  ): Promise<void> {
    await this.serial(taskId, async () => {
      const record = this.options.tasks.delivery.changePresentation(taskId, branch);
      if (!record || record.published || record.publication) return;
      // Unpublished, the story's binding is the one confirmed on the pushed branch.
      const ready = readyPresentation(record) && record.completion;
      const story = record.revisions.at(-1);
      if (!ready || !story || ready.head === toHead || !repairedFrom(ready.head)) return;
      if (!hostedPresentation(story.destination)) return;
      const refreshed = {
        ...(await this.atWidenedAudience(
          await this.withFilesAt(
            this.proof.atRepairVersion(
              story,
              toHead,
              `The accepted repair from ${ready.head} to ${toHead} leaves every view unchanged.`,
            ),
            branch,
          ),
          forge,
        )),
        revision: this.nextRevision(taskId, branch),
      };
      await this.validateCurrent(refreshed, forge, branch, true);
      if (this.proof.repairGate(taskId, refreshed.head))
        this.proof.currentValidation(taskId, refreshed);
      await this.save(taskId, branch, (kept) => ({
        ...this.required(kept),
        revisions: [...this.required(kept).revisions, refreshed],
        completion: {
          revision: refreshed.revision,
          head: toHead,
          contentHash: ready.contentHash,
          refreshOf: ready.refreshOf ?? story.revision,
        },
      }));
    });
  }

  /**
   * A pull request that moved past its published story, read at the merge
   * (INF-2509): the story is republished at the pull request's version, its
   * words unchanged. The pushed branch is the version merged, wherever its
   * commits were made.
   */
  async republishMoved(
    taskId: string,
    change: ForgeChange,
    forge: Forge,
    attests?: (head: string) => boolean,
  ): Promise<void> {
    await this.serial(taskId, () =>
      this.republishLocked(
        taskId,
        change.headSha,
        forge,
        change.branch,
        change.number,
        change.title ?? "",
        { remoteOnly: true, checks: "passed", ...(attests ? { attests } : {}) },
      ),
    );
  }

  /**
   * The revision a completion card shows (INF-2509, INF-1868's answer 5):
   * the one the author named, or, once the pull request moved past it, the
   * host's republication of it at the pushed version. The author vouches for
   * the story at the code they committed, so that code must be the pushed
   * version. Any other mismatch is left for the completion's own refusal.
   */
  async atPushedVersion(
    taskId: string,
    revision: number,
    change: ForgeChange,
    forge: Forge,
    attests?: (head: string) => boolean,
  ): Promise<number> {
    return this.serial(taskId, async () => {
      const record = this.ledger(taskId, change.branch, change.number);
      const published = record.published;
      const newest = record.revisions.at(-1);
      if (
        !published ||
        !newest ||
        !hostedPresentation(newest.destination) ||
        published.revision !== newest.revision ||
        (published.revision !== revision && published.refreshOf !== revision)
      )
        return revision;
      if (published.head === change.headSha) return published.revision;
      const committed = await this.options.head(taskId);
      if (committed !== change.headSha)
        throw new Error(
          `${pushFirst(committed, change.headSha)} Then show the merge card again with presentation ${revision}.`,
        );
      return (
        (await this.republishLocked(
          taskId,
          change.headSha,
          forge,
          change.branch,
          change.number,
          change.title ?? "",
          { remoteOnly: false, checks: "pending", ...(attests ? { attests } : {}) },
        )) ?? revision
      );
    });
  }

  /**
   * The published story again at `toHead`, its words and the content its
   * completion offer approved unchanged, as a new revision that names the
   * one its author published. Only the newest story is republished: a newer
   * revision the author prepared is theirs to publish, and nothing happens.
   * An accepted repair names where it starts; a newer revision stays its
   * author's there too, since approval follows the code (INF-3623).
   * Answers the revision now published, if any.
   */
  private async republishLocked(
    taskId: string,
    toHead: string,
    forge: Forge,
    branch: string,
    number: number | undefined,
    title: string,
    how: {
      fromHead?: string;
      remoteOnly: boolean;
      /** What an older story's description says of the checks: a merge runs after they passed. */
      checks: "pending" | "passed";
      attests?: (head: string) => boolean;
    },
  ): Promise<number | undefined> {
    const at = { number };
    const record = this.ledgerAt(taskId, branch, at);
    const published = record.revisions.find(
      (story) => story.revision === record.published?.revision,
    );
    if (!published || !hostedPresentation(published.destination)) return undefined;
    if (published.head === toHead) return published.revision;
    if (how.fromHead !== undefined && published.head !== how.fromHead)
      throw new Error("The repair does not start from the published story.");
    const latest = record.revisions.at(-1) as ChangePresentation;
    const applicability =
      how.fromHead !== undefined
        ? `The accepted repair from ${how.fromHead} to ${toHead} leaves every view unchanged.`
        : "Captured on an earlier version of this pull request; the story's words did not change.";
    const refreshed = {
      ...(await this.withFilesAt(
        this.proof.atRepairVersion(published, toHead, applicability),
        branch,
      )),
      // A republication that stopped partway left its revision saved: the same one goes on.
      revision:
        latest.revision === published.revision
          ? this.nextRevision(taskId, branch)
          : latest.revision,
    };
    if (
      latest.revision !== published.revision &&
      JSON.stringify(latest) !== JSON.stringify(refreshed)
    )
      return undefined;
    if (latest.revision === published.revision)
      await this.save(
        taskId,
        branch,
        (old) => ({
          ...this.required(old),
          revisions: [...this.required(old).revisions, refreshed],
        }),
        at,
      );
    await this.publishLocked(
      taskId,
      {
        revision: refreshed.revision,
        at,
        which: number !== undefined ? { number } : undefined,
      },
      forge,
      branch,
      published.version === 2 ? published.title : title,
      how.checks,
      undefined,
      how.remoteOnly,
      {
        contentHash: record.published?.contentHash ?? presentationContentHash(published),
        refreshOf: record.published?.refreshOf ?? published.revision,
      },
      undefined,
      how.attests ? { attests: how.attests } : undefined,
    );
    return refreshed.revision;
  }

  /** A story moved to a later version of `branch`, its files taken again there (`retakeFiles`). */
  private async withFilesAt(
    story: ChangePresentation,
    branch: string,
  ): Promise<ChangePresentation> {
    if (!story.files?.length || !this.options.retakeFiles) return story;
    const files = await this.options.retakeFiles(story.taskId, story.files, story.head, branch);
    const { files: _files, ...rest } = story;
    return parseStory({ ...rest, ...(files.length ? { files } : {}) });
  }

  private current(
    taskId: string,
    branch: string,
    revision: number,
    at?: StoryRequest,
  ): ChangePresentation {
    const story = this.ledgerAt(taskId, branch, at).revisions.at(-1);
    // INF-3717 piece 1: the refusal names the branch it read and that
    // branch's newest revision, so a crewmate sees which change it met.
    if (!story || story.revision !== revision)
      throw new Error(
        `Use the newest prepared story revision: ${story ? `the newest for ${branch} is revision ${story.revision}, not ${revision}` : `${branch} has no prepared story`}.`,
      );
    return parseStory(story);
  }
  /** The story ledger of the change on `branch`; undefined names the task's current change. */
  private ledger(
    taskId: string,
    branch: string | undefined,
    number?: number,
  ): ChangePresentationRecord {
    return this.required(this.options.tasks.delivery.changePresentation(taskId, branch, number));
  }
  /** The story ledger one request of `branch` writes to (`TaskDeliveries.presentationFor`). */
  private ledgerAt(
    taskId: string,
    branch: string,
    at: StoryRequest | undefined,
  ): ChangePresentationRecord {
    return this.required(this.options.tasks.delivery.presentationFor(taskId, branch, at));
  }
  /**
   * The next story revision of a branch, counted across all its requests (#354), so a revision a
   * crewmate names is one story whichever request carries it.
   */
  private nextRevision(taskId: string, branch: string | undefined): number {
    const kept = this.options.tasks.delivery.presentationsOn(taskId, branch);
    return (
      Math.max(0, ...kept.flatMap((ledger) => ledger.revisions.map((story) => story.revision))) + 1
    );
  }
  private required(record: ChangePresentationRecord | undefined): ChangePresentationRecord {
    if (!record) throw new Error("Prepare the change story before opening its pull request.");
    return record;
  }
  /**
   * An approved story whose project only became readable by more people
   * since it was saved, bound to the audience read now: its words were
   * written for a stranger, so they carry into the wider audience, and its
   * files upload again under receipts for that audience. Any other change
   * keeps the saved destination, so the publication check still refuses it.
   */
  private async atWidenedAudience(
    story: ChangePresentation,
    forge: Forge,
  ): Promise<ChangePresentation> {
    const current = await storyDestination(forge);
    return widenedAudience(story.destination, current)
      ? parseStory({ ...story, destination: current })
      : story;
  }
  private async validateCurrent(
    story: ChangePresentation,
    forge: Forge,
    branch: string,
    remoteOnly = false,
  ): Promise<void> {
    await this.validatePrepared(story, forge, remoteOnly);
    if (!forge.branchHead || (await forge.branchHead(branch)) !== story.head)
      throw new Error(
        "The pushed code does not match this story. Push the reviewed version first.",
      );
  }
  private async validatePrepared(
    story: ChangePresentation,
    forge: Forge,
    remoteOnly: boolean,
  ): Promise<void> {
    if (!remoteOnly && (await this.options.head(story.taskId)) !== story.head)
      throw new Error("The code changed after this story was prepared.");
    if (!samePresentationDestination(story.destination, await storyDestination(forge)))
      throw new Error("The publication destination or audience changed.");
    await this.checkRetained(story);
  }
  private async checkRetained(story: ChangePresentation): Promise<void> {
    await checkRetained(this.options.mediaDir, story);
  }
  private async serial<T>(
    taskId: string,
    run: () => Promise<T>,
    staged: PresentationAsset[] = [],
  ): Promise<T> {
    for (let under = this.forBatch.get(taskId); under; under = this.forBatch.get(taskId))
      await under;
    return this.alone(taskId, run, staged);
  }
  private async alone<T>(
    taskId: string,
    run: () => Promise<T>,
    staged: PresentationAsset[] = [],
  ): Promise<T> {
    if (this.active.has(taskId))
      throw new Error("A story operation is already in progress for this task.");
    this.active.set(taskId, new Set(staged.map((asset) => asset.file)));
    try {
      return await run();
    } finally {
      this.active.delete(taskId);
    }
  }
}
