import { watchFoldersThrough } from "@core/folderWatch";
import { hostPlatform } from "@core/platform";
import { app } from "electron";

/**
 * On a Mac, has this process watch folders through the program it ships
 * (docs/fseventsd.md, "The app's own folder watches"). Called before the
 * first watch opens, since a watch already open stays where it is.
 */
export function watchThroughShippedProgram(): void {
  if (hostPlatform() !== "darwin") return;
  watchFoldersThrough({
    packaged: app.isPackaged,
    resourcesDir: process.resourcesPath,
    appDir: app.getAppPath(),
  });
}
