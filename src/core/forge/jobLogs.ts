import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { underSignal } from "../session/requestLimit";
import type { WorkflowJob } from "./workflows";

const pack = promisify(gzip);
const unpack = promisify(gunzip);

/** The packed bytes every kept log together may hold; past it the one read longest ago goes first. */
export const KEPT_JOB_LOGS_MAX_BYTES = 64 * 1024 * 1024;

export type JobLog = { job: WorkflowJob; text: string };

/**
 * Finished jobs' logs, kept packed in the home's memory so that each is
 * downloaded once however many pages and tasks read it (`docs/forge.md`,
 * "Workflow logs and artifacts"). A host counts every download against the
 * sign-in's hourly allowance, and a finished job's log never changes.
 *
 * The caller's key names the sign-in, the project and the job: what one
 * sign-in may read is never answered to another.
 */
export class KeptJobLogs {
  private readonly kept = new Map<string, { job: WorkflowJob; packed: Buffer; bytes: number }>();
  private readonly reading = new Map<string, Promise<JobLog>>();
  private total = 0;

  constructor(private readonly maxBytes = KEPT_JOB_LOGS_MAX_BYTES) {}

  /** The kept log under `key`, else `download`'s, which every read of that key made meanwhile shares. */
  async of(key: string, download: () => Promise<JobLog>): Promise<JobLog> {
    const kept = this.kept.get(key);
    if (kept) {
      this.kept.delete(key);
      this.kept.set(key, kept);
      return { job: kept.job, text: (await unpack(kept.packed)).toString("utf8") };
    }
    const underway = this.reading.get(key);
    if (underway) return underway;
    // Several requests may wait on this download, so the first one's end must
    // not abort it: it runs under a signal of its own, and its fetches keep
    // their own time limits.
    const read = underSignal(new AbortController().signal, async () => {
      const log = await download();
      await this.keep(key, log);
      return log;
    }).finally(() => this.reading.delete(key));
    this.reading.set(key, read);
    return read;
  }

  private async keep(key: string, { job, text }: JobLog): Promise<void> {
    // An empty log may be one the host has not finished storing.
    if (job.conclusion === null || text === "") return;
    const packed = await pack(text);
    const bytes = packed.byteLength + Buffer.byteLength(JSON.stringify(job)) + key.length;
    if (bytes > this.maxBytes) return;
    this.kept.set(key, { job, packed, bytes });
    this.total += bytes;
    for (const [oldest, entry] of this.kept) {
      if (this.total <= this.maxBytes) break;
      this.kept.delete(oldest);
      this.total -= entry.bytes;
    }
  }
}
