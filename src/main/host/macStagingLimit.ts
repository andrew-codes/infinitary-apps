import { MacUpdateNoAnswer } from "@core/update/macUpdateFailures";

/**
 * The longest an install waits for Squirrel to stage the archive: copying, unpacking and checking
 * it takes well under this on a slow Mac.
 */
export const STAGING_ANSWER_MS = 5 * 60_000;

/**
 * Ends a staging Squirrel never answers, as seen in an app whose bundle was moved away under it.
 * Squirrel cannot be cancelled and its answer names no version, so a late answer for one version
 * would read as another's: until a try of the unanswered version is answered or the app opens
 * again, no other version is staged.
 */
export class StagingLimit {
  private unanswered: string | undefined;

  refuseAnother(version: string): void {
    if (this.unanswered !== undefined && this.unanswered !== version)
      // i18n-exempt: kept in the local record; the person reads updateMacNoAnswer.
      throw new MacUpdateNoAnswer(`Staging ${this.unanswered} got no answer.`);
  }

  /** Calls `end` once `version`'s staging went unanswered too long; answers its stop. */
  start(version: string, end: (error: MacUpdateNoAnswer) => void): () => void {
    const timer = setTimeout(() => {
      this.unanswered = version;
      // i18n-exempt: kept in the local record; the person reads updateMacNoAnswer.
      end(new MacUpdateNoAnswer(`No answer in ${STAGING_ANSWER_MS / 60_000} minutes.`));
    }, STAGING_ANSWER_MS);
    return () => clearTimeout(timer);
  }

  answered(): void {
    this.unanswered = undefined;
  }
}
