import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import Database from "better-sqlite3";

/**
 * How many runs on one computer choose their tests at once before they ask its load line (INF-17336). Choosing parses
 * every test file and holds 0.7 to 1.4 GiB for some 15 seconds, before the run has a place that bounds it. An app
 * restart ends every waiting run and each is started again: after one, 31 `pnpm test:repeats` runs on a 64 GiB Mac
 * chose together, took up to three minutes each instead of 15 seconds, and swap grew by 5 GiB.
 */
export const CHOOSING_AT_ONCE = 2;

export const choosingTurnWords = {
  waiting: `${CHOOSING_AT_ONCE} other runs on this computer are choosing their tests, so this one waits its turn before it chooses its own and asks the load line.`,
};

export type ChoosingTurn = { end(): void };

/** The folder every working copy of this project on this computer shares: its repository's own git folder. */
export function choosingTurnFolder(cwd: string): string {
  return execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    cwd,
    encoding: "utf8",
  }).trim();
}

/**
 * A turn to choose, or undefined while `CHOOSING_AT_ONCE` runs hold one. A turn is a write transaction on an empty
 * SQLite file: the system drops its lock with the process, so a killed run never keeps a turn and no run has to judge
 * whether another still lives, as a lock file naming its owner needs. `IMMEDIATE` takes that lock in one step;
 * `EXCLUSIVE` takes it in two, where runs asking at the same moment block each other and all are refused a free turn.
 */
export function tryChoosingTurn(folder: string): ChoosingTurn | undefined {
  for (let turn = 1; turn <= CHOOSING_AT_ONCE; turn++) {
    const file = new Database(join(folder, `choosing-tests-${turn}.lock`), { timeout: 0 });
    try {
      // Kept in memory, the transaction's journal leaves no file beside the lock when a run is killed.
      file.pragma("journal_mode = MEMORY");
      file.exec("BEGIN IMMEDIATE");
      return { end: () => file.close() };
    } catch (error) {
      file.close();
      if ((error as { code?: string }).code !== "SQLITE_BUSY") throw error;
    }
  }
  return undefined;
}

/** Waits for a turn, saying so once when none is free. */
export async function takeChoosingTurn(
  folder: string,
  log: (line: string) => void = (line) => console.error(line),
): Promise<ChoosingTurn> {
  let turn = tryChoosingTurn(folder);
  if (!turn) log(choosingTurnWords.waiting);
  while (!turn) {
    await sleep(250);
    turn = tryChoosingTurn(folder);
  }
  return turn;
}
