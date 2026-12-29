import type { KeptFilesSaved } from "@shared/keptFiles";
import { contractChange, listsChange } from "./contractChanges";

/**
 * What a shorter time to keep files could not delete
 * (`kept-files-refused.md`). A view from before the change reads the answer
 * to a chosen time strictly, so the field would tell its person that the time
 * was not saved.
 */
export const KEPT_FILES_REFUSED = contractChange("kept-files-refused");

/** An answer as a view without the change reads it: the saved time without `refused`. */
export function keptFilesSavedFor(
  channel: string,
  value: unknown,
  changes: readonly string[] | null | undefined,
): unknown {
  if (channel !== "inf:retention:kept-files:set" || listsChange(changes, KEPT_FILES_REFUSED))
    return value;
  const { refused: _refused, ...view } = value as KeptFilesSaved;
  return view;
}
