import { said } from "@shared/i18n/said";
import {
  SKIPPED_PROJECT_FILES_FIELD,
  type SkippedProjectFile,
  skippedProjectFilesOf,
} from "@shared/skippedProjectFiles";
import type { CrewCore } from "./crewCore";

/**
 * Names on the task's timeline the files of the project's own instructions
 * and skills its conversation opened without, so a person who linked one to
 * a file outside the project sees which was left out. A conversation reads
 * them again at each reopen, so a list already said is not said again.
 */
export function noteSkippedProjectFiles(
  core: Pick<CrewCore, "options">,
  taskId: string,
  files: readonly SkippedProjectFile[],
): void {
  const { tasks } = core.options;
  const told = skippedProjectFilesOf(tasks.timeline(taskId)) ?? [];
  const news = files.filter(
    (file) => !told.some((each) => each.path === file.path && each.why === file.why),
  );
  if (news.length === 0) return;
  const named = (why: SkippedProjectFile["why"]) =>
    news.filter((file) => file.why === why).map((file) => file.path);
  const note = (text: Parameters<typeof tasks.note>[1]) =>
    tasks.note(taskId, text, { news: true, data: { [SKIPPED_PROJECT_FILES_FIELD]: files } });
  const outside = named("outside");
  const held = named("held");
  if (outside.length > 0)
    note(said("recordNoteCrewProjectFilesOutside", { files: outside.join(", ") }));
  if (held.length > 0) note(said("recordNoteCrewProjectFilesHeld", { files: held.join(", ") }));
}
