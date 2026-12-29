import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { keptCheckSchema, keptRemoveFailedSchema } from "@shared/keptJobs";
import { type LeftoversReport, stopCommandSchema, stopLabelSchema } from "@shared/leftoverPrograms";
import { z } from "zod";
import { keptRoot } from "./taskStops";

/**
 * The home's record of the jobs the captain asked to keep running, which a
 * merged or answered close left running, or a still-open task's move off a
 * computer left running until its own close (docs/leftover-programs.md, "A job
 * the captain asked to keep"; INF-4381's approved plan, direction A): one
 * entry per job, naming the computer and account it runs as, its label,
 * the commands that check and remove it, its kept folder, the task that
 * set it up and when it was kept. Saved in `jobs.json` in the kept folder
 * beside the task folders, readable only by the user, so neither a close
 * nor retention's purge of a task removes it. Its one writer while a first
 * mate runs: a hand-over of this computer's work, and its undo, write the
 * file while none does (`handOverKeptJobs`, `src/core/homeMove/handOver.ts`).
 */

export const KEPT_JOBS_FILE = "jobs.json";

export const keptJobSchema = z.object({
  /** The computer that runs work it runs on, by device id; null for this computer. */
  computer: z.string().min(1).max(128).nullable(),
  account: z.string().max(256),
  label: stopLabelSchema,
  check: stopCommandSchema,
  remove: stopCommandSchema,
  folder: z.string().min(1).max(4096),
  task: z.string().min(1).max(64),
  key: z.string().max(64),
  at: z.number().int().nonnegative(),
  /** How its last check from Kept running went (docs/leftover-programs.md, "Kept running"). */
  checked: keptCheckSchema.optional(),
  /** How its last remove went when it did not finish, which keeps it listed. */
  removeFailed: keptRemoveFailedSchema.optional(),
  /**
   * Kept when its task left that computer while still open, as a move off it
   * does: the task's own close decides it as it decides the keeps the task
   * holds then (`untilClose`, `settle`).
   */
  untilClose: z.literal(true).optional(),
});
export type KeptJob = z.infer<typeof keptJobSchema>;

const keptJobsFileSchema = z.object({ jobs: z.array(keptJobSchema) });

export class KeptJobs {
  private readonly listeners = new Set<() => void>();
  /**
   * The file as last read or written. This class is the file's one writer
   * while a first mate runs, and a hand-over ends before one opens it, so
   * after the first read every answer comes from memory: a synchronous read
   * here waits on the disk on the core's main thread, and a busy disk once
   * stalled it for seconds on this file, absent as it usually is.
   */
  private jobs: KeptJob[] | undefined;

  constructor(
    private readonly file: string,
    private readonly now: () => number = Date.now,
  ) {}

  /** Every kept job, oldest first; a missing or unreadable file holds none. */
  list(): KeptJob[] {
    this.jobs ??= readKeptJobs(this.file);
    return [...this.jobs];
  }

  /**
   * Records the jobs one close kept. A close order answered again carries
   * the same jobs, so a job already recorded on that computer, by its kept
   * folder, is not recorded twice. `untilClose` when the task is still open
   * and its own close decides them.
   */
  record(
    jobs: NonNullable<LeftoversReport["kept"]>,
    from: { computer: string | null; task: string; key: string; untilClose?: true },
  ): KeptJob[] {
    if (jobs.length === 0) return [];
    const known = this.list();
    const at = this.now();
    const added = jobs
      .filter(
        (job) =>
          !known.some((entry) => entry.computer === from.computer && entry.folder === job.folder),
      )
      .map(
        (job): KeptJob => ({
          computer: from.computer,
          account: job.account,
          label: job.label,
          check: job.check,
          remove: job.remove,
          folder: job.folder,
          task: from.task,
          key: from.key,
          at,
          ...(from.untilClose ? { untilClose: true as const } : {}),
        }),
      );
    if (added.length === 0) return [];
    this.write([...known, ...added]);
    return added;
  }

