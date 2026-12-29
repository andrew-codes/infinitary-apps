import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { DueSpan } from "../storage/outsideDataScrub";
import { draftSlice, draftSliceOwner } from "./draftSlices";
import type { PanelKeptFiles } from "./panelKeptFiles";
import type { PersonalStore } from "./personalStore";

/**
 * Words from outside in what a panel keeps (docs/integrations.md, "Panels";
 * docs/task-retention.md, "Words from outside"). A kind that keeps its
 * words for a while (`IntegrationBinding.kept`, Google's 30 days) holds a
 * panel to the same days: once a panel has read words of that kind, every
 * key of its store not rewritten and every file not kept again within those
 * days goes, and the captain's delete of words from outside takes them all.
 * The app cannot tell which of them hold those words, so it judges by when
 * each was written or kept. A draft's store and files go by its panel's
 * reads, which it shares.
 *
 * One file, `userData/integrations/panel-reads.json`, 0600, written whole:
 * each panel key (`source:id`) and, per kind's label, when it last read. It
 * goes aside with the record it is part of, whose stores and files no app
 * opens, so the pass over what a move set aside reads it there
 * (`setAsidePanelEntryDue`).
 */

export const PANEL_READS_FILE = "panel-reads.json";

const fileSchema = z.record(z.string(), z.record(z.string(), z.number()));

/** Whether an entry written, or a file kept, at `at` goes, its panel having read these kinds: the shortest-kept of them decides. */
function entryDue(labels: readonly string[], at: number, due: DueSpan): boolean {
  return labels.some((label) => due(label, at));
}

/**
 * Which entries of the panels' stores, and which of the files they kept, in
 * a record set aside are due, by `saved`, the text of its own
 * `PANEL_READS_FILE`. A draft's are read too: the app's next start would have
 * cleared them, and none comes here.
 */
export function setAsidePanelEntryDue(
  saved: string,
  due: DueSpan,
): (slice: string, at: number) => boolean {
  const read = new Map<string, string[]>();
  for (const [panel, labels] of Object.entries(fileSchema.parse(JSON.parse(saved)))) {
    const slice = sliceOf(panel);
    read.set(slice, [...(read.get(slice) ?? []), ...Object.keys(labels)]);
  }
  return (slice, at) => entryDue(read.get(draftSliceOwner(slice) ?? slice) ?? [], at, due);
}

export class PanelOutsideData {
  private reads: Record<string, Record<string, number>>;

  constructor(
    private readonly root: string,
    private readonly store: Pick<PersonalStore, "list" | "delete" | "clearExtension">,
    private readonly files: Pick<PanelKeptFiles, "drop">,
  ) {
    this.reads = this.read();
  }

  /** A panel received fenced words of this kind's label. */
  noted(panel: string, label: string, at: number): void {
    const labels = this.reads[panel] ?? {};
    if ((labels[label] ?? 0) >= at) return;
    this.reads[panel] = { ...labels, [label]: at };
    this.write();
  }

  /**
   * Each panel that read a kind: the keys of its store last written, and the
   * files it last kept, before that kind's cutoff go, a draft's too.
   */
  async sweep(cutoffs: ReadonlyMap<string, number>): Promise<void> {
    const due: DueSpan = (label, at) => at < (cutoffs.get(label) ?? Number.NEGATIVE_INFINITY);
    const files: Promise<void>[] = [];
    for (const [panel, read] of Object.entries(this.reads)) {
      const labels = Object.keys(read);
      if (!labels.some((label) => cutoffs.has(label))) continue;
      for (const slice of slicesOf(panel)) {
        for (const entry of this.store.list(slice))
          if (entryDue(labels, entry.updatedAt, due)) this.store.delete(slice, entry.key);
        files.push(this.files.drop(slice, (keptAt) => entryDue(labels, keptAt, due)));
      }
    }
    settled(await Promise.allSettled(files));
  }

  /**
   * The captain's delete: every panel that read a kept kind has its store
   * emptied and its files removed, a draft's too. A panel one of whose files
   * could not be removed stays on the list, so the next sweep, whose cutoffs
   * the delete moved to its own moment, tries that file again.
   */
  async deleteAll(): Promise<void> {
    const panels = Object.entries(this.reads);
    for (const [panel] of panels)
      for (const slice of slicesOf(panel)) this.store.clearExtension(slice);
    const cleared = await Promise.allSettled(
      panels.map(async ([panel, read]) => {
        await Promise.all(slicesOf(panel).map((slice) => this.files.drop(slice, () => true)));
        // One that read again meanwhile stays on the list for what it read since.
        if (this.reads[panel] === read) delete this.reads[panel];
      }),
    );
    this.write();
    settled(cleared);
  }

  /** The labels of the kept kinds a panel has read (`noted`). */
  labelsOf(panel: string): string[] {
    return Object.keys(this.reads[panel] ?? {});
  }

  /** The panels that read a kept kind, for a test or a reader that digs. */
  panels(): string[] {
    return Object.keys(this.reads);
  }

  private read(): Record<string, Record<string, number>> {
    try {
      return fileSchema.parse(JSON.parse(readFileSync(join(this.root, PANEL_READS_FILE), "utf8")));
    } catch {
      return {};
    }
  }

  private write(): void {
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const file = join(this.root, PANEL_READS_FILE);
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify(this.reads)}\n`, { mode: 0o600 });
    renameSync(temp, file);
  }
}

function sliceOf(panel: string): string {
  return panel.slice(panel.indexOf(":") + 1);
}

/** A panel's own slice, and its draft's while a crewmate changes it, which starts as a copy of it. */
function slicesOf(panel: string): string[] {
  const slice = sliceOf(panel);
  return [slice, draftSlice(slice)];
}

/** Throws the first fault once every panel had its turn. */
function settled(results: readonly PromiseSettledResult<void>[]): void {
  for (const result of results) if (result.status === "rejected") throw result.reason;
}
