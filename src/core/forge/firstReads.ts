import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/** The file the home keeps them in, beside the sign-ins' own logs. */
export const FIRST_READS_FILE = "first-reads.json";

/** Versions kept, the earliest read going first: a dropped one that is read again waits once more. */
const KEPT_VERSIONS = 1_000;

/**
 * When the app first read each pull request version, since GitHub gives no time for a push.
 * It is kept in a file so that a restart does not start a version's wait again
 * (docs/forge.md, "A test run not created yet"). A file that cannot be read or written costs
 * a version at most one more wait, so neither fails the reading that asked.
 */
export class FirstReads {
  private kept: Promise<Map<string, number>> | undefined;
  private saving: Promise<void> = Promise.resolve();

  /** `file` absent keeps them for this process alone. */
  constructor(private readonly file?: string) {}

  /** When `version` was first read: `now` for one never read, or whose kept time a clock set back left ahead. */
  async of(version: string, now: number): Promise<number> {
    this.kept ??= this.load();
    const kept = await this.kept;
    const known = kept.get(version);
    if (known !== undefined && known <= now) return known;
    kept.delete(version);
    kept.set(version, now);
    for (const earliest of kept.keys()) {
      if (kept.size <= KEPT_VERSIONS) break;
      kept.delete(earliest);
    }
    // One write at a time: two at once would share the file written beside.
    this.saving = this.saving.then(() => this.save(kept));
    await this.saving;
    return now;
  }

  private async load(): Promise<Map<string, number>> {
    if (!this.file) return new Map();
    try {
      const saved: unknown = JSON.parse(await readFile(this.file, "utf8"));
      if (!saved || typeof saved !== "object" || Array.isArray(saved)) return new Map();
      return new Map(
        Object.entries(saved).filter(
          (entry): entry is [string, number] =>
            typeof entry[1] === "number" && Number.isFinite(entry[1]),
        ),
      );
    } catch {
      return new Map();
    }
  }

  private async save(kept: Map<string, number>): Promise<void> {
    if (!this.file) return;
    try {
      await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
      const beside = `${this.file}.writing`;
      await writeFile(beside, `${JSON.stringify(Object.fromEntries(kept))}\n`, { mode: 0o600 });
      await rename(beside, this.file);
    } catch (caught) {
      console.warn("[forge] could not keep when a version was first read:", caught);
    }
  }
}
