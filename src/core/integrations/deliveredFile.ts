import {
  type IntegrationAnswer,
  type IntegrationAnswerPart,
  type IntegrationCaller,
  mediaWords,
} from "./binding";
import type { IntegrationRow } from "./connectionNames";
import { keptLabelOf } from "./rowFence";
import type { IntegrationsServiceOptions } from "./serviceTypes";

/**
 * Saves a delivered file into the calling task's hand-over folder and
 * answers what the caller reads in its place: its name, type, size and
 * path, never its bytes. The file goes when its kind's words do
 * (`SavedOutsideData`), or with the task's folder at its close.
 */
export async function saveDeliveredFile(
  options: Pick<IntegrationsServiceOptions, "files" | "reads" | "now">,
  row: IntegrationRow,
  caller: IntegrationCaller,
  file: NonNullable<IntegrationAnswer["file"]>,
): Promise<string> {
  const files = options.files;
  if (caller.kind !== "task" || !files) throw new Error("only a task's crewmate can save a file.");
  const saved = await files.save(caller.taskId, file.name, file.bytes);
  const label = keptLabelOf(row);
  if (label) options.reads?.saved?.(caller.taskId, saved.file, label, (options.now ?? Date.now)());
  return JSON.stringify({
    name: file.name,
    ...(file.type ? { type: file.type } : {}),
    size: file.bytes.length,
    path: saved.path,
  });
}

/** The most one picture, sound or blob in an answer may hold to be saved, as Drive's save_file (`DRIVE_SAVE_BYTES`). */
export const ANSWER_MEDIA_BYTES = 25 * 1024 * 1024;

const MB = 1024 * 1024;

/** What a media item reads in an answer that did not save it, after what it is. */
const UNSAVED = {
  // i18n-exempt: served only to the first mate's model.
  firstmate: "not shown; a crewmate's call saves it into its hand-over folder",
  // i18n-exempt: served only to a model.
  shown: "not shown",
  // i18n-exempt: served only to a crewmate's model.
  refused: (why: string) => `not saved: ${why}`,
  // i18n-exempt: served only to a crewmate's model.
  tooLarge: (bytes: number) =>
    `${Math.ceil(bytes / MB)} MB, past the ${ANSWER_MEDIA_BYTES / MB} MB an answer's file may hold, so not saved`,
};

/**
 * An answer's text with each media item saved for a crewmate that may keep
 * files, and its name, type, size and path in its place (#1957). Any other
 * caller - the first mate, a panel, an unsafe data reader, a task whose
 * computer cannot take files - reads the words saying it was not shown,
 * and the first mate learns a crewmate's call would save it.
 */
export async function answerWithMedia(
  options: Pick<IntegrationsServiceOptions, "files" | "reads" | "now">,
  row: IntegrationRow,
  caller: IntegrationCaller,
  reader: boolean,
  parts: readonly IntegrationAnswerPart[],
): Promise<string> {
  const unsaved = ((): string | undefined => {
    if (caller.kind === "firstmate") return UNSAVED.firstmate;
    if (caller.kind !== "task" || reader || !options.files) return UNSAVED.shown;
    const why = options.files.refusal(caller.taskId);
    return why ? UNSAVED.refused(why) : undefined;
  })();
  const said: string[] = [];
  for (const part of parts) {
    if (typeof part === "string") said.push(part);
    else if (unsaved) said.push(mediaWords(part, unsaved));
    else if (part.bytes.length > ANSWER_MEDIA_BYTES)
      said.push(mediaWords(part, UNSAVED.tooLarge(part.bytes.length)));
    else
      said.push(
        // i18n-exempt: served only to a crewmate's model.
        `[${part.said}, saved into your hand-over folder: ${await saveDeliveredFile(options, row, caller, part)}]`,
      );
  }
  return said.join("\n");
}
