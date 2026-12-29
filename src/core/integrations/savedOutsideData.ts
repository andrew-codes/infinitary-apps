import { basename, join, sep } from "node:path";
import {
  EARLIER_DELETED_NOTES,
  type KeptOutsideData,
  type OutsideDataDeleted,
  outsideDataDeletedNote,
} from "@shared/savedOutsideData";
import { removeStore } from "../antigravity/antigravityHomes";
import type { RunningOutput } from "../jobs/jobManager";
import { takeOwnTurn } from "../ownTurns";
import { type AppPaths, crewmateSessionsDir, crewmateTempDir } from "../paths";
import type { LegacyCalls } from "../storage/outsideDataScrub";
import type { TaskRecord } from "../storage/taskRecords";
import { HANDOVER_IN_DIR_NAME } from "../tasks/handoverFiles";
import { type LeftCopy, leftCopiesOf, withCopyVisits } from "./leftCopies";
import { placeFiles } from "./livePlaces";
import {
  ClaudeFiles,
  ClearedFiles,
  conversationFiles,
  type DueKind,
  dueAmong,
  dueInRunning,
  dueRule,
  mayHold,
  removeNamedFiles,
  removeSavedFiles,
  sessionIdsIn,
  storeDue,
  writeDue,
} from "./outsideDataFiles";
import type { OutsidePlace, OutsidePlaces } from "./outsidePlaces";
import { FIRSTMATE_READER, type OutsideReads } from "./outsideReads";
import { keptOutputs, keptTaskFolders, savedOutputs } from "./taskWordFiles";

/**
 * Words from outside, kept no longer than their kind declares (INF-952,
 * INF-1094; docs/task-retention.md, "Words from outside"), in every place
 * the crew uses now that keeps them (`LIVE_PLACES`).
 *
 * The integrations fence what an agent reads from a kind that declares it
 * (`@shared/outsideData`) and note which conversation received it, and when
 * (`OutsideReads`). This pass puts a short note where those words were, in
 * the files that conversation is saved in - the session the app keeps, its
 * copy of a Claude session, and the Claude client's own transcript with the
 * outputs it saved beside it - in the outputs saved apart from it
 * (`taskWordFiles.ts`), and in each place no conversation keeps, which has a
 * pass of its own (`places`).
 * The Antigravity program's own store of a conversation goes whole instead,
 * and that conversation starts over at its next turn (`storeDue`).
 * Every other file and every other line stays; the captain's D2 keeps sessions,
 * and their answer on INF-952 chose replacing a passage over removing one.
 * A crewmate's conversation on a computer that runs work is replaced there,
 * through that computer, with this Mac's copy of its record (`placed`), and
 * the copy a task left on a computer it moved off is replaced there too,
 * until it is removed (`LeftCopy`).
 *
 * `sweep` replaces what is past its kind's days, reading only the
 * conversations the ledger names; `deleteNow` replaces everything read so
 * far in every conversation, words read before the fence existed included
 * (`LegacyCalls`). A conversation in a turn is never rewritten under its
 * writer: it is let go of first, between turns, and one still working, or
 * on a computer out of reach or not updated yet, is read again on a later
 * sweep.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * What one placed task's visit came to (`SavedOutsideDataOptions.placed`):
 * its conversation there and this Mac's copy changed or held nothing due,
 * it is working, its computer is no longer on the list (`gone`, so this
 * Mac's copy is all there is), or it follows once its computer is back in
 * reach or updated. With `stays`, those of the named files are still in its
 * hand-over folder there. With `storeWent`, the Antigravity program's own
 * store that held what it read until now is gone there, even when the rest
 * of the visit is still to finish.
 */
export type PlacedOutsideVisit =
  | "changed"
  | "unchanged"
  | "waiting"
  | "gone"
  | { computer: string; until: "reach" | "update" }
  | {
      visit: "changed" | "unchanged" | "waiting";
      stays: readonly string[];
      storeWent?: boolean;
    };

/** What is due in one pass, as data a computer that runs work can be sent. */
export type OutsideDue = { kinds: readonly DueKind[]; legacy: readonly LegacyCalls[] };

/**
 * The copies of task folders that moves and joins set aside, here and on the
 * computers that run work, which no conversation opens and no ledger names
 * (`SetAsideEverywhere`).
 */
