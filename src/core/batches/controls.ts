import { AsyncLocalStorage } from "node:async_hooks";
import {
  type BatchAsk,
  type BatchAsks,
  type BatchControl,
  type BatchRecord,
  type OpenBatch,
  pauseAfter,
} from "@shared/batches";
import { englishOf, type Said } from "@shared/i18n/said";
import type { RepoView } from "@shared/repos";
import { ForgeError } from "../forge";
import { fetchFailure, hostSaid } from "../workspace/fetchFailure";
import { gitFailure } from "../workspace/git";
import { asked, carriedOut, START_TRIES_MS, withoutFailure } from "./asks";
import type { BatchesOptions } from "./batches";
import { carried, pausedAt, reopened, resumed } from "./line";
import type { BatchMerges } from "./merge";
import type { BatchTurns } from "./turns";
import { BATCH_WORDS } from "./words";

/** What the controls reach of `Batches`, the owner of each project's record and its turns. */
export type BatchControlsOwner = {
  options: Pick<
    BatchesOptions,
    "repos" | "now" | "live" | "note" | "settle" | "forgeFor" | "startFailed"
  >;
  record: (repoId: string) => BatchRecord;
  save: (repoId: string, record: BatchRecord) => BatchRecord;
  /** Whether a turn at the project's record runs or waits now. */
  busy: (repoId: string) => boolean;
  /** A person's write goes ahead of waiting passes and is never dropped. */
  turns: Pick<BatchTurns, "take" | "job">;
  pass: (repoId: string) => Promise<void>;
  turnFailed: (repoId: string, caught: unknown) => void;
  label: (repo: RepoView, open: OpenBatch) => string;
  atBatchAddress: (repo: RepoView, open: OpenBatch) => boolean;
  closeAndReadBack: BatchMerges["closeAndReadBack"];
  resumePush: (repo: RepoView, record: BatchRecord) => Promise<BatchRecord>;
  recombine: (repo: RepoView, record: BatchRecord, join: "none") => Promise<BatchRecord>;
  clashesEnded: (repoId: string) => void;
};

/** Why a start's own work threw, in words a panel can show: a cut git command says nothing itself. */
function whyFailed(caught: unknown): Pick<NonNullable<BatchAsks["failed"]>, "reason" | "said"> {
  if (caught instanceof ForgeError) return { reason: caught.message };
  const { kind, said } = fetchFailure(caught);
  if (kind === "timeout")
    return { reason: englishOf(BATCH_WORDS.startCut), said: BATCH_WORDS.startCut };
  return { reason: hostSaid(caught) || said || gitFailure(caught) };
}

export class BatchControls {
  /** Runs work in the context the app started in, outside whichever request asks for it. */
  private readonly outsideAsks = AsyncLocalStorage.snapshot();

  constructor(private readonly owner: BatchControlsOwner) {}

  /**
   * The captain's control of a project's batches (docs/forge.md, "Batch controls"), from the
   * Batches panel or the first mate (`wake`). Start now forms the next batch from the
   * changes in line that fit, whatever the gap or a pause, and the gap counts from it. Pause holds new batches
   * past the gap until Resume or Start now; Resume lets the next pass form one once the gap
   * passed. These three are saved and answered at once (`ask`). Stop closes the open batch's
   * pull request at the version it names, reads it back, deletes its branch and puts its
   * changes back at the front of the line with their approvals, and pauses new batches. A held
   * batch is answered by its repair or Try again, never stopped, and a batch in the host's
   * merge queue or whose merge was sent is past stopping. Answers the refusal, worded where it
   * is shown, or nothing.
   */
  async control(repoId: string, control: BatchControl, wake = false): Promise<Said | undefined> {
    return control.control === "stop"
      ? this.stop(repoId, control.head)
      : this.ask(repoId, {
          control: control.control,
          at: this.owner.options.now(),
          ...(wake ? { wake: true } : {}),
        });
  }

