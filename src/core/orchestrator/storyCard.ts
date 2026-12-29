import { randomBytes } from "node:crypto";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { cardSizeRefusal } from "@shared/cardSize";
import {
  type ChangePresentation,
  type ChangePresentationRecord,
  type PresentationAsset,
  presentationCardFiles,
} from "@shared/changePresentation";
import { appTool } from "../axi/appToolWords";
import { presentationCardBody } from "../forge";
import type { RecordSectionLookup } from "../forge/recordSections";
import type { PresentationLedger } from "./changePresentations";
import { readAsset } from "./storyRetainedMedia";
import { withKeptEvidence } from "./storyValidation";

/** How a crewmate makes a story's merge card small enough to open (`cardSizeRefusal`). */
export const STORY_SHRINK =
  "Make the story's largest parts smaller - its words, its own What changed part or its map views - then prepare the story again and show the merge card from the new revision.";

/** The merge card of a published story, on copies of its media that are the card's own. */
export async function storyMergeCard(
  taskId: string,
  story: ChangePresentation,
  currentValidation: Parameters<typeof withKeptEvidence>[1],
  host: {
    tasks: PresentationLedger;
    mediaDir: (taskId: string) => string;
    mapPart?: () => Promise<string | undefined>;
    records: RecordSectionLookup;
    cleanupMedia: (taskId: string, assets: PresentationAsset[]) => Promise<void>;
  },
) {
  // A displayed card owns independent copies. Story pruning never sees
  // these minted names, even after the card closes or the app restarts.
  const copies: PresentationAsset[] = [];
  try {
    for (const asset of story.assets) {
      const bytes = await readAsset(host.mediaDir, story, asset);
      const id = `${taskId}-${randomBytes(16).toString("hex")}`;
      const copy = { ...asset, id, file: asset.file.replace(asset.id, id) };
      const file = await open(join(host.mediaDir(taskId), copy.file), "wx");
      copies.push(copy);
      try {
        await file.writeFile(bytes);
      } finally {
        await file.close();
      }
    }
    const ids = new Map(story.assets.map((asset, index) => [asset.id, copies[index]?.id]));
    const copiedId = (id: string): string => {
      const copy = ids.get(id);
      if (!copy) throw new Error("The story has missing retained media.");
      return copy;
    };
    const cardStory: ChangePresentation = {
      ...withKeptEvidence(story, currentValidation),
      assets: copies,
      views: story.views.map((view) => {
        const media = (entries: typeof view.before) =>
          entries.map((entry) => ({
            ...entry,
            asset: copiedId(entry.asset),
            ...(entry.poster ? { poster: copiedId(entry.poster) } : {}),
          }));
        return { ...view, before: media(view.before), after: media(view.after) };
      }),
      // The free-form part names its pictures by the story's copies' names.
      ...(story.whatChangedPart
        ? {
            whatChangedPart: story.assets.reduce(
              (part, asset) => part.replaceAll(asset.id, copiedId(asset.id)),
              story.whatChangedPart,
            ),
          }
        : {}),
      pictures: story.pictures.map((picture) => ({
        ...picture,
        id: copiedId(picture.id),
        ...(picture.demo ? { demo: { ...picture.demo, id: copiedId(picture.demo.id) } } : {}),
      })),
    };
    const body = presentationCardBody(
      cardStory,
      cardStory.views.some((view) => view.map !== undefined) ? await host.mapPart?.() : undefined,
      host.records,
    );
    // Measured as the window will receive it (INF-3887): a merge card too
    // large to open goes back to its crewmate, never to the captain.
    const tooLarge = cardSizeRefusal(body, STORY_SHRINK);
    if (tooLarge) throw new Error(tooLarge);
    const files = presentationCardFiles(story);
    return {
      title: story.title,
      body,
      pictures: cardStory.pictures,
      ...(files.length ? { files } : {}),
      riskDeclaration: story.risk,
      requiredActions: story.requiredActions,
      ...(story.afterMerge?.length
        ? { afterMerge: host.tasks.delivery.afterMergeShown(story.afterMerge) }
        : {}),
    };
  } catch (error) {
    await host.cleanupMedia(taskId, copies);
    throw error;
  }
}

/**
 * The way to a refused completion card, said from the ledger's typed facts
 * (INF-961): a crewmate refused without these words took its story as lost
 * (INF-899). A published story follows a later push on its own (INF-2509);
 * a story its author prepared and never published does not.
 */
export function completionWayOut(
  record: ChangePresentationRecord,
  newest: ChangePresentation,
  head: string,
): string {
  const published = record.published?.revision === newest.revision;
  // INF-2509: a published story follows its pull request's later versions on its own.
  if (published && record.published?.head !== head)
    return `Story revision ${newest.revision} was published at ${record.published?.head}, and the pushed branch is now at ${head}: show the merge card with presentation ${newest.revision}, and the app republishes it at the pushed version.`;
  if (newest.head !== head)
    return `Story revision ${newest.revision} was prepared at ${newest.head} and never published, and the pushed branch is now at ${head}. Prepare a new story revision at the pushed version with ${appTool("prepare_change")}, keeping its base and title, publish it with ${appTool("open_change")}, then show the merge card with the revision ${appTool("prepare_change")} returns as presentation.`;
  if (!published || record.publication?.state !== "confirmed")
    return `Story revision ${newest.revision} is prepared at the pushed version but not yet published and read back: publish it with ${appTool("open_change")}, then show the merge card with presentation ${newest.revision}.`;
  return `The newest story is revision ${newest.revision}: show the merge card with presentation ${newest.revision}.`;
}

/** The refusal when the committed code is ahead of the pushed branch. */
export function pushFirst(committed: string, pushed: string): string {
  return `The current code changed before the merge card: the branch is at ${committed}, and the pushed branch at ${pushed}. Push it; the app republishes the published story at the pushed version.`;
}