export type SetAsideOutside = {
  /** Replaces what is due wherever it was not looked for within the hour. */
  sweep: (due: OutsideDue) => Promise<void>;
  /** Replaces what is due everywhere now, and answers the tasks whose copies changed. */
  delete: (due: OutsideDue) => Promise<ReadonlySet<string>>;
  /** Removes files from outside, by kept name, from a task's hand-over folders set aside here, and answers those one could not let go of. */
  deleteFiles: (taskId: string, files: readonly string[]) => Promise<readonly string[]>;
};

export type SavedOutsideDataOptions = {
  paths: AppPaths;
  reads: OutsideReads;
  task: (taskId: string) => TaskRecord | undefined;
  /** The tasks with a copy of their folder on a computer they left (`LeftCopy`), by id; absent, none has one. */
  tasksWithLeftCopies?: () => readonly string[];
  tasks: () => readonly TaskRecord[];
  /** The open tasks by id alone: a pass no click asked for reads no long record whole in one turn. */
  openTasks: () => readonly string[];
  /** Each fenced kind and how long its words stay (`IntegrationBinding.kept`). */
  kept: () => readonly KeptOutsideData[];
  /** The names an unfenced call reached each kind by. */
  legacy: () => readonly LegacyCalls[];
  /** Every folder the Claude client keeps transcripts in: `~/.claude` and each Claude account's own. */
  claudeConfigDirs: () => readonly string[];
  /** The first mate's Claude session ids, the current one before its first copy included. */
  firstmateClaudeSessions: () => readonly string[];
  /** The first mate's Pi session file, which its seat resumes on a Pi model; absent when none. */
  firstmateSessionFile?: () => string | undefined;
  /** The live conversations' owners: the supervisor's crewmates and the first mate. */
  conversations: {
    /** In a turn, or opening: its files are left for a later sweep, unread. */
    busy: (reader: string) => boolean;
    /** Let go of it between turns, so its next turn opens it from its files; false when it could not. */
    release: (reader: string) => Promise<boolean>;
    /** A live conversation holds its files now. */
    held: (reader: string) => boolean;
  };
  /**
   * A task whose conversation a computer that runs work holds: what is due
   * goes there, by that computer, and from this Mac's copy of its record
   * (`PlacedSessions.deleteOutside`), with the files from outside due in
   * its hand-over folder there, by kept name. Any answer but `gone` or a
   * later one means that computer removed them, less those in its `stays`.
   * With `filesOnly`, none of the conversation's words is due. For a record
   * naming a computer its task no longer runs on, all of it is the copy the
   * task left there, and nothing here changes. `store` says the ledger names
   * words due in the Antigravity program's own store there.
   */
  placed: (
    record: TaskRecord,
    due: OutsideDue & { store: boolean },
    files: readonly string[],
    filesOnly: boolean,
  ) => Promise<PlacedOutsideVisit>;
  /** The places no conversation keeps, each cleaned whatever the ledger names. */
  places: OutsidePlaces;
  /** Absent, nothing was ever set aside. */
  setAside?: SetAsideOutside;
  /** What a conversation's commands still running here have printed; absent, none runs. */
  running?: (reader: string) => readonly RunningOutput[];
  /**
   * The computers that clean the outputs saved apart from a conversation -
   * this one's id is empty - and the tasks that may still hold some, read
   * once for each (`OutsideReads.readOutputs`). Absent, none is owed a read.
   */
  outputs?: {
    computers: () => readonly string[];
    tasks: () => readonly Pick<TaskRecord, "id" | "deviceId">[];
  };
  now: () => number;
  log: (line: string) => void;
};

/** A conversation that follows once its computer is back in reach, or updated. */
type Later = { computer: string; until: "reach" | "update" };

type Visit = "changed" | "unchanged" | "waiting" | "gone" | Later;

/** One pass, as each of its visits reads it. */
type Pass = {
  due: OutsideDue;
  /** The moment by which every kept kind's words are due. */
  cutoff: number;
  /** Every file is read, whenever it was last written. */
  full: boolean;
  /** The Claude client's files, listed once a visit first needs them. */
  claude: () => Promise<ClaudeFiles>;
  /** Each closed task's kept working files. */
  kept: ReadonlyMap<string, readonly string[]>;
};

