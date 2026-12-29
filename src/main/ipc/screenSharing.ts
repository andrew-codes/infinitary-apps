import { screenSharingUrl } from "@core/devices/screenSharing";
import { screenSharingHost, type ThisMac } from "@shared/thisMac";

/**
 * Opens Screen Sharing on a Mac a page names by its computer's id, or on the
 * first mate's Mac when it names none. The address is always the app's own:
 * no page supplies one, and the general external-link gate stays shut to VNC.
 */
export async function openScreenSharing(
  computerId: string | undefined,
  app: {
    mac: boolean;
    thisMac: () => ThisMac | null;
    /** The address the home holds for a computer. */
    addressOf: (computerId: string) => Promise<string | null>;
    open: (url: string) => Promise<void>;
  },
): Promise<boolean> {
  if (!app.mac) return false;
  const target = computerId
    ? await app.addressOf(computerId)
    : screenSharingHost(app.thisMac(), app.mac);
  const url = target && screenSharingUrl(target);
  if (!url) return false;
  await app.open(url);
  return true;
}
