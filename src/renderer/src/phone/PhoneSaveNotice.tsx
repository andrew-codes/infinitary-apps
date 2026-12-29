import { SettingsSaveNotice } from "../app/ComposerNotice";
import { PHONE_COLUMN } from "./phoneLayout";

/**
 * The line about a save the disk did not confirm, at the foot of a page that
 * covers the message box, whose own line stands under it on Home
 * (docs/browser-door.md, "On a phone's screen"). Settings mounts one inside
 * its sheet, since a modal's keys reach nothing outside it.
 */
export function PhoneSaveNotice() {
  return (
    <div className="phone-save-notice">
      <SettingsSaveNotice width={`min(${PHONE_COLUMN}px, calc(100vw - 2 * var(--space-4)))`} />
    </div>
  );
}
