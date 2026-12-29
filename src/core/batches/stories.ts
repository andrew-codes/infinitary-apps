import type { BatchChange, BatchMember, BatchRecord, OpenBatch } from "@shared/batches";
import type { Said } from "@shared/i18n/said";
import type { RepoView } from "@shared/repos";
import {
  BATCH_STORIES_MARKER,
  type Forge,
  type ForgeChange,
  ForgeWriteError,
  isSignInForgeFailure,
  isTransientForgeFailure,
  presentationBodyLimit,
  presentationCommentLimit,
} from "../forge";
import type { BatchesOptions } from "./batches";
import {
  BATCH_DESCRIPTION_WORDS,
  type BatchLimits,
  batchDescription,
  batchOfOneDescription,
} from "./description";
import { turnRead } from "./turns";
import { BATCH_WORDS } from "./words";

/**
 * A batch pull request's words (docs/forge.md, "Batches of your own"): its
 * title, its description and the app's own comments that carry the stories
 * past it, written again at the version just read once its members change.
 * `Batches` owns the record and its passes; these are the steps it hands
 * over.
 */
export type StoriesOwner = {
  options: Pick<BatchesOptions, "note" | "story" | "approved">;
  record: (repoId: string) => BatchRecord;
  stillAt: (repo: RepoView) => boolean;
  label: (repo: RepoView, open: OpenBatch) => string;
};

/** A host on which the app can read, write and delete its own comments, to keep a batch's stories there. */
type CommentingForge = Forge &
  Required<Pick<Forge, "ownComments" | "writeComment" | "deleteComment">>;
const keepsComments = (forge: Forge): forge is CommentingForge =>
  Boolean(forge.ownComments && forge.writeComment && forge.deleteComment);

/**
 * The changes whose story the batch's words do not carry this time:
 * `missing` could not be written now, as a picture that could not be sent,
 * and is tried again on each pass; `tooLong` is longer than the host keeps
 * in the place left for it, so the batch cannot carry it at this version.
 */
export type Uncarried = { missing: BatchMember[]; tooLong: BatchMember[] };

/**
 * The batch pull request's title. A batch of one carries its change's own.
 * A batch of several says how many it carries in the app's plain words, without
 * rewriting any member’s chosen name.
 */
export function batchTitle(members: readonly Pick<BatchChange, "title">[]): string {
  return members.length === 1
    ? (members[0] as Pick<BatchChange, "title">).title
    : `merge ${members.length} approved changes`;
}

/**
 * The described mark for an early run's words at its commit (`followTrial`): that commit becomes
 * the batch's version once promoted, and its words then name the fix as not approved yet, so
 * the batch's own mark differs and the promoted batch is described again before it merges.
 */
export function trialMark(head: string): string {
  return `trial ${head}`;
}

export class BatchStories {
  /**
   * The version of each project's open batch whose pull request this run
   * read carrying the batch's own title and description, or an early run's
   * commit carrying the run's words (`trialMark`). Nothing is kept
   * across a restart, so the first pass after one reads it again.
   */
  readonly described = new Map<string, string>();
  /** The changes of each project whose missing story this run already said, by task and version. */
  private readonly storyless = new Map<string, Set<string>>();
  /** Each waiting change whose story's files this run sent, by task and version. */
  private readonly sent = new Set<string>();
  /** What each project still sends ahead, one story after another. */
  private readonly sending = new Map<string, { changes: BatchMember[]; done: Promise<void> }>();

  constructor(private readonly host: StoriesOwner) {}

  /**
   * Send the pictures of `changes`' stories while they wait (docs/forge.md, "Sent ahead of a
   * start"): each goes where the project lives once, so the pull request that carries them opens
   * with none left to send. One the host refused goes when that pull request opens, or with the
   * next change that fits. One whose answer never came, as when the app closed meanwhile, may be
   * there already: it is never sent again by itself (`StoryAttachments.upload`), and the batch's
   * words go without that change's story.
   */
  sendAhead(repo: RepoView, changes: readonly BatchMember[], forge: Forge): void {
    const under = this.sending.get(repo.id);
    if (under) {
      under.changes = [...changes];
      return;
    }
    const sending = { changes: [...changes], done: Promise.resolve() };
    this.sending.set(repo.id, sending);
    sending.done = (async () => {
      for (let next = sending.changes.shift(); next; next = sending.changes.shift()) {
        const version = `${next.taskId} ${next.head}`;
        if (this.sent.has(version) || !this.waits(repo, next)) continue;
        try {
          await this.host.options.story(next, forge);
          this.sent.add(version);
        } catch (caught) {
          const why = caught instanceof Error ? caught.message : caught;
          console.warn("[batches] sending a waiting change's pictures ahead:", why);
        }
      }
      this.sending.delete(repo.id);
    })();
  }

