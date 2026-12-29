import { join } from "node:path";
import type { InvokeRequest } from "@shared/ipc";
import { OUTSIDE_FILES_STAY_CHANGE } from "@shared/savedOutsideData";
import type { PlacedState, WorkOrderRequest, WorkOrderResponse } from "@shared/work";
import { contractChange, listsChange } from "../connection/contractChanges";
import {
  ClaudeFiles,
  ClearedFiles,
  conversationFiles,
  dueInRunning,
  dueRule,
  keptOutputs,
  keptTaskFolders,
  removeNamedFiles,
  removeSavedFiles,
  savedOutputs,
  storeDue,
} from "../integrations";
import { crewmateResumeToken } from "../orchestrator/crewSession";
import { type ConversationFacts, conversationWorking } from "../session/conversationRules";
import { type ScrubRule, scrubValue } from "../storage/outsideDataScrub";
import { HANDOVER_IN_DIR_NAME } from "../tasks/handoverFiles";
import { jobEndedAt } from "./placedTasks";
import type { Held } from "./sessionHostHeld";
import type { SessionHostOpen } from "./sessionHostOpen";
import type { SessionHostOptions } from "./sessionHostOptions";
import { messageOf, type SessionHostOutbox } from "./sessionHostOutbox";
import { rewriteSessionRecords } from "./sessionRecordFiles";

const OUTSIDE_FILES_STAY = contractChange(OUTSIDE_FILES_STAY_CHANGE);

type Asked = WorkOrderRequest<"inf:session:delete-outside">[0];
type Answer = WorkOrderResponse<"inf:session:delete-outside">;

/** What replacing words from outside leans on of `SessionHost`, which holds the conversation. */
type OutsideHost = {
  readonly now: () => number;
  readonly outbox: Pick<SessionHostOutbox, "replaceDue">;
  readonly opens: Pick<SessionHostOpen, "open">;
  log(line: string): void;
  facts(held: Held): ConversationFacts;
  releaseConversation(held: Held): Promise<void>;
};

/** A job's end as it is told to the home, asked again after each drop until answered. */
type ToldEnd = InvokeRequest<"inf:work:job-exit">[0]["exit"];

/**
 * How a `SessionHost` replaces the words from outside a task holds here,
 * once due (`inf:session:delete-outside`; docs/helper.md, "Words from
 * outside").
 */
export class SessionHostOutside {
  /** What an order still to be finished need not read again, by task. */
  private readonly unfinished = new Map<string, ClearedFiles>();
  /** Each job's end asked of the home and not answered yet, by task. */
  private readonly telling = new Map<string, Set<ToldEnd>>();

  constructor(
    private readonly options: SessionHostOptions,
    private readonly host: OutsideHost,
  ) {}

  /** Tells the home a job's end with `tell`, whose words are replaced in memory too until it answers. */
  async whileTelling<T>(task: string, end: ToldEnd, tell: (end: ToldEnd) => Promise<T>) {
    const ends = this.telling.get(task) ?? new Set();
    this.telling.set(task, ends.add(end));
    try {
      return await tell(end);
    } finally {
      ends.delete(end);
      if (ends.size === 0 && this.telling.get(task) === ends) this.telling.delete(task);
    }
  }

  /**
   * Removes the files from outside the order names from the hand-over
   * folder first, whatever the conversation is doing, and then replaces its
   * due words; a file that stays holds up none of them
   * (`outside-files-stay.md`).
   */
  async answer(held: Held, asked: Asked): Promise<Answer> {
    if (held.removed) return { status: "unchanged", files: [] };
    const stays = await removeSavedFiles(this.handedOverTo(held), asked.files ?? []);
    const [first] = stays;
    // An older home takes any answer for a removal and never asks for the file again.
    if (first && !listsChange(this.options.homeChanges?.(), OUTSIDE_FILES_STAY)) throw first.error;
    // i18n-exempt: a line in this computer's own log, read in English like its others
    for (const { error } of stays)
      this.host.log(`${held.task}'s file from outside stays: ${messageOf(error)}`);
    const answer: Answer = asked.filesOnly
      ? { status: "unchanged", files: [] }
      : await this.replaceWords(held, asked);
    return { ...answer, ...(first ? { stays: stays.map(({ file }) => file) } : {}) };
  }

  private handedOverTo(held: Held): string {
    return join(this.options.tasks.folders(held.task).temp, HANDOVER_IN_DIR_NAME);
  }

