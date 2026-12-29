import { createHash } from "node:crypto";
import * as m from "@shared/i18n/messages.generated";
import {
  SHARE_COMMAND,
  SHARE_RUNBOOK_ID,
  type ShareItem,
  type ShareRequest,
  type ShareStart,
} from "@shared/listingShare";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import type { TaskIntake } from "../orchestrator/intake";
import type { Runbooks } from "../runbooks/runbooks";
import { MARKER_MAX_CHARS } from "../tasks/taskMarkers";
import type { TaskService } from "../tasks/taskService";
import type { ShareHost } from "./shareCommand";

/**
 * Share on a panel's or runbook's row in Settings, and Take back in Settings,
 * Community (docs/listing-share.md, "Where it starts"): the press starts the
 * same task the first mate starts when asked, once for an item however often
 * either is pressed. It changes nothing public; that task's card asks first.
 */

/** What finds an item's open share task; a long id gives way to its hash, past what a marker holds. */
export function shareMarker({ kind, id }: ShareItem): string {
  const marker = `share:${kind}:${id}`;
  if (marker.length <= MARKER_MAX_CHARS) return marker;
  return `share:${kind}:${createHash("sha256").update(id).digest("hex").slice(0, 32)}`;
}

/** Beside an item's share marker on a task asked to take its listing back. */
export const TAKE_BACK_MARKER = "share-ask:take-back";

type ShareParts = {
  items: ShareHost["items"];
  runbooks: Pick<Runbooks, "list">;
  tasks: Pick<TaskService, "listLive" | "markersFinding" | "replaceMarkers" | "markersOf" | "get">;
  intake: Pick<TaskIntake, "commission">;
};

/** Presses still starting: the marker that finds a task is written only once the task exists. */
const starting = new Map<string, Promise<ShareStart>>();

export function startShare(item: ShareRequest, parts: ShareParts): Promise<ShareStart> {
  const marker = shareMarker(item);
  const running = starting.get(marker);
  if (running) {
    return running.then((said) => (said.started ? { ...said, already: true } : said));
  }
  const start = begin(item, marker, parts).finally(() => starting.delete(marker));
  starting.set(marker, start);
  return start;
}

async function begin(item: ShareRequest, marker: string, parts: ShareParts): Promise<ShareStart> {
  const { tasks } = parts;
  const guide = parts.runbooks.list().find((book) => book.id === SHARE_RUNBOOK_ID);
  if (!guide?.enabled) return { started: false, why: "runbook-off" };
  const own = (await parts.items()).find((one) => one.kind === item.kind && one.id === item.id);
  if (!own) return { started: false, why: "not-yours" };
  const found = tasks.markersFinding(
    tasks.listLive().map((task) => task.id),
    { marker },
  );
  for (const taskId of found.keys()) {
    const task = tasks.get(taskId);
    if (task) return { started: true, taskId, title: task.title, already: true };
  }
  const takesBack = item.ask === "take-back";
  const title = takesBack
    ? m.listingTakeBackTitle({ name: own.name })
    : m.listingTaskTitle({ name: own.name });
  // i18n-exempt: served to the crewmate's model, never shown to a person
  const intent = takesBack
    ? {
        goal: `Take back the listing of the captain's ${own.kind} "${own.name}", so nobody can add it any more, with the share-item skill's steps for taking one back, and ask on your card before anything changes.`,
        userWords: `The captain pressed Take back on the ${own.kind} "${own.name}" in Settings, Community.`,
        constraints: [
          {
            kind: "free" as const,
            text: `Its id is ${own.id}. Run ${SHARE_COMMAND} withdraw ${own.id}, and leave the captain's own files and their repository as they are.`,
          },
        ],
      }
    : {
        goal: `Share the captain's ${own.kind} "${own.name}" for others to add, with the share-item skill, and ask on your card before anything is public.`,
        userWords: `The captain pressed Share on the ${own.kind} "${own.name}" in Settings.`,
        constraints: [
          {
            kind: "free" as const,
            text: `Its id is ${own.id} and its folder on this computer is ${own.folder}. Copy it before changing anything, and use ${SHARE_COMMAND}.`,
          },
        ],
      };
  try {
    const { taskId } = await parts.intake.commission({
      title,
      intent,
      shape: { runs_on_ask: RUNS_ON_THIS_MAC },
    });
    tasks.replaceMarkers(
      taskId,
      [...tasks.markersOf(taskId), marker, ...(takesBack ? [TAKE_BACK_MARKER] : [])],
      "host",
    );
    return { started: true, taskId, title: tasks.get(taskId)?.title ?? title, already: false };
  } catch (caught) {
    console.warn("[listings] a share could not start:", caught);
    return { started: false, why: "could-not-start" };
  }
}