/** Which conversation a visit is for, and what of it is due. */
type Visiting = Pass & {
  reader: string;
  /** False for one due only for a saved file, whose words are not read again for it. */
  wordsDue: boolean;
};

export class SavedOutsideData {
  private pass: Promise<unknown> = Promise.resolve();
  /** What a visit still to be finished need not read again, by conversation. */
  private readonly unfinished = new Map<string, ClearedFiles>();
  /** The copies tasks left on other computers, by key, as this pass listed them. */
  private left: ReadonlyMap<string, LeftCopy> = new Map();

  constructor(private readonly options: SavedOutsideDataOptions) {}

  /**
   * The captain's delete: everything read so far goes from every
   * conversation, now, or once a working one pauses or its computer is
   * back in reach or updated. With a kind's label, only that kind's words
   * go, as when a row of that kind is removed. A conversation whose
   * set-aside copy changed counts as one deleted from, once.
   */
  async deleteNow(label?: string): Promise<OutsideDataDeleted> {
    const { readers, visits, aside, places } = await this.queue(async () => {
      this.options.reads.setDeleteBefore(this.options.now(), label);
      const due = this.due();
      const places = due && this.eachPlace((place) => place.delete(due, label === undefined));
      await this.oweStores();
      // Beside the live conversations' queue, which a first read of every set-aside folder would hold up.
      const aside = due && this.options.setAside?.delete(due);
      // The delete reads every saved output it reaches, so the next sweep owes only what it left.
      this.oweOutputs();
      const readers = [FIRSTMATE_READER, ...this.options.tasks().map((task) => task.id)];
      const visits = await this.visitAll(readers, { full: true });
      // Listed after the tasks, so one a move left while they were visited is deleted from too.
      const left = this.followLeft();
      const copyVisits = await this.visitAll([...left.keys()], { full: true });
      const counted = withCopyVisits({ readers, visits }, [...left.values()], copyVisits);
      return { ...counted, aside, places };
    });
    const changed = new Set(await aside);
    for (const readers of (await places) ?? []) for (const reader of readers) changed.add(reader);
    const later = new Map<string, Later & { conversations: number }>();
    for (const [index, visit] of visits.entries()) {
      const reader = readers[index] ?? "";
      if (visit === "changed") changed.add(reader);
      // It follows, so it is not counted as deleted from yet.
      else if (visit === "waiting" || typeof visit === "object") changed.delete(reader);
      if (typeof visit !== "object") continue;
      const key = `${visit.until}:${visit.computer}`;
      const counted = later.get(key) ?? { ...visit, conversations: 0 };
      counted.conversations += 1;
      later.set(key, counted);
    }
    return {
      conversations: changed.size,
      waiting: visits.filter((visit) => visit === "waiting").length,
      ...(later.size > 0 ? { elsewhere: [...later.values()] } : {}),
    };
  }

  /** The conversations whose words are now past their days, or before the captain's delete, and the set-aside copies. */
  async sweep(): Promise<void> {
    const due = this.due();
    const aside = due && this.options.setAside?.sweep(due);
    const places = due && this.eachPlace((place) => place.sweep(due));
    await this.queue(async () => {
      const cutoff = this.cutoff();
      if (cutoff === undefined) return;
      this.followLeft();
      await this.oweStores();
      this.oweOutputs();
      this.options.reads.oweWhole(this.options.now(), cutoff, () => [
        FIRSTMATE_READER,
        ...this.options.openTasks(),
      ]);
      const readers = this.options.reads.due(cutoff, this.cutoffs());
      if (readers.length) await this.visitAll(readers, { full: false });
    });
    await aside;
    await places;
  }

  /** Files of this task came to where a pass looks, after one may have settled it without them. */
  readAgain(taskId: string): void {
    this.options.reads.retry(taskId);
  }

  /** Puts in line, once for each computer, the tasks whose saved outputs no pass ever read. */
  private oweOutputs(): void {
    const { outputs, reads } = this.options;
    const owed = outputs?.computers().filter((computer) => !reads.outputsWereRead(computer));
    if (!outputs || !owed?.length) return;
    const tasks = outputs.tasks();
    for (const computer of owed)
      reads.readOutputs(
        computer,
        tasks.filter((task) => (task.deviceId ?? "") === computer).map((task) => task.id),
      );
  }

