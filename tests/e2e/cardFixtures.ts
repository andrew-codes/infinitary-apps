import { existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { appPathsFor, crewmateCardPicturesDir } from "../../src/core/paths";
import { verifyCardImages } from "../../src/core/pi/cardImages";
import { scratchDir } from "../helpers/scratchDirs";

/**
 * INF-2394 measure 4: staged card media uses the same directory as its real publisher.
 * @journey-area src/core/pi/changePresentation.ts
 * @journey-area src/core/pi/cardImages.ts
 * @journey-area src/core/orchestrator/cardService.ts
 * @journey-area src/core/orchestrator/cardBroadcast.ts
 * @journey-area src/core/orchestrator/cardStageView.ts
 * @journey-area src/core/orchestrator/cardThreadLines.ts
 * @journey-area src/core/orchestrator/cardEmit.ts
 * @journey-area src/core/orchestrator/cardEvidence.ts
 */
export function seedCardMediaDirectory(userDataDir: string, taskId: string): string {
  const dir = crewmateCardPicturesDir(appPathsFor(userDataDir), taskId);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * A crewmate's card body naming its data file at `file` (docs/card-authoring.md,
 * "Data by reference"), kept as the host keeps it when the card goes up: the
 * host's own check copies `data` into the task's card folder and gives back the
 * body naming the kept copy's address.
 */
export async function keepCardData(
  userDataDir: string,
  taskId: string,
  body: string,
  file: string,
  data: string,
): Promise<string> {
  const worktree = scratchDir("infinitary-card-data-");
  writeFileSync(join(worktree, file), data);
  const dir = seedCardMediaDirectory(userDataDir, taskId);
  return (await verifyCardImages(body, { worktree, dir, taskId })).body;
}

/**
 * Takes a task's kept code libraries away from the computer that holds them,
 * and gives back what puts them there again: a home that cannot hand one over
 * to a window on another computer (docs/view.md).
 */
export function withholdCardLibraries(userDataDir: string): () => void {
  const tasks = join(userDataDir, "crewmates");
  const kept = readdirSync(tasks)
    .map((task) => crewmateCardPicturesDir(appPathsFor(userDataDir), task))
    .filter((dir) => existsSync(dir))
    .flatMap((dir) => readdirSync(dir).map((name) => join(dir, name)))
    .filter((file) => file.endsWith(".js"));
  if (kept.length === 0) throw new Error("no card library is kept there");
  for (const file of kept) renameSync(file, `${file}.away`);
  return () => {
    for (const file of kept) renameSync(`${file}.away`, file);
  };
}