  /**
   * Notes how a check or a remove that did not finish went on the job on
   * that computer with that kept folder; answers the job as now kept, or
   * undefined when it is no longer listed.
   */
  note(
    computer: string | null,
    folder: string,
    fact: Pick<KeptJob, "checked"> | Pick<KeptJob, "removeFailed">,
  ): KeptJob | undefined {
    const jobs = this.list();
    const at = jobs.findIndex((job) => job.computer === computer && job.folder === folder);
    const job = jobs[at];
    if (!job) return undefined;
    const next = { ...job, ...fact };
    jobs[at] = next;
    this.write(jobs);
    return next;
  }

  /** The task's jobs whose keeping its own close still decides, oldest first. */
  untilClose(task: string): KeptJob[] {
    return this.list().filter((job) => job.task === task && job.untilClose);
  }

  /**
   * A task's close decided these jobs `untilClose` kept, matched by computer
   * and kept folder: they stay as any kept job does, or, handed `to` the
   * task that carries its work on, wait for that task's close instead. Only
   * these: a job a close order's answer recorded while that decision ran
   * waits for the next decision (`LeftoverPrograms.decideKept`).
   */
  settle(decided: readonly KeptJob[], to?: { task: string; key: string }): void {
    const jobs = this.list();
    const read = (job: KeptJob) =>
      job.untilClose === true &&
      decided.some((one) => one.computer === job.computer && one.folder === job.folder);
    if (!jobs.some(read)) return;
    this.write(
      jobs.map((job) => {
        if (!read(job)) return job;
        if (to) return { ...job, task: to.task, key: to.key };
        const { untilClose: _decided, ...kept } = job;
        return kept;
      }),
    );
  }

  /** Takes the job on that computer with that kept folder off the record, once its remove ran or the captain forgot it. */
  forget(computer: string | null, folder: string): void {
    const jobs = this.list();
    const kept = jobs.filter((job) => !(job.computer === computer && job.folder === folder));
    if (kept.length !== jobs.length) this.write(kept);
  }

  /**
   * At a move's stop, before the record's last files cross: the jobs this
   * computer runs itself run on it still once it is a computer of the new
   * home, so they are named under the entry it made for itself there
   * (docs/leftover-programs.md, "A first mate's move").
   */
  leave(movedId: string): void {
    const jobs = this.list();
    const next = withComputer(jobs, null, movedId);
    if (next !== jobs) this.write(next);
  }

  /** A move that did not finish: the jobs `leave` named under that entry are this computer's own again. */
  stay(movedId: string): void {
    const jobs = this.list();
    const next = withComputer(jobs, movedId, null);
    if (next !== jobs) this.write(next);
  }

  /** Hears each write of the record, after it lands; returns the stop function. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private write(jobs: KeptJob[]): void {
    const dir = join(this.file, "..");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const next = `${this.file}.next`;
    writeFileSync(next, keptJobsText(jobs), { mode: 0o600 });
    chmodSync(next, 0o600);
    renameSync(next, this.file);
    this.jobs = jobs;
    for (const listener of this.listeners) listener();
  }
}

/** The record's file as `KeptJobs` writes it. */
export function keptJobsText(jobs: readonly KeptJob[]): string {
  return `${JSON.stringify({ jobs })}\n`;
}

/**
 * The jobs with each one on computer `from` named on `to` instead, the rest
 * as they were; answers the same list when none ran on `from`.
 */
export function withComputer(jobs: KeptJob[], from: string | null, to: string | null): KeptJob[] {
  if (!jobs.some((job) => job.computer === from)) return jobs;
  return jobs.map((job) => (job.computer === from ? { ...job, computer: to } : job));
}

/** The record's jobs in `file`, oldest first; a missing or unreadable file holds none. */
export function readKeptJobs(file: string): KeptJob[] {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  try {
    const parsed = keptJobsFileSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data.jobs : [];
  } catch {
    return [];
  }
}

/** The home's record's file beside its task folders (`crewmatesDir`): `<userData>/kept/jobs.json`. */
export function keptJobsFile(tasksDir: string): string {
  return join(keptRoot(tasksDir), KEPT_JOBS_FILE);
}

/** The home's record beside its task folders (`crewmatesDir`). */
export function keptJobsAt(tasksDir: string, now?: () => number): KeptJobs {
  return new KeptJobs(keptJobsFile(tasksDir), now);
}