  /**
   * Once: an earlier version put a note where an open conversation's words
   * were and settled its hours, while the Antigravity program's store kept
   * the words. Each open task whose text holds such a note is due again,
   * wherever it runs: this computer may have no copy of its store.
   */
  private async oweStores(): Promise<void> {
    const { reads, paths } = this.options;
    if (reads.storesWereOwed()) return;
    const notes = [
      ...this.options.kept().map((kind) => outsideDataDeletedNote(kind.what)),
      ...Object.values(EARLIER_DELETED_NOTES).flatMap((earlier) => earlier ?? []),
    ];
    const owed: string[] = [];
    for (const id of this.options.openTasks()) {
      // Listing a task's files is synchronous, and a long record has hundreds of open tasks.
      await takeOwnTurn();
      for (const file of await placeFiles("task", join(paths.crewmatesDir, id), "conversation"))
        if (await mayHold(file, notes)) {
          owed.push(id);
          break;
        }
    }
    reads.oweStores(owed);
  }

  /** What each place's own pass answers; one that could not finish is said, and the others still go. */
  private async eachPlace<T>(pass: (place: OutsidePlace) => Promise<T>): Promise<T[]> {
    const answers = await Promise.all(
      Object.entries(this.options.places).map(async ([id, place]) => {
        try {
          return [await pass(place)];
        } catch (error) {
          this.options.log(
            `[outside-data] ${id}: ${error instanceof Error ? error.message : String(error)}`,
          );
          return [];
        }
      }),
    );
    return answers.flat(1) as T[];
  }

  /**
   * Runs `copy`, which brings home the record of the copy a task left on
   * `from`, once every word due by now is replaced there, and in the passes'
   * own queue: none this Mac's copy let go of comes back with it, and no
   * delete falls between. Throws while that computer cannot finish.
   */
  leftRecordHome(taskId: string, from: string, copy: () => Promise<void>): Promise<void> {
    return this.queue(async () => {
      const due = this.due();
      const task = this.options.task(taskId);
      if (due && task) {
        // The Antigravity program's store in a copy a task left goes only with that copy.
        const left = { ...due, store: false };
        const answer = await this.options.placed({ ...task, deviceId: from }, left, [], false);
        const visit = typeof answer === "object" && "visit" in answer ? answer.visit : answer;
        if (visit !== "changed" && visit !== "unchanged")
          throw new Error("its words from outside could not be deleted there yet");
      }
      await copy();
    });
  }

  /** The copies tasks have on computers they left now, each followed in the ledger until it is gone there. */
  private followLeft(): ReadonlyMap<string, LeftCopy> {
    const copies = (this.options.tasksWithLeftCopies?.() ?? []).flatMap((id) =>
      leftCopiesOf(this.options.task(id)),
    );
    this.options.reads.keepLeft(copies);
    this.options.reads.followLeft(copies);
    this.left = new Map(copies.map((copy) => [copy.key, copy]));
    return this.left;
  }

  /** Before a task's hours or files leave the ledger: a copy a move left since the pass began takes them. */
  private followLeftOf(taskId: string): void {
    this.options.reads.followLeft(leftCopiesOf(this.options.task(taskId)));
  }

  /** One pass at a time: a delete waits for a sweep under way, and the other way round. */
  private queue<T>(run: () => Promise<T>): Promise<T> {
    const next = this.pass.then(run, run);
    this.pass = next.catch(() => {});
    return next;
  }

  /** The moment before which every kept kind's words are due; the longest-kept kind decides. */
  private cutoff(): number | undefined {
    const cutoffs = [...this.cutoffs().values()];
    return cutoffs.length ? Math.min(...cutoffs) : undefined;
  }

  private cutoffs(): Map<string, number> {
    const now = this.options.now();
    return new Map(
      this.options
        .kept()
        .map((kind) => [
          kind.label,
          Math.max(
            now - kind.days * DAY_MS,
            this.options.reads.deleteBefore(kind.label) ?? Number.NEGATIVE_INFINITY,
          ),
        ]),
    );
  }