  private async stop(repoId: string, head: string): Promise<Said | undefined> {
    let settled: string[] = [];
    let stopped: { repo: RepoView; open: OpenBatch } | undefined;
    const { turns } = this.owner;
    const refused = await turns.take(repoId, "write", async (): Promise<Said | undefined> => {
      const repo = this.owner.options.repos.get(repoId);
      const record = this.owner.record(repoId);
      if (!repo) return BATCH_WORDS.controlNotBatched(repoId);
      const open = record.open;
      if (!open || open.head !== head || !this.owner.atBatchAddress(repo, open))
        return BATCH_WORDS.stopEnded;
      const label = this.owner.label(repo, open);
      if (open.hold) return BATCH_WORDS.stopHeld(label);
      if (open.queued === open.head) return BATCH_WORDS.stopQueued(label);
      if (open.unconfirmed) return BATCH_WORDS.stopUnconfirmed(label);
      if (open.number === undefined) return BATCH_WORDS.stopOpening;
      const closed = await this.owner
        .closeAndReadBack(repo, record, (at) => reopened(record, at, true))
        .catch((caught: unknown) => {
          // The close may have gone through though its reading failed, and a later pass takes
          // a closed pull request back into the line, so the pause the captain asked for is
          // saved now: no new batch forms from it whatever that reading finds.
          console.warn("[batches] could not read a stopped batch back:", caught);
          this.owner.save(repoId, pausedAt(this.owner.record(repoId), this.owner.options.now()));
          settled = record.line.map((change) => change.taskId);
          return "unread" as const;
        });
      if (closed === "unread") return BATCH_WORDS.stopUnread(label);
      if (closed === "ended") return BATCH_WORDS.stopEnded;
      if (closed === "still-open") return BATCH_WORDS.stopStillOpen(label);
      settled = [...open.members, ...record.line].map((change) => change.taskId);
      stopped = { repo, open };
      return undefined;
    });
    if (settled.length) this.owner.options.settle(settled);
    if (stopped) await this.cancelChecks(stopped.repo, stopped.open);
    return refused;
  }

  /**
   * Save a Start now, Pause or Resume and answer at once: a turn at the project's record can
   * run for minutes, and an ask kept in memory alone went with the app when it closed. A Start
   * now that the record already refuses is refused here; while a turn runs, whether the line's
   * changes can go may be about to change, so only its own turn reads that.
   */
  private ask(repoId: string, ask: BatchAsk): Said | undefined {
    const repo = this.owner.options.repos.get(repoId);
    if (repo?.delivery !== "queue-pr") return BATCH_WORDS.controlNotBatched(repo?.name ?? repoId);
    const record = this.owner.record(repoId);
    if (ask.control === "start-now") {
      if (record.open)
        return BATCH_WORDS.startOpen(
          repo.name,
          this.owner.label(repo, record.open),
          pauseAfter(record, repo.batchAsks) !== undefined,
        );
      if (
        !record.pushing &&
        (!record.line.length || (!this.owner.busy(repoId) && !this.canStart(record)))
      )
        return BATCH_WORDS.startEmpty(repo.name);
    }
    this.owner.options.repos.recordBatchAsks(repoId, asked(repo.batchAsks, ask));
    const { turns } = this.owner;
    // Outside the ask's own request, whose limit would end the work it has already answered for.
    void this.outsideAsks(() =>
      (ask.control === "start-now"
        ? turns.job(repoId, () => this.carry(repoId))
        : turns.take(repoId, "write", () => this.carry(repoId, false))
      ).catch((caught: unknown) => this.owner.turnFailed(repoId, caught)),
    );
    return undefined;
  }

  /** Whether the next batch would carry any of the line, as a pass forms it once the gap passed. */
  private canStart(record: BatchRecord): boolean {
    return carried(record, "none", (taskId) => !this.owner.options.live(taskId)).length > 0;
  }

  /**
   * Carry out every saved ask, oldest first, inside a turn at the project's record. Each leaves
   * the saved list only after what it asked for is on the record, so one cut short by the app
   * closing is carried out again, which changes nothing twice. A Start now whose push was cut
   * throws and stays, and the asks behind it with it. A start combines, so only a turn that can
   * start over carries one (`starts`): the pass that runs or waits as it is pressed, or a job.
   */
  async carry(repoId: string, starts = true): Promise<void> {
    for (;;) {
      const repo = this.owner.options.repos.get(repoId);
      const ask = repo?.batchAsks?.waiting[0];
      if (!repo || !ask) return;
      if (ask.control === "start-now") {
        if (!starts) return;
        await this.carryStart(repo, ask);
        continue;
      }
      const record = this.owner.record(repoId);
      if (repo.delivery === "queue-pr")
        this.owner.save(
          repoId,
          ask.control === "pause" ? pausedAt(record, ask.at) : resumed(record),
        );
      this.askDone(repoId);
      if (record.line.length) this.owner.options.settle(record.line.map((change) => change.taskId));
      if (ask.control === "resume") void this.owner.pass(repoId);
    }
  }