  /**
   * Replaces what is due in the conversation's record, the Claude client's
   * own files for it, the outputs saved beside it, kept working files'
   * included, and what waits here for the home: only between its turns and
   * with nothing of its client's own still running. A conversation open here
   * is let go of first when its own files hold something due, so no writer
   * holds them and nothing of them stays in memory, and opened again from
   * them as the home opened it. The Antigravity program's own store goes
   * whole when the home or the conversation's text says it holds some; that
   * conversation is left for its home to open anew.
   */
  private async replaceWords(held: Held, asked: Asked): Promise<Answer> {
    const folders = this.options.tasks.folders(held.task);
    if (this.working(held)) return { status: "waiting", files: [] };
    const rule = dueRule(asked.kinds);
    const token = held.session ? crewmateResumeToken(held.session.resume()) : undefined;
    const claude = this.options.claudeConfigDirs?.();
    const conversation = await conversationFiles(
      { dir: folders.root, ...(token ? { token } : {}) },
      claude ? await ClaudeFiles.list(claude) : undefined,
    );
    // No conversation holds these: a command or this app wrote each, beside it.
    const outputs = new Set([
      ...(await savedOutputs(folders.root)),
      ...(await keptOutputs(keptTaskFolders(this.options.tasks.kept.dir).get(held.task))),
    ]);
    const cleared = this.unfinished.get(held.task) ?? new ClearedFiles();
    this.unfinished.set(held.task, cleared);
    const {
      due: found,
      unread,
      named,
    } = await cleared.dueIn(
      [...conversation, ...outputs].filter((file) => !this.isWritten(held, file)),
      asked,
      undefined,
    );
    await removeNamedFiles(this.handedOverTo(held), named, asked.files);
    const { store, due } =
      asked.store === undefined
        ? { due: found }
        : await storeDue(folders.sessions, found, asked.store, outputs);
    // i18n-exempt: a line in this computer's own log, read in English like its others
    if (unread.length > 0) this.host.log(`${held.task}'s words from outside: ${unread.join("; ")}`);
    // A turn may have started while the files were read.
    if (this.working(held)) return { status: "waiting", files: [] };
    const session = store || due.some(({ file }) => !outputs.has(file)) ? held.session : null;
    const reopen =
      session && held.spec
        ? { spec: held.spec, resume: crewmateResumeToken(session.resume()), renewal: held.renewal }
        : undefined;
    if (session) await this.host.releaseConversation(held);
    // Before the text that says it is due: what cannot go now is found due again.
    if (store) await this.options.tasks.removeProgramStore(held.task);
    // Its home must hear that the store went, or it has the next one removed for nothing.
    const later = (error: unknown) => {
      if (!store) throw error;
      // i18n-exempt: a line in this computer's own log, read in English like its others
      this.host.log(`${held.task}'s words from outside stay for now: ${messageOf(error)}`);
      return { changed: [], replaced: 0, finished: false };
    };
    const written = await rewriteSessionRecords(
      folders.sessions,
      due,
      rule,
      asked.legacy,
      () => this.working(held) || due.some(({ file }) => this.isWritten(held, file)),
    ).catch(later);
    const unanswered = await this.replaceUnanswered(held, rule).catch(later);
    const replaced = written.replaced + unanswered.replaced;
    const running = this.options.runningOutputs?.(held.task) ?? [];
    // What it could not read, or was written again each time its replacement was, and what a command
    // still running printed, keeps its words until the home asks again.
    const finished =
      written.finished &&
      unanswered.finished &&
      unread.length === 0 &&
      !(await dueInRunning(running, rule, asked.legacy, this.host.now()).catch(
        (error: unknown) => !later(error).finished,
      ));
    if (finished) this.unfinished.delete(held.task);
    const status = !finished ? "waiting" : store || replaced > 0 ? "changed" : "unchanged";
    const files = written.changed;
    // Its home opens it anew itself.
    if (store) return { status, files, storeWent: true };
    // The home opens it again itself, after routing it (`reattach-only-open.md`).
    if (reopen && asked.holdReopen) {
      held.heldRenewal = reopen.renewal;
      return { status, files, reopen: true };
    }
    const state = reopen ? await this.reopen(held, reopen) : undefined;
    return { status, files, ...(state ? { state } : {}) };
  }

  private async reopen(
    held: Held,
    {
      spec,
      resume,
      renewal,
    }: Pick<Held, "renewal"> & {
      spec: NonNullable<Held["spec"]>;
      resume: string | undefined;
    },
  ): Promise<PlacedState | undefined> {
    try {
      const state = await this.host.opens.open(held, { ...spec, ...(resume ? { resume } : {}) });
      // The session it started over from earlier still stands until a turn of it finishes.
      held.renewal ??= renewal;
      return state;
    } catch (error) {
      // i18n-exempt: a line in this computer's own log, read in English like its others
      this.host.log(`${held.task}'s conversation did not open again: ${messageOf(error)}`);
      return undefined;
    }
  }

  /**
   * Replaces what is due in the events and the jobs' ends the home has not
   * answered. Each file's one writer replaces it there, since the app adds
   * to both and holds them in memory too.
   */
  private async replaceUnanswered(
    held: Held,
    rule: ScrubRule,
  ): Promise<{ replaced: number; finished: boolean }> {
    const scrub = (value: unknown, at: number) => scrubValue(value, rule, at);
    const events = await this.host.outbox.replaceDue(held, scrub);
    const jobs = this.options.tasks.replaceInJobs(held.task, scrub);
    // What a send after a drop carries, dated as its row is: words whose opening mark was cut off have no date of their own.
    const ended = new Map(
      this.options.tasks.jobs(held.task).map((job) => [job.id, jobEndedAt(job)]),
    );
    for (const end of this.telling.get(held.task) ?? [])
      end.tail = scrub(end.tail, ended.get(end.jobId) ?? this.host.now()).value as string;
    return {
      replaced: events.replaced + jobs.replaced,
      finished: events.finished && jobs.finished,
    };
  }

  /** Whether a running command still writes the file: its last words may be the rest of a passage in it. */
  private isWritten(held: Held, file: string): boolean {
    const running = this.options.runningOutputs?.(held.task) ?? [];
    return running.some((output) => output.file === file);
  }

  private working(held: Held): boolean {
    return conversationWorking(this.host.facts(held));
  }
}
