import {
  KEPT_FILES_ORDER,
  type KeptFilesLength,
  type KeptFilesThere,
  keptFilesOrders,
} from "@shared/keptFiles";
import { contractChange, listsChange } from "../connection/contractChanges";
import type { WorkDevices } from "../placed/workDevices";
import { keptFilesRequest, noteKeptRemoved } from "./keptFilesStore";
import type { TaskService } from "./taskService";

/** A computer's own words for why kept files there could not all be deleted. */
export type KeptFilesRefusal = { deviceId: string; reason: string };

/** Computers that keep a closed task's working files there (`kept-files-there.md`). */
export const KEPT_FILES_THERE = contractChange("kept-files-there");

/**
 * Kept working files on the computers that run work (docs/task-retention.md,
 * "Keeping working files longer"): the home's own clock decides when they
 * end there, as it does here. At each pass it sends every computer in reach
 * that lists `kept-files-there` the order to delete what the chosen time no
 * longer keeps and what was kept before the person's last Remove, and keeps
 * each computer's answer so the row counts its files by computer.
 *
 * A computer out of reach keeps its files until its next contact's pass,
 * and its last answer stays counted meanwhile, across a restart too: each
 * answer is saved, so a shorter choice made before that computer answers
 * again still counts what it would delete there.
 */
export class KeptFilesElsewhere {
  /** Each computer's last answer: the tasks whose files it keeps. */
  private readonly held: Map<string, readonly KeptFilesThere[]>;
  private running: Promise<KeptFilesRefusal[]> | undefined;
  private again = false;

  constructor(
    private readonly options: {
      work: Pick<WorkDevices, "ask" | "inReach" | "version">;
      /** The computers on the home's list that run work; null while that list is unreadable. */
      computers: () => readonly string[] | null;
      length: () => KeptFilesLength;
      removals: { last: () => number | undefined };
      /** Where each computer's last answer is kept across a restart. */
      saved: {
        read: () => Record<string, readonly KeptFilesThere[]>;
        write: (held: Record<string, readonly KeptFilesThere[]>) => void;
      };
      tasks: Pick<TaskService, "get" | "note">;
      now: () => number;
    },
  ) {
    this.held = new Map(Object.entries(options.saved.read()));
  }

  /** The computer lists `kept-files-there`, so cleanup orders to it may carry a `keep`. */
  keepsThere(deviceId: string): boolean {
    return listsChange(this.options.work.version(deviceId)?.changes, KEPT_FILES_THERE);
  }

  /** Each computer's kept tasks, as its last answer said them. */
  heldBy(): ReadonlyMap<string, readonly KeptFilesThere[]> {
    return this.held;
  }

  /** One pass over every computer in reach; the answer is what refused there. */
  sweep(): Promise<KeptFilesRefusal[]> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      const refusals: KeptFilesRefusal[] = [];
      try {
        do {
          await Promise.resolve();
          this.again = false;
          refusals.push(...(await this.pass()));
        } while (this.again);
        return refusals;
      } finally {
        this.running = undefined;
      }
    })();
    return this.running;
  }

  private async pass(): Promise<KeptFilesRefusal[]> {
    const refusals: KeptFilesRefusal[] = [];
    const computers = this.options.computers();
    // An unreadable list holds no device yet loses none, so it drops no saved answer.
    if (computers === null) return refusals;
    const listed = new Set(computers);
    // A computer taken off the list deleted what it kept, or handed it to this home (docs/helper.md, "Kept working files").
    const before = this.held.size;
    for (const deviceId of this.held.keys()) if (!listed.has(deviceId)) this.held.delete(deviceId);
    if (this.held.size !== before) this.save();
    for (const deviceId of listed) {
      if (!this.options.work.inReach(deviceId) || !this.keepsThere(deviceId)) continue;
      const reason = await this.passOn(deviceId).catch((caught) => {
        console.warn("[tasks] the pass over kept working files on a computer failed:", caught);
        return undefined;
      });
      if (reason !== undefined) refusals.push({ deviceId, reason });
    }
    return refusals;
  }

  private save(): void {
    this.options.saved.write(Object.fromEntries(this.held));
  }

  /** Orders one computer's pass; answers why something there could not be deleted, if it said so. */
  private async passOn(deviceId: string): Promise<string | undefined> {
    const request = keptFilesRequest(
      this.options.length(),
      this.options.now(),
      this.options.removals.last(),
    );
    const answer = keptFilesOrders[KEPT_FILES_ORDER].response.parse(
      await this.options.work.ask(deviceId, KEPT_FILES_ORDER, [request]),
    );
    this.held.set(deviceId, answer.tasks);
    this.save();
    noteKeptRemoved(this.options.tasks, answer.removed, { deviceId });
    return answer.refused;
  }
}
