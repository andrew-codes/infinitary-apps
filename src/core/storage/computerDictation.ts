import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  DEFAULT_DICTATION,
  type DictationKey,
  type DictationSettings,
  dictationSettingsSchema,
} from "@shared/dictation";
import { z } from "zod";
import { KeyedTurns } from "../keyedTurns";

const record = z.object({
  version: z.literal(1),
  choice: dictationSettingsSchema,
  primed: z.boolean(),
});
type Saved = z.infer<typeof record>;

// A view taking over from the local core must open after its last write, too.
const turns = new KeyedTurns();

/**
 * Outside both the first mate's travelling record and the grants replaced on
 * a move. The local core owns it while running (also beside a command), the
 * desktop shell only when this computer runs no first mate.
 */
export class ComputerDictation {
  private constructor(
    private readonly path: string,
    private saved: Saved,
  ) {}

  static open(
    userData: string,
    key: DictationKey,
    previous?: { choice: DictationSettings; primed: boolean },
  ): Promise<ComputerDictation> {
    const path = join(userData, "dictation.json");
    return turns.run(path, async () => {
      const local = new ComputerDictation(path, {
        version: 1,
        choice: { ...DEFAULT_DICTATION, key },
        primed: false,
      });
      try {
        local.saved = record.parse(JSON.parse(await readFile(path, "utf8")));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          if (previous) await local.save({ version: 1, ...previous });
        } else {
          // Never reopen the microphone on the strength of an unreadable switch.
          local.saved.choice.enabled = false;
        }
      }
      return local;
    });
  }

  /** Electron checks microphone permission synchronously against the last committed choice. */
  get choice(): DictationSettings {
    return this.saved.choice;
  }

  read(): Promise<Saved> {
    return turns.run(this.path, async () => this.saved);
  }

  set(choice: DictationSettings): Promise<void> {
    return turns.run(this.path, () => this.save({ ...this.saved, choice }));
  }

  prime(): Promise<void> {
    return turns.run(this.path, async () => {
      if (this.choice.enabled && !this.saved.primed)
        await this.save({ ...this.saved, primed: true });
    });
  }

  private async save(next: Saved): Promise<void> {
    const pending = `${this.path}.tmp`;
    await writeFile(pending, `${JSON.stringify(next)}\n`, { mode: 0o600 });
    await rename(pending, this.path);
    this.saved = next;
  }
}