  /** What is due now; undefined when no kind of words is kept for a while. */
  private due(): OutsideDue | undefined {
    const cutoffs = this.cutoffs();
    if (cutoffs.size === 0) return undefined;
    return {
      kinds: this.options.kept().map((kind) => ({
        label: kind.label,
        until: cutoffs.get(kind.label) ?? Number.NEGATIVE_INFINITY,
        note: outsideDataDeletedNote(kind.what),
      })),
      legacy: this.options.legacy(),
    };
  }

  private async visitAll(readers: readonly string[], mode: { full: boolean }): Promise<Visit[]> {
    const cutoff = this.cutoff();
    const due = this.due();
    if (cutoff === undefined || !due) return [];
    // Listed once a visit first needs it: a pass that reaches only computers that run work lists nothing.
    let listed: Promise<ClaudeFiles> | undefined;
    const claude = () => {
      listed ??= ClaudeFiles.list(this.options.claudeConfigDirs());
      return listed;
    };
    const kept = keptTaskFolders(this.options.paths.keptFilesDir);
    const pass: Pass = { due, cutoff, full: mode.full, claude, kept };
    const visits: Visit[] = [];
    for (const reader of readers) {
      const wordsDue = mode.full || this.options.reads.earliestDue(reader, cutoff) !== undefined;
      let visit: Visit;
      let filesStay = false;
      try {
        ({ visit, filesStay } = await this.visit({ ...pass, reader, wordsDue }));
      } catch (error) {
        this.options.log(
          `[outside-data] ${reader}: ${error instanceof Error ? error.message : String(error)}`,
        );
        visit = "waiting";
      }
      this.followLeftOf(reader);
      if (visit === "changed" || visit === "unchanged") this.options.reads.settle(reader, cutoff);
      else if (visit === "gone") this.options.reads.forget(reader);
      // A conversation still working, one this pass could not finish, and
      // one whose computer it could not ask are visited again on the next
      // sweep, whatever their files' age. A saved file alone stays due by itself.
      else if (wordsDue) this.options.reads.retry(reader);
      if (visit === "changed" || visit === "unchanged" || visit === "gone")
        this.unfinished.delete(reader);
      // Its words are done, and the saved file still there follows.
      visits.push(filesStay && typeof visit === "string" ? "waiting" : visit);
    }
    return visits;
  }

  /** One conversation's due files and words; `filesStay` when its hand-over folder still holds a due file. */
  private async visit(visiting: Visiting): Promise<{ visit: Visit; filesStay: boolean }> {
    const { reader, wordsDue } = visiting;
    if (reader === FIRSTMATE_READER)
      return { visit: await this.visitWords(visiting), filesStay: false };
    const left = this.left.get(reader);
    if (left) return this.visitLeft(left, visiting);
    const record = this.options.task(reader);
    if (!record) return { visit: "gone", filesStay: false };
    const { there, filesStay } = await this.visitFiles(record, visiting);
    if (there !== undefined && there !== "gone")
      return { visit: wordsDue ? await this.withLeftHere(there, visiting) : there, filesStay };
    if (!wordsDue) return { visit: "unchanged", filesStay };
    // A computer no longer on the list leaves this Mac's copy as all there is, and nothing
    // finishes a line its copying was cut in.
    const task = { record, noWriter: there === "gone" };
    return { visit: await this.visitWords(visiting, task), filesStay };
  }

  /** The copy a task left on another computer, which that computer alone holds. */
  private async visitLeft(
    left: LeftCopy,
    visiting: Visiting,
  ): Promise<{ visit: Visit; filesStay: boolean }> {
    const task = this.options.task(left.taskId);
    if (!task) return { visit: "gone", filesStay: false };
    const { there = "gone", filesStay } = await this.visitFiles(
      { ...task, deviceId: left.from },
      visiting,
    );
    return { visit: there, filesStay };
  }

