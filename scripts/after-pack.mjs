import markMacInstallation from "./mark-mac-installation.mjs";
import placeMacAppLauncherAfterPack from "./place-mac-app-launcher.mjs";
import placeWindowsVcRuntime from "./place-windows-vc-runtime.mjs";

/**
 * electron-builder's afterPack: on a Mac, on each architecture's bundle and
 * on the final universal one, before the fuses flip and signing. It puts the
 * app's own two executables in place (./place-mac-app-launcher.mjs) and marks
 * a direct copy's installation (./mark-mac-installation.mjs). On Windows x64
 * it puts the Visual C++ runtime beside the speech library before the
 * installer and the zip are packed (./place-windows-vc-runtime.mjs). Any
 * other system's folder is left as it is.
 */
export default function afterPack(context) {
  placeMacAppLauncherAfterPack(context);
  markMacInstallation(context);
  placeWindowsVcRuntime(context);
}
