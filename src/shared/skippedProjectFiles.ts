import { z } from "zod";

/**
 * A file or folder of a working copy's own instructions and skills that a
 * conversation opened without, by its path in the working copy with forward
 * slashes: a link that leads `outside` the working copy, or a read still
 * `held` at its time limit, which also ended the reads after it.
 */
export const skippedProjectFileSchema = z.object({
  path: z.string().min(1),
  why: z.enum(["outside", "held"]),
});
export type SkippedProjectFile = z.infer<typeof skippedProjectFileSchema>;

/** The timeline note's data field that lists what a conversation opened without. */
export const SKIPPED_PROJECT_FILES_FIELD = "skippedProjectFiles";

/** What the newest such note of a timeline lists, if any. */
export function skippedProjectFilesOf(
  timeline: readonly { data?: Record<string, unknown> | null }[],
): SkippedProjectFile[] | undefined {
  for (let index = timeline.length - 1; index >= 0; index -= 1) {
    const parsed = z
      .array(skippedProjectFileSchema)
      .safeParse(timeline[index]?.data?.[SKIPPED_PROJECT_FILES_FIELD]);
    if (parsed.success) return parsed.data;
  }
  return undefined;
}
