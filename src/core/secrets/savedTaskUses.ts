import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { CustodyRead, RootKeys, SecretCustody } from "./custody";
import { canonical, sha256, writePrivateFile } from "./custody";
import type { TaskUse } from "./taskUses";

const taskUseSchema = z.strictObject({
  id: z.uuid(),
  task: z.string().min(1),
  computer: z.strictObject({ id: z.string().min(1), label: z.string() }).optional(),
  program: z.string(),
  secrets: z
    .array(
      z.strictObject({
        ref: z.string().min(1),
        version: z.number().int().positive(),
        revision: z.string().min(1),
      }),
    )
    .min(1),
  since: z.number(),
});
const savedSchema = z.strictObject({
  record: z.strictObject({
    format: z.literal("infinitary-task-uses/1"),
    allowances: z.array(taskUseSchema),
  }),
  mac: z.string(),
});

const HEAD = "task-uses-head";
const NONE = digestOf([]);

function recordOf(allowances: readonly TaskUse[]): string {
  return canonical({ format: "infinitary-task-uses/1", allowances });
}
function digestOf(allowances: readonly TaskUse[]): string {
  return sha256(recordOf(allowances));
}

/**
 * The task allowances on disk (docs/secrets.md, "Allow for this task"), so
 * one lasts through restarts. An agent can write this file, so it counts only
 * while its digest is the one native custody holds: an edited file, or an
 * older one put back after its allowance ended, covers nothing.
 *
 * Every doubt reads as no allowance, which asks the person again. It never
 * marks Secrets as tampered: losing a yes costs one card.
 */
export class SavedTaskUses {
  private readonly path: string;
  private writing: Promise<unknown> = Promise.resolve();
  /** The digest both places hold; undefined while that is not known, so the next save writes. */
  private held: string | undefined;

  constructor(
    dir: string,
    private readonly keys: RootKeys,
    private readonly custody: SecretCustody,
  ) {
    this.path = join(dir, "task-uses.json");
  }

  async load(): Promise<TaskUse[]> {
    let head: CustodyRead;
    try {
      head = await this.custody.read(HEAD);
    } catch {
      return [];
    }
    if (head.kind === "absent") {
      // Nothing was ever kept; a start alone never adds an item to the system's store.
      this.held = NONE;
      return [];
    }
    if (head.kind !== "value") return [];
    const expected = head.bytes.toString("utf8");
    const saved = await this.read();
    if (saved && digestOf(saved) === expected) {
      this.held = expected;
      return saved;
    }
    // An ending whose digest custody refused leaves the older digest there,
    // which the older file would still match. Replace it now.
    await this.save(() => []);
    return [];
  }

  /**
   * Save what `current` holds when this save's turn comes, so saves that
   * overlap end on the newest facts. True once custody holds their digest: no
   * older file counts from then on, even when the disk refused the new one.
   */
  save(current: () => readonly TaskUse[]): Promise<boolean> {
    const next = this.writing.then(() => this.write(current()));
    this.writing = next;
    return next;
  }

  private async write(allowances: readonly TaskUse[]): Promise<boolean> {
    const digest = digestOf(allowances);
    if (digest === this.held) return true;
    this.held = undefined;
    // Custody first: once it holds the new digest no older file counts, so a
    // stop before the file is written cannot bring an ended allowance back.
    const headed = await this.custody.write(HEAD, Buffer.from(digest)).then(
      (result) => result === "stored",
      () => false,
    );
    // Tried even when custody refused: the two then disagree, and the next
    // start drops what the older digest still names.
    const filed = await this.file(allowances).then(
      () => true,
      () => false,
    );
    if (filed && headed) this.held = digest;
    return headed;
  }

  private async file(allowances: readonly TaskUse[]): Promise<void> {
    const text = recordOf(allowances);
    const mac = this.keys.mac("task-uses", text);
    await writePrivateFile(this.path, canonical({ record: JSON.parse(text), mac }));
  }

  private async read(): Promise<TaskUse[] | undefined> {
    try {
      const saved = savedSchema.parse(JSON.parse(await readFile(this.path, "utf8")));
      return this.keys.verify("task-uses", canonical(saved.record), saved.mac)
        ? saved.record.allowances
        : undefined;
    } catch {
      return undefined;
    }
  }
}