  /**
   * Files from outside saved into a task's hand-over folder go once their
   * kind's words do, from its set-aside copies too. One that stays, such as
   * one another program holds open, keeps its name in the ledger for the
   * next sweep and holds up none of the conversation's words. For a task on
   * a computer that runs work, that computer's visit is `there`, and the
   * folder it left here when it moved there is emptied of them first.
   */
  private async visitFiles(
    record: TaskRecord,
    { reader, due, cutoff, wordsDue }: Visiting,
  ): Promise<{ there?: Visit; filesStay: boolean }> {
    const files = this.options.reads.dueFiles(reader, cutoff, this.cutoffs());
    // A copy left on another computer is read by its own key, and the task's own visit reads here.
    const here = reader === record.id && files.length > 0 ? files : [];
    const aside =
      here.length > 0 ? ((await this.options.setAside?.deleteFiles(reader, here)) ?? []) : [];
    const staysHere = await removeSavedFiles(this.handedOverTo(record.id), here);
    for (const { error } of staysHere)
      this.options.log(
        `[outside-data] ${reader}'s saved file stays: ${error instanceof Error ? error.message : String(error)}`,
      );
    const kept = new Set([...aside, ...staysHere.map(({ file }) => file)]);
    const removedBut = (stays: readonly string[]) => {
      this.followLeftOf(reader);
      this.options.reads.removed(
        reader,
        files.filter((file) => !stays.includes(file) && !kept.has(file)),
      );
    };
    if (!record.deviceId) {
      removedBut([]);
      return { filesStay: staysHere.length > 0 };
    }
    // Its conversation is on the computer that runs it: that computer replaces it there.
    const store = wordsDue && this.options.reads.mayBeInStore(reader, due.kinds);
    const answer = await this.options.placed(record, { ...due, store }, files, !wordsDue);
    if (typeof answer === "object" && "until" in answer) return { there: answer, filesStay: false };
    const { visit, stays, storeWent } =
      typeof answer === "object" ? answer : { visit: answer, stays: [], storeWent: false };
    // With that computer no longer on the list (`gone`), nothing can reach a file saved there, so
    // it leaves the ledger as a removed one does.
    removedBut(stays);
    if (storeWent) this.options.reads.storeWent(reader);
    return { there: visit, filesStay: stays.length > 0 || staysHere.length > 0 };
  }

  /** A task's hand-over folder on this computer. */
  private handedOverTo(taskId: string): string {
    return join(crewmateTempDir(this.options.paths, taskId), HANDOVER_IN_DIR_NAME);
  }

  /** The hand-over files due words name go first, but for those the ledger lists, which have days of their own. */
  private removeNamed(taskId: string, named: readonly string[]): Promise<void> {
    const listed = this.options.reads.filesOf(taskId).map(({ file }) => file);
    return removeNamedFiles(this.handedOverTo(taskId), named, listed);
  }