  /**
   * A batch is open on the record: it answers a start that failed before it, and the Start now it
   * came from, whose turn can still start over while it follows that batch. Carried out again
   * there, the start would undo a Stop pressed meanwhile. One that waits to lift a pause still
   * waits.
   */
  opened(repoId: string, { paused }: BatchRecord): void {
    const { repos } = this.owner.options;
    const asks = repos.get(repoId)?.batchAsks;
    if (!asks) return;
    const [first, ...behind] = asks.waiting;
    const waiting = first?.control === "start-now" && !paused ? behind : asks.waiting;
    if (asks.failed || waiting !== asks.waiting)
      repos.recordBatchAsks(repoId, { ...withoutFailure(asks), waiting });
  }

  /** Form the batch a saved Start now asked for; one already open, as from an earlier try, answers it. */
  private async carryStart(repo: RepoView, ask: BatchAsk): Promise<void> {
    let failed: Pick<NonNullable<BatchAsks["failed"]>, "reason" | "said"> | undefined;
    const said = (words: Said) => ({ reason: englishOf(words), said: words });
    const waiting = this.owner.record(repo.id).line.map((change) => change.taskId);
    try {
      if (repo.delivery !== "queue-pr") failed = said(BATCH_WORDS.controlNotBatched(repo.name));
      else {
        let record = this.owner.save(repo.id, resumed(this.owner.record(repo.id)));
        record = await this.owner.resumePush(repo, record);
        if (!record.open && !this.canStart(record))
          failed = said(BATCH_WORDS.startEmpty(repo.name));
        else if (!record.open) {
          record = await this.owner.recombine(repo, record, "none");
          this.owner.clashesEnded(repo.id);
          if (!record.open) {
            failed = said(BATCH_WORDS.startNone);
            this.owner.options.settle(waiting);
          }
        }
      }
    } catch (caught) {
      const record = this.owner.record(repo.id);
      if (!record.open) {
        if (record.pushing && this.owner.options.now() - ask.at < START_TRIES_MS) throw caught;
        failed = whyFailed(caught);
      } else this.owner.turnFailed(repo.id, caught);
    }
    const [first] = this.owner.options.repos.get(repo.id)?.batchAsks?.waiting ?? [];
    // The batch it formed answered it as it opened (`opened`): what waits now was asked since.
    if (first?.control !== "start-now" || first.at !== ask.at) return;
    const at = this.owner.options.now();
    // A second press while this one ran joined it, and may have added the first mate's mark.
    const { wake } = first;
    this.askDone(repo.id, failed ? { at, ...failed } : undefined);
    if (!failed) return;
    this.owner.options.note(BATCH_WORDS.startFailed(repo.name, failed.said ?? failed.reason));
    if (wake) this.owner.options.startFailed?.({ repo, reason: failed.reason, at });
  }

  private askDone(repoId: string, failed?: BatchAsks["failed"]): void {
    const asks = this.owner.options.repos.get(repoId)?.batchAsks;
    if (asks) this.owner.options.repos.recordBatchAsks(repoId, carriedOut(asks, failed));
  }

  /**
   * Cancel the runs still going at a stopped batch's version, once its pull request read
   * closed: they can no longer merge anything. Outside the project's turn, since nothing
   * here changes its record; a refusal is one Activity line and the stop stands.
   */
  private async cancelChecks(repo: RepoView, open: OpenBatch): Promise<void> {
    const forge = this.owner.options.forgeFor(repo);
    if (!forge.cancelChecks) return;
    try {
      await forge.cancelChecks({
        number: open.number,
        branch: open.branch,
        headSha: open.head,
        url: open.url ?? null,
      });
    } catch (caught) {
      this.owner.options.note(
        BATCH_WORDS.checksNotCancelled(
          repo.name,
          this.owner.label(repo, open),
          caught instanceof Error ? caught.message : String(caught),
        ),
      );
    }
  }
}