  /** Whether a change still waits in line at this version, approved, for this same address. */
  private waits(repo: RepoView, { taskId, head }: BatchMember): boolean {
    const { line } = this.host.record(repo.id);
    return (
      this.host.stillAt(repo) &&
      line.some((entry) => entry.taskId === taskId && entry.head === head) &&
      this.host.options.approved(taskId, head, repo) === true
    );
  }

  /** A waiting change's story was confirmed again and may hold other pictures. */
  revised({ taskId, head }: Pick<BatchChange, "taskId" | "head">): void {
    this.sent.delete(`${taskId} ${head}`);
  }

  /** The end of what is being sent ahead for a project, or now with nothing. */
  settled(repoId: string): Promise<void> {
    return this.sending.get(repoId)?.done ?? Promise.resolve();
  }

  async openRequest(
    open: OpenBatch,
    forge: Forge,
    /** The branch the batch is offered onto; absent, the host's default branch. */
    into?: string,
  ): Promise<{ change: ForgeChange; comments: string[]; uncarried: Uncarried }> {
    const { body, comments, uncarried } = await this.body(open, forge);
    const change = await forge.openChange({
      branch: open.branch,
      title: this.title(open.members),
      body,
      ...(into ? { base: into } : {}),
    });
    return { change, comments, uncarried };
  }

  /**
   * Give the open pull request the batch's own title and description once
   * its members changed, and the comments that carry the stories past it.
   * A host replaces a description only at the version, words and title just
   * read, so the pull request is read first; a rewrite the host did not take
   * is sent again on the next pass.
   */
  async describe(
    repo: RepoView,
    open: OpenBatch,
    forge: Forge,
    /** `open` is the early run with the held batch's fix (`followTrial`), its last member the fix. */
    trial = false,
  ): Promise<void> {
    if (!forge.updateChangeBody || open.number === undefined) return;
    const held = await forge.changeFor(open.branch, { number: open.number });
    if (!held || held.number !== open.number || held.headSha !== open.head) return;
    const { body, comments, uncarried } = await this.body(open, forge, trial);
    const title = this.title(open.members);
    if ((held.body ?? "") !== body || held.title !== title) {
      try {
        await forge.updateChangeBody(held, body, title);
      } catch (caught) {
        // The pull request changed between the read and the write: the next pass reads it again.
        if (
          caught instanceof ForgeWriteError &&
          caught.outcome === "failed" &&
          caught.failure === "refused"
        )
          return;
        throw caught;
      }
    }
    if (await this.continueIn(forge, open.number, comments, false))
      this.wrote(repo, open, uncarried, trial ? trialMark(open.head) : open.head);
  }

  /**
   * Keep the app's own comments that carry the stories past the batch's
   * description equal to `comments`, in order: a changed one is rewritten,
   * a missing one posted and one left over deleted, so none still carries a
   * story the batch no longer holds. A pull request just opened has none to
   * read. Answers whether they are in step: one the host refused is tried
   * again on a later pass, from a fresh reading, and the batch goes on.
   */
  async continueIn(
    forge: Forge,
    number: number,
    comments: readonly string[],
    opened: boolean,
  ): Promise<boolean> {
    if (!keepsComments(forge)) return true;
    if (opened && comments.length === 0) return true;
    try {
      const held = opened ? [] : await forge.ownComments(number, BATCH_STORIES_MARKER);
      for (const [index, body] of comments.entries()) {
        const kept = held[index];
        if (kept?.body !== body) await forge.writeComment(number, body, kept?.id);
      }
      for (const left of held.slice(comments.length)) await forge.deleteComment(number, left.id);
      return true;
    } catch (caught) {
      // A sign-in, the network or a busy host: the pass reads again.
      if (isSignInForgeFailure(caught) || isTransientForgeFailure(caught)) throw caught;
      console.warn(
        "[batches] could not write the comments that carry the batch's stories:",
        caught instanceof Error ? caught.message : caught,
      );
      return false;
    }
  }