  /** The words due in the files a conversation is saved in on this computer: a task's, or the first mate's without one. */
  private async visitWords(
    visiting: Visiting,
    task?: { record: TaskRecord; noWriter: boolean },
  ): Promise<Visit> {
    const { reader, due, cutoff, full, claude } = visiting;
    const record = task?.record;
    const noWriter = task?.noWriter ?? false;
    const rule = dueRule(due.kinds);
    const legacy = due.legacy;
    const { reads } = this.options;
    const dir = record && join(this.options.paths.crewmatesDir, record.id);
    // Asked before listing: a conversation still working is visited again on the next minute's sweep.
    if (this.options.conversations.busy(reader)) return "waiting";
    // No conversation holds these: a command or the app wrote each, beside it.
    const outputs = new Set(record ? await this.outputsHere(visiting) : []);
    const listed = await claude();
    const conversation = dir
      ? await conversationFiles(
          { dir, ...(record?.sessionFile ? { token: record.sessionFile } : {}) },
          listed,
        )
      : await this.firstmateFiles(listed);
    const files = [...conversation, ...outputs];
    const since = full ? undefined : this.options.reads.earliestDue(reader, cutoff);
    const cleared = this.unfinished.get(reader) ?? new ClearedFiles();
    this.unfinished.set(reader, cleared);
    const { due: found, unread, named } = await cleared.dueIn(files, { ...due, noWriter }, since);
    if (record) await this.removeNamed(record.id, named);
    const { store, due: dueFiles } = record
      ? await storeDue(
          crewmateSessionsDir(this.options.paths, record.id),
          found,
          reads.mayBeInStore(reader, due.kinds),
          outputs,
        )
      : { due: found };
    let changed = 0;
    if (store || dueFiles.length > 0) {
      // The first mate keeps every conversation it ever had, and words read
      // a month ago sit in ones it left long since. Letting go of the live
      // conversation for those makes its next turn open it again, read the
      // whole context again and wait for the client: only its own files need it.
      const live =
        reader === FIRSTMATE_READER ? this.firstmateLive() : (file: string) => !outputs.has(file);
      const liveDue = dueFiles.filter((due) => live(due.file)).length;
      if (store || liveDue > 0) {
        if (!(await this.options.conversations.release(reader))) return "waiting";
        this.options.log(
          `[outside-data] ${reader}: let go of its conversation to rewrite ${liveDue} of its files (${dueFiles.length} due)`,
        );
      }
      if (store) {
        if (this.options.conversations.held(reader)) return "waiting";
        // Before the text that says it is due: what cannot go now is found due again.
        await removeStore(store, this.options.paths.worktreeTrashDir);
        reads.storeWent(reader);
        this.options.log(
          `[outside-data] ${reader}: removed its Antigravity conversations, so its next turn starts a new one`,
        );
        changed += 1;
      }
      const written = await writeDue(
        dueFiles,
        { ...rule, noWriter },
        legacy,
        // A file the live conversation opened since it was listed waits for a later sweep, and so
        // does an output while a turn since then may run the command that writes it.
        () =>
          (dueFiles.some((due) => live(due.file)) && this.options.conversations.held(reader)) ||
          (dueFiles.some((due) => outputs.has(due.file)) &&
            this.options.conversations.busy(reader)),
      );
      if (!written.finished) return "waiting";
      if (reader === FIRSTMATE_READER && liveDue === 0 && written.changed.length > 0)
        this.options.log(
          `[outside-data] ${reader}: rewrote ${written.changed.length} earlier conversation files and kept its conversation open`,
        );
      changed += written.replaced;
    }
    if (unread.length > 0) throw new Error(unread.join("; "));
    if (await dueInRunning(this.options.running?.(reader) ?? [], rule, legacy, this.options.now()))
      return "waiting";
    // Without a store now, one it begins later holds none of what is due.
    if (reads.mayBeInStore(reader, due.kinds)) reads.storeWent(reader);
    return changed ? "changed" : "unchanged";
  }

  /** The outputs a task saved here apart from its conversation, its kept working files' included. */
  private async outputsHere({ reader, kept }: Visiting): Promise<string[]> {
    return [
      ...(await savedOutputs(join(this.options.paths.crewmatesDir, reader))),
      ...(await keptOutputs(kept.get(reader))),
    ];
  }

  /**
   * What a visit to a task elsewhere came to, with the outputs it saved here
   * before it moved there replaced too: nothing of it runs here to write them.
   */
  private async withLeftHere(there: Exclude<Visit, "gone">, visiting: Visiting): Promise<Visit> {
    const { kinds, legacy } = visiting.due;
    const rule = dueRule(kinds);
    const { due, unread, named } = await dueAmong(await this.outputsHere(visiting), rule, legacy);
    await this.removeNamed(visiting.reader, named);
    const written = due.length > 0 ? await writeDue(due, rule, legacy) : undefined;
    if (unread.length > 0) throw new Error(unread.join("; "));
    if (written && !written.finished) return typeof there === "string" ? "waiting" : there;
    return written?.replaced && there === "unchanged" ? "changed" : there;
  }

  /**
   * The files the first mate's seat resumes from: the current Claude
   * session's transcript, its outputs and the app's copy, and the Pi
   * session file, each named by its id. Read again at each call, as a new
   * session can start while the pass runs.
   */
  private firstmateLive(): (file: string) => boolean {
    return (file) => {
      const piFile = this.options.firstmateSessionFile?.();
      const ids = [
        ...this.options.firstmateClaudeSessions(),
        ...(piFile ? [basename(piFile, ".jsonl")] : []),
      ].filter((id) => id.length > 0);
      const name = basename(file);
      const folders = file.split(sep);
      return ids.some((id) => name.startsWith(id) || folders.includes(id));
    };
  }

  private async firstmateFiles(claude: ClaudeFiles): Promise<string[]> {
    const { paths } = this.options;
    const files = await placeFiles("data", paths.userData, "conversation");
    const ids = new Set([
      ...sessionIdsIn(paths.firstmateClaudeDir),
      ...this.options.firstmateClaudeSessions(),
    ]);
    for (const id of ids) files.push(...claude.filesOf(id));
    return files;
  }
}