  /**
   * The pull request holds the batch's words at this version. Each story it
   * does not carry is said once for that version of its change: one too long
   * for the host as such, and one that could not be written as missing, for
   * which the description is written again on each pass until it is there.
   * Once nothing is missing, nothing is written again until the batch changes.
   */
  wrote(repo: RepoView, open: OpenBatch, uncarried: Uncarried, mark: string = open.head): void {
    const { missing, tooLong } = uncarried;
    this.tell(repo, open, "long", tooLong, BATCH_WORDS.storyTooLong);
    this.tell(repo, open, "missing", missing, BATCH_WORDS.noStory);
    if (missing.length) return;
    this.described.set(repo.id, mark);
    if (tooLong.length === 0) this.storyless.delete(repo.id);
  }

  /** Say the changes not told yet at their version, in one Activity line. */
  private tell(
    repo: RepoView,
    open: OpenBatch,
    why: "long" | "missing",
    members: readonly BatchMember[],
    words: (project: string, label: string, titles: readonly string[]) => Said,
  ): void {
    const told = this.storyless.get(repo.id) ?? new Set<string>();
    const fresh = members.filter((member) => !told.has(`${why} ${member.taskId} ${member.head}`));
    if (fresh.length === 0) return;
    for (const member of fresh) told.add(`${why} ${member.taskId} ${member.head}`);
    this.storyless.set(repo.id, told);
    this.host.options.note(
      words(
        repo.name,
        this.host.label(repo, open),
        fresh.map((member) => member.title),
      ),
    );
  }

  /**
   * The pull request's description, the comments that carry the stories it
   * cannot hold, and the changes whose story could not be written into
   * either this time. A batch of one reads as that change's own pull request
   * does: the words around its story, then the story. A batch of several
   * lists its changes, then carries each one's story under its title, within
   * the host's limits (`batchDescription`).
   */
  private async body(
    open: OpenBatch,
    forge: Forge,
    trial = false,
  ): Promise<{ body: string; comments: string[]; uncarried: Uncarried }> {
    const stories = await turnRead(() =>
      Promise.all(
        open.members.map((member) => this.host.options.story(member, forge).catch(() => undefined)),
      ),
    );
    // Named by number, so the host links the batch from each outside pull request it carries.
    const outside = open.members.flatMap((member) =>
      member.fork !== undefined && member.number !== undefined
        ? [
            forge.label({
              number: member.number,
              branch: member.branch,
              headSha: member.head,
              url: null,
            }),
          ]
        : [],
    );
    const kept = open.members.flatMap((member) =>
      member.generatedKept?.length ? [{ title: member.title, files: member.generatedKept }] : [],
    );
    const notes = [
      ...(outside.length ? [BATCH_DESCRIPTION_WORDS.outside(outside)] : []),
      ...(kept.length ? [BATCH_DESCRIPTION_WORDS.generatedKept(kept)] : []),
    ];
    if (open.members.length === 1) {
      const { body, tooLong } = batchOfOneDescription(
        stories[0],
        notes,
        this.limits(forge).description,
      );
      return {
        body,
        comments: [],
        uncarried: {
          missing: stories[0] ? [] : open.members,
          tooLong: tooLong ? open.members : [],
        },
      };
    }
    const { body, comments, unplaced, tooLong } = batchDescription(
      open.members.map((member, index) => ({
        title: member.title,
        region: stories[index]?.region,
      })),
      this.limits(forge),
      trial ? open.members.at(-1)?.title : undefined,
      notes,
    );
    return {
      body,
      comments,
      uncarried: {
        missing: open.members.filter(
          (_member, index) => !stories[index] || unplaced.includes(index),
        ),
        tooLong: open.members.filter((_member, index) => tooLong.includes(index)),
      },
    };
  }

  /** What the project's host keeps: a description, and a comment where the app can write one. */
  private limits(forge: Forge): BatchLimits {
    return {
      description: presentationBodyLimit(forge.kind),
      comment: keepsComments(forge) ? presentationCommentLimit(forge.kind) : 0,
    };
  }

  title(members: readonly BatchMember[]): string {
    return batchTitle(members);
  }
}
